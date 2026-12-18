import type {
  AdminConsoleNetworkProxyConfig,
  AdminConsoleNetworkProxyProtocol,
} from '@lobechat/types';
import { ADMIN_NETWORK_PROXY_PROTOCOLS } from '@lobechat/types';

/**
 * The one place a proxy URL is built (CUST-026).
 *
 * A password may contain `@`, `:` or `/`, and a hand-written
 * `${protocol}://${user}:${pass}@${host}:${port}` turns any of them into a
 * different URL — one whose authority ends early and whose remainder becomes a
 * path. `URL` percent-encodes both halves; the caller never concatenates.
 *
 * Kept free of database and tRPC imports so the executions planes that only
 * need the string (device commands, sandbox scripts) can import it.
 */

/** Hostnames and IP literals, no scheme, no credentials, no path. */
const HOST_PATTERN = /^[a-z0-9._-]+$/i;

export const isValidProxyHost = (value: string): boolean => {
  const host = value.trim();
  if (!host || host.length > 253) return false;
  // An IPv6 literal arrives bracketed from the admin form and from `URL.hostname`.
  if (host.startsWith('[') && host.endsWith(']')) return true;

  return HOST_PATTERN.test(host);
};

export const isValidProxyPort = (value: number): boolean =>
  Number.isInteger(value) && value >= 1 && value <= 65_535;

export const isProxyProtocol = (value: unknown): value is AdminConsoleNetworkProxyProtocol =>
  typeof value === 'string' && (ADMIN_NETWORK_PROXY_PROTOCOLS as readonly string[]).includes(value);

export interface ProxyUrlInput {
  host: string;
  password?: string;
  port: number;
  protocol: AdminConsoleNetworkProxyProtocol;
  username?: string;
}

/**
 * `protocol://[username[:password]@]host:port`.
 *
 * Returns `undefined` when the address cannot form a URL, so a caller can fall
 * back to "no proxy" instead of handing git a broken value. A username without
 * a password still emits the pair (`user@`), which is what a proxy that only
 * checks the account name expects.
 */
export const buildProxyUrl = (input: ProxyUrlInput): string | undefined => {
  if (!isProxyProtocol(input.protocol)) return undefined;
  if (!isValidProxyHost(input.host)) return undefined;
  if (!isValidProxyPort(input.port)) return undefined;

  const host = input.host.trim();
  // Brackets are the URL syntax for an IPv6 host, so `[::1]:1080` is written as
  // the form already reads and never doubled.
  const authority = `${host}:${input.port}`;

  let url: URL;
  try {
    url = new URL(`${input.protocol}://${authority}`);
  } catch {
    return undefined;
  }

  if (input.username) {
    // `encodeURIComponent` first, then assign: `URL`'s setters escape `@`, `:`
    // and `/`, but they leave a literal `%` alone — and `p%40ss` then reads
    // back as `p@ss`, a different password. Encoding first means the setters
    // find nothing left to escape, and the value decodes to exactly what the
    // admin typed.
    url.username = encodeURIComponent(input.username);
    url.password = encodeURIComponent(input.password ?? '');
  }

  // `URL` appends a trailing slash to a special scheme (`http`, `https`) and
  // keeps the bare authority for `socks5` / `socks5h`. git accepts either, but
  // one shape for every protocol keeps the value recognisable in a log.
  return url.href.endsWith('/') ? url.href.slice(0, -1) : url.href;
};

/** The stored config, as the probe needs it. */
export const toProbeEndpoint = (
  config: AdminConsoleNetworkProxyConfig,
  credential: { password?: string; username?: string } | null,
) => ({
  host: config.host,
  password: credential?.password,
  port: config.port,
  protocol: config.protocol,
  username: credential?.username,
});

/** `NO_PROXY` entries, normalised: trimmed, lower-cased, de-duplicated. */
export const normalizeNoProxy = (value: string | undefined): string => {
  const seen = new Set<string>();
  const entries: string[] = [];

  for (const entry of (value ?? '').split(',')) {
    const trimmed = entry.trim().toLowerCase();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    entries.push(trimmed);
  }

  return entries.join(',');
};

/**
 * Does `NO_PROXY` cover `host`? Supports `*`, a bare host, a `.suffix`, and the
 * `host:port` form the audit's default (`localhost,127.0.0.1`) uses.
 */
export const isNoProxyHost = (host: string, noProxy: string): boolean => {
  const target = host.trim().toLowerCase();
  if (!target) return false;

  for (const entry of normalizeNoProxy(noProxy).split(',')) {
    if (!entry) continue;
    if (entry === '*') return true;

    const bare = entry.includes(':') && !entry.startsWith('[') ? entry.split(':')[0] : entry;
    if (bare === target) return true;
    if (bare.startsWith('.') && target.endsWith(bare)) return true;
  }

  return false;
};

/** The GitHub host every git operation in this deployment targets. */
export const GITHUB_PROXY_HOST = 'github.com';
