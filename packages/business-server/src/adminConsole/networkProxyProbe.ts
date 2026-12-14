import net from 'node:net';
import tls from 'node:tls';

import type { AdminConsoleNetworkProxyProtocol } from '@lobechat/types';

/**
 * A real probe through the configured proxy (CUST-026).
 *
 * The admin has to learn whether *this* route can reach GitHub, so the probe
 * exercises the whole tunnel — SOCKS5 greeting, authentication, and name
 * resolution by the proxy — not just TCP reachability of the proxy itself. A
 * TCP connect succeeds against a proxy that would fail the very next step.
 *
 * Why it is built on `node:net` instead of shelling out to `git ls-remote`: the
 * deployment image is distroless and carries no `git` binary, so a git-based
 * probe would report "not installed" on every production install. The target
 * is the endpoint the audit picked, `GET https://api.github.com/rate_limit`,
 * reached through the tunnel.
 *
 * Nothing in this module logs: every string it builds may carry the credential.
 */

/** The endpoint the probe talks to; one literal so the panel and the docs agree. */
export const GIT_PROXY_PROBE_TARGET = {
  host: 'api.github.com',
  path: '/rate_limit',
  port: 443,
} as const;

/** Default wall clock for the whole tunnel plus request. */
export const GIT_PROXY_PROBE_TIMEOUT_MS = 15_000;

export interface GitProxyEndpoint {
  host: string;
  password?: string;
  port: number;
  protocol: AdminConsoleNetworkProxyProtocol;
  username?: string;
}

export interface GitProxyProbeResult {
  /** Short human-readable reason, safe to show as-is; never carries a credential. */
  error?: string;
  latencyMs: number;
  ok: boolean;
}

/**
 * Buffered reader over a socket.
 *
 * The SOCKS5 greeting and the reply to the CONNECT request routinely arrive in
 * one chunk; a reader that consumed exactly the bytes it was asked for would
 * swallow the tail and then wait forever for bytes it already read. Everything
 * left over is handed back by `drain()` so the TLS layer can start on it.
 */
const createReader = (socket: net.Socket) => {
  let pending = Buffer.alloc(0);
  let failure: Error | undefined;
  const waiters = new Set<() => void>();

  const notify = () => {
    // Snapshot the waiters: a waiter's `resolve` can re-enter and register a
    // new one while this loop is running.
    const snapshot = [...waiters];
    waiters.clear();
    for (const waiter of snapshot) waiter();
  };

  const onData = (chunk: Buffer) => {
    pending = Buffer.concat([pending, chunk]);
    notify();
  };
  const onError = (error: Error) => {
    failure ??= error;
    notify();
  };
  const onClose = () => {
    failure ??= new Error('The proxy closed the connection.');
    notify();
  };

  socket.on('data', onData);
  socket.on('error', onError);
  socket.on('close', onClose);

  // Adding the resolver inside the executor means the waiter is registered in
  // the same tick as the emptiness check, so no read can land in between.
  const wait = () => new Promise<void>((resolve) => waiters.add(resolve));

  /** Reads exactly `size` bytes, waiting for them to arrive. */
  const read = async (size: number): Promise<Buffer> => {
    while (pending.length < size) {
      if (failure) throw failure;
      await wait();
    }

    const out = Buffer.from(pending.subarray(0, size));
    pending = pending.subarray(size);
    return out;
  };

  /** Reads through `delimiter`, consuming nothing past it. */
  const readUntil = async (delimiter: Buffer): Promise<Buffer> => {
    for (;;) {
      const index = pending.indexOf(delimiter);
      if (index >= 0) {
        const end = index + delimiter.length;
        const out = Buffer.from(pending.subarray(0, end));
        pending = pending.subarray(end);
        return out;
      }
      if (failure) throw failure;
      await wait();
    }
  };

  return {
    detach: () => {
      socket.off('data', onData);
      socket.off('error', onError);
      socket.off('close', onClose);
    },
    /** Leftover bytes, followed by everything still in flight, for the next layer. */
    drain: () => {
      const rest = pending;
      pending = Buffer.alloc(0);
      return rest;
    },
    read,
    readUntil,
  };
};

const connectTcp = async (host: string, port: number, timeoutMs: number): Promise<net.Socket> => {
  const socket = net.connect({ host, port });
  socket.setNoDelay(true);
  socket.setTimeout(timeoutMs, () =>
    socket.destroy(new Error('Timed out connecting to the proxy.')),
  );

  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
  });

  // The timeout stays armed through the handshake: a proxy that accepts the
  // TCP connection and then says nothing would otherwise hang the request
  // until the platform gave up on it. The caller clears it before handing the
  // socket to TLS, which runs its own timeout.
  socket.setTimeout(timeoutMs, () =>
    socket.destroy(new Error('Timed out during the proxy handshake.')),
  );

  return socket;
};

const connectTls = async (
  options: tls.ConnectionOptions,
  timeoutMs: number,
): Promise<tls.TLSSocket> => {
  const secure = tls.connect(options);
  const timer = setTimeout(
    () => secure.destroy(new Error('Timed out during the TLS handshake.')),
    timeoutMs,
  );

  try {
    await new Promise<void>((resolve, reject) => {
      secure.once('secureConnect', resolve);
      secure.once('error', reject);
    });
  } finally {
    clearTimeout(timer);
  }

  secure.setTimeout(timeoutMs, () =>
    secure.destroy(new Error('Timed out waiting for the probe response.')),
  );

  return secure;
};

const socksReplyMessage = (reply: number): string => {
  const messages: Record<number, string> = {
    0x01: 'The proxy reported a general failure.',
    0x02: 'The proxy does not allow this connection.',
    0x03: 'The proxy cannot reach the network.',
    0x04: 'The proxy could not resolve the target host.',
    0x05: 'The target host refused the connection.',
    0x06: 'The proxy reports a TTL expiry.',
    0x07: 'The proxy does not support the CONNECT command.',
    0x08: 'The proxy does not support this address type.',
  };

  return messages[reply] ?? `The proxy refused the tunnel (reply ${reply}).`;
};

/**
 * SOCKS5 greeting → optional username/password → CONNECT by domain name.
 *
 * The target is always sent as ATYP 3 (domain), so name resolution happens on
 * the proxy side. That is the `socks5h` behaviour, and for `socks5` it is
 * still the right answer for a probe: the question is whether this route
 * reaches GitHub, not whether the admin server's resolver does.
 */
const openSocksTunnel = async (
  proxy: GitProxyEndpoint,
  target: { host: string; port: number },
  timeoutMs: number,
): Promise<net.Socket> => {
  const socket = await connectTcp(proxy.host, proxy.port, timeoutMs);
  const reader = createReader(socket);

  try {
    const wantsAuth = Boolean(proxy.username);
    // The method list must be exactly as long as NMETHODS says: an extra byte
    // here leaves the proxy's parser one byte behind for the rest of the
    // session, and the CONNECT that follows is then read as garbage.
    const methods = wantsAuth ? [0x00, 0x02] : [0x00];
    socket.write(Buffer.from([0x05, methods.length, ...methods]));

    const greeting = await reader.read(2);
    if (greeting[0] !== 0x05) {
      throw new Error(`The proxy is not a SOCKS5 server (first byte ${greeting[0]}).`);
    }
    if (greeting[1] === 0xff) {
      throw new Error('The proxy accepted none of the offered auth methods.');
    }

    if (greeting[1] === 0x02) {
      if (!wantsAuth) throw new Error('The proxy requires a username and password.');

      const username = Buffer.from(proxy.username!, 'utf8');
      const password = Buffer.from(proxy.password ?? '', 'utf8');
      socket.write(Buffer.from([0x01, username.length, ...username, password.length, ...password]));

      const [, status] = await reader.read(2);
      if (status !== 0x00) {
        throw new Error('The proxy rejected the username or password.');
      }
    }

    const host = Buffer.from(target.host, 'utf8');
    const port = Buffer.alloc(2);
    port.writeUInt16BE(target.port);
    socket.write(Buffer.from([0x05, 0x01, 0x00, 0x03, host.length, ...host, ...port]));

    const [version, reply, , addressType] = await reader.read(4);
    if (version !== 0x05) throw new Error('The proxy sent a malformed SOCKS5 reply.');
    if (reply !== 0x00) throw new Error(socksReplyMessage(reply));

    // Consume the bound address so nothing of the reply is left for TLS.
    if (addressType === 0x01) await reader.read(4 + 2);
    else if (addressType === 0x04) await reader.read(16 + 2);
    else {
      const [length] = await reader.read(1);
      await reader.read(length + 2);
    }

    // The tunnel is open; TLS owns the clock from here.
    socket.setTimeout(0);
    return socket;
  } finally {
    reader.detach();
    const leftovers = reader.drain();
    if (leftovers.length > 0) socket.unshift(leftovers);
  }
};

/** HTTP CONNECT tunnel; an `https` proxy is TLS all the way to the proxy first. */
const openHttpTunnel = async (
  proxy: GitProxyEndpoint,
  target: { host: string; port: number },
  timeoutMs: number,
): Promise<net.Socket> => {
  const socket: net.Socket =
    proxy.protocol === 'https'
      ? await connectTls({ host: proxy.host, port: proxy.port, servername: proxy.host }, timeoutMs)
      : await connectTcp(proxy.host, proxy.port, timeoutMs);

  const reader = createReader(socket);

  try {
    const authority = `${target.host}:${target.port}`;
    const headers = [
      `CONNECT ${authority} HTTP/1.1`,
      `Host: ${authority}`,
      'Proxy-Connection: Keep-Alive',
    ];

    if (proxy.username) {
      const pair = `${proxy.username}:${proxy.password ?? ''}`;
      headers.push(`Proxy-Authorization: Basic ${Buffer.from(pair, 'utf8').toString('base64')}`);
    }

    socket.write(`${headers.join('\r\n')}\r\n\r\n`);

    const head = (await reader.readUntil(Buffer.from('\r\n\r\n'))).toString('latin1');
    const statusLine = head.split('\r\n')[0] ?? '';
    const status = Number(statusLine.split(' ')[1]);

    if (!Number.isFinite(status)) throw new Error('The proxy sent a malformed CONNECT reply.');
    if (status === 407) throw new Error('The proxy rejected the username or password.');
    if (status < 200 || status >= 300) {
      throw new Error(`The proxy refused the tunnel (${statusLine.trim()}).`);
    }

    // The tunnel is open; TLS owns the clock from here.
    socket.setTimeout(0);
    return socket;
  } finally {
    reader.detach();
    const leftovers = reader.drain();
    if (leftovers.length > 0) socket.unshift(leftovers);
  }
};

/** Opens the tunnel for either protocol family. Exported so a test can drive it. */
export const openProxyTunnel = async (
  proxy: GitProxyEndpoint,
  target: { host: string; port: number },
  timeoutMs = GIT_PROXY_PROBE_TIMEOUT_MS,
): Promise<net.Socket> =>
  proxy.protocol === 'socks5' || proxy.protocol === 'socks5h'
    ? openSocksTunnel(proxy, target, timeoutMs)
    : openHttpTunnel(proxy, target, timeoutMs);

/**
 * Reaches `api.github.com` through the proxy over TLS and reads the status line.
 *
 * Never throws: every failure becomes `{ ok: false, error }`, so the admin sees
 * the reason instead of a 500 — and so nothing about this probe can block a
 * save.
 */
export const probeGitHubThroughProxy = async (
  proxy: GitProxyEndpoint,
  options: { timeoutMs?: number } = {},
): Promise<GitProxyProbeResult> => {
  const timeoutMs = options.timeoutMs ?? GIT_PROXY_PROBE_TIMEOUT_MS;
  const startedAt = Date.now();

  let socket: net.Socket | undefined;
  let secure: tls.TLSSocket | undefined;

  try {
    socket = await openProxyTunnel(proxy, GIT_PROXY_PROBE_TARGET, timeoutMs);
    secure = await connectTls({ servername: GIT_PROXY_PROBE_TARGET.host, socket }, timeoutMs);

    const reader = createReader(secure);

    try {
      secure.write(
        [
          `GET ${GIT_PROXY_PROBE_TARGET.path} HTTP/1.1`,
          `Host: ${GIT_PROXY_PROBE_TARGET.host}`,
          'Accept: application/vnd.github+json',
          'User-Agent: lobehub-network-proxy-probe',
          'Connection: close',
          '',
          '',
        ].join('\r\n'),
      );

      // Only the header block matters, so a body that is slow or large never
      // has to arrive for the probe to answer.
      const head = (await reader.readUntil(Buffer.from('\r\n\r\n'))).toString('latin1');
      const statusLine = head.split('\r\n')[0] ?? '';
      const status = Number(statusLine.split(' ')[1]);
      const latencyMs = Date.now() - startedAt;

      if (Number.isFinite(status) && status >= 200 && status < 400) {
        return { latencyMs, ok: true };
      }

      return {
        error: `GitHub answered ${statusLine.trim() || 'with an unreadable status line'}.`,
        latencyMs,
        ok: false,
      };
    } finally {
      reader.detach();
    }
  } catch (cause) {
    return {
      error: (cause as Error)?.message || String(cause),
      latencyMs: Date.now() - startedAt,
      ok: false,
    };
  } finally {
    secure?.destroy();
    socket?.destroy();
  }
};
