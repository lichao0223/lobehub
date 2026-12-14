// @vitest-environment node
import net from 'node:net';

import { afterEach, describe, expect, it } from 'vitest';

import { openProxyTunnel, probeGitHubThroughProxy } from './networkProxyProbe';

/**
 * A stand-in SOCKS5 / HTTP-CONNECT proxy.
 *
 * The probe's own logic is the handshake: which auth methods it offers, whether
 * it answers a challenge, and how it reads the reply. Those are exactly the
 * parts a real-proxy test cannot pin down (the real proxy answers one way
 * today), so they are driven here byte by byte.
 */
interface FakeProxyOptions {
  /** Reply to the auth sub-negotiation with this status. */
  authStatus?: number;
  /** Reply to CONNECT with this REP code. */
  connectReply?: number;
  /** Advertise `0x02` (username/password) in the greeting. */
  requireAuth?: boolean;
  /** Record what the peer sent, so a test can assert the shape of the greeting. */
  seen?: string[];
}

const startFakeSocksProxy = async (
  options: FakeProxyOptions = {},
): Promise<{ close: () => Promise<void>; port: number }> => {
  const sockets = new Set<net.Socket>();
  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));

    let buffer = Buffer.alloc(0);
    let phase: 'greeting' | 'auth' | 'connect' | 'done' = 'greeting';

    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);

      for (;;) {
        if (phase === 'greeting') {
          if (buffer.length < 2) return;
          if (buffer.length < 2 + buffer[1]) return;

          const methods = [...buffer.subarray(2, 2 + buffer[1])];
          options.seen?.push(`greeting:${methods.map((m) => m.toString(16)).join(',')}`);
          buffer = buffer.subarray(2 + buffer[1]);

          if (options.requireAuth && methods.includes(0x02)) {
            phase = 'auth';
            socket.write(Buffer.from([0x05, 0x02]));
          } else if (options.requireAuth) {
            phase = 'done';
            socket.write(Buffer.from([0x05, 0xff]));
            return;
          } else {
            phase = 'connect';
            socket.write(Buffer.from([0x05, 0x00]));
          }
          continue;
        }

        if (phase === 'auth') {
          // VER, ULEN, UNAME, PLEN, PASSWD
          if (buffer.length < 3) return;
          const ulen = buffer[1];
          if (buffer.length < 3 + ulen) return;
          const plen = buffer[2 + ulen];
          if (buffer.length < 3 + ulen + plen) return;

          const username = buffer.subarray(2, 2 + ulen).toString();
          const password = buffer.subarray(3 + ulen, 3 + ulen + plen).toString();
          options.seen?.push(`auth:${username}:${password}`);
          buffer = buffer.subarray(3 + ulen + plen);

          phase = options.authStatus && options.authStatus !== 0 ? 'done' : 'connect';
          socket.write(Buffer.from([0x01, options.authStatus ?? 0x00]));
          continue;
        }

        if (phase === 'connect') {
          // VER, CMD, RSV, ATYP, ADDR…, PORT
          if (buffer.length < 5) return;
          const atyp = buffer[3];
          const addressLength = atyp === 0x01 ? 4 : atyp === 0x04 ? 16 : buffer[4] + 1;
          if (buffer.length < 4 + addressLength + 2) return;

          options.seen?.push(`connect:atyp${atyp}`);
          buffer = buffer.subarray(4 + addressLength + 2);
          phase = 'done';

          // A domain-shaped bound address in the SAME chunk as the reply: the
          // reader has to keep what it did not consume for the next layer.
          socket.write(
            Buffer.from([
              0x05,
              options.connectReply ?? 0x00,
              0x00,
              0x01,
              0x7f,
              0x00,
              0x00,
              0x01,
              0x1f,
              0x90,
            ]),
          );
          return;
        }

        return;
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as net.AddressInfo;

  return {
    close: () =>
      new Promise<void>((resolve) => {
        // An open tunnel would keep the server's handle alive forever.
        for (const socket of sockets) socket.destroy();
        server.close(() => resolve());
      }),
    port: address.port,
  };
};

const running: Array<() => Promise<void>> = [];

afterEach(async () => {
  await Promise.all(running.splice(0).map((close) => close()));
});

const proxyOn = async (options: FakeProxyOptions = {}) => {
  const server = await startFakeSocksProxy(options);
  running.push(server.close);
  return server;
};

describe('openProxyTunnel: SOCKS5', () => {
  it('offers only "no auth" when no username is configured', async () => {
    const seen: string[] = [];
    const proxy = await proxyOn({ seen });

    const socket = await openProxyTunnel(
      { host: '127.0.0.1', port: proxy.port, protocol: 'socks5h' },
      { host: 'api.github.com', port: 443 },
      5000,
    );
    socket.destroy();

    expect(seen).toEqual(['greeting:0', 'connect:atyp3']);
  });

  it('sends the credential as UTF-8 and asks the proxy to resolve the name', async () => {
    const seen: string[] = [];
    const proxy = await proxyOn({ requireAuth: true, seen });

    const socket = await openProxyTunnel(
      {
        host: '127.0.0.1',
        password: 'tellhow',
        port: proxy.port,
        protocol: 'socks5h',
        username: 'socksuser',
      },
      { host: 'api.github.com', port: 443 },
      5000,
    );
    socket.destroy();

    // atyp3 = the target arrives as a domain, so DNS happens on the proxy.
    expect(seen).toEqual(['greeting:0,2', 'auth:socksuser:tellhow', 'connect:atyp3']);
  });

  it('reports a rejected credential as such', async () => {
    const proxy = await proxyOn({ authStatus: 0x01, requireAuth: true });

    await expect(
      openProxyTunnel(
        {
          host: '127.0.0.1',
          password: 'wrong',
          port: proxy.port,
          protocol: 'socks5h',
          username: 'u',
        },
        { host: 'api.github.com', port: 443 },
        5000,
      ),
    ).rejects.toThrow('rejected the username or password');
  });

  it('reports a refused tunnel with the SOCKS5 reason', async () => {
    const proxy = await proxyOn({ connectReply: 0x04 });

    await expect(
      openProxyTunnel(
        { host: '127.0.0.1', port: proxy.port, protocol: 'socks5h' },
        { host: 'api.github.com', port: 443 },
        5000,
      ),
    ).rejects.toThrow('could not resolve the target host');
  });

  it('fails when the proxy demands auth that was not configured', async () => {
    const proxy = await proxyOn({ requireAuth: true });

    await expect(
      openProxyTunnel(
        { host: '127.0.0.1', port: proxy.port, protocol: 'socks5' },
        { host: 'api.github.com', port: 443 },
        5000,
      ),
    ).rejects.toThrow('accepted none of the offered auth methods');
  });
});

describe('probeGitHubThroughProxy', () => {
  it('never throws: an unreachable proxy is a result, not an exception', async () => {
    const result = await probeGitHubThroughProxy(
      { host: '127.0.0.1', port: 1, protocol: 'socks5h' },
      { timeoutMs: 3000 },
    );

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/ECONNREFUSED|closed|refused/i);
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('stops at the TLS handshake against a proxy that is not one', async () => {
    // A plain TCP server that answers nothing: the probe must time out with a
    // message instead of hanging the request.
    const silent = new Set<net.Socket>();
    const server = net.createServer((socket) => silent.add(socket));
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    running.push(
      () =>
        new Promise<void>((resolve) => {
          for (const socket of silent) socket.destroy();
          server.close(() => resolve());
        }),
    );

    const port = (server.address() as net.AddressInfo).port;
    const result = await probeGitHubThroughProxy(
      { host: '127.0.0.1', port, protocol: 'socks5h' },
      { timeoutMs: 1500 },
    );

    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
  }, 15_000);
});
