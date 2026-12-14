import { describe, expect, it } from 'vitest';

import { buildProxyUrl, isNoProxyHost, normalizeNoProxy } from './networkProxyUrl';

/**
 * The proxy URL is the value git receives, so every case here is one that has
 * silently produced a different URL in a hand-written concatenation.
 */
describe('buildProxyUrl', () => {
  it('builds a credential-free URL for every protocol', () => {
    for (const protocol of ['socks5h', 'socks5', 'http', 'https'] as const) {
      expect(buildProxyUrl({ host: '10.255.255.1', port: 1080, protocol })).toBe(
        `${protocol}://10.255.255.1:1080`,
      );
    }
  });

  /** A `@` or a `:` in the password is what breaks `scheme://user:pass@host:port`. */
  it('percent-encodes both halves of the credential', () => {
    expect(
      buildProxyUrl({
        host: '23.149.36.133',
        password: 'pa@ss:w/rd',
        port: 1080,
        protocol: 'socks5h',
        username: 'socksuser',
      }),
    ).toBe('socks5h://socksuser:pa%40ss%3Aw%2Frd@23.149.36.133:1080');
  });

  /**
   * A literal `%` is the one character `URL` does not escape when it is
   * assigned: `url.password = 'p%40ss'` stays `p%40ss`, which reads back as
   * `p@ss` — a silently different password, and a proxy that rejects a login
   * the admin typed correctly.
   */
  it('escapes a literal percent so the password survives a parse round-trip', () => {
    const url = buildProxyUrl({
      host: '23.149.36.133',
      password: 'p%40ss%',
      port: 1080,
      protocol: 'socks5h',
      username: 'socksuser',
    });

    expect(url).toBe('socks5h://socksuser:p%2540ss%25@23.149.36.133:1080');
    expect(new URL(url!).password).toBe('p%2540ss%25');
    expect(decodeURIComponent(new URL(url!).password)).toBe('p%40ss%');
  });

  it('round-trips every awkward password through URL', () => {
    const passwords = ['tellhow', 'pa@ss:word', 'pa/ss?word#1', 'p%40ss', 'a%b%c', '密码@1', ' '];

    for (const password of passwords) {
      const url = buildProxyUrl({
        host: 'h.example',
        password,
        port: 1080,
        protocol: 'socks5h',
        username: 'socksuser',
      });
      const parsed = new URL(url!);

      expect(decodeURIComponent(parsed.username)).toBe('socksuser');
      expect(decodeURIComponent(parsed.password)).toBe(password);
      // The authority must still end where it should: a `@` left unescaped
      // would move the host into the password and leave a path behind.
      expect(parsed.hostname).toBe('h.example');
      expect(parsed.port).toBe('1080');
      expect(parsed.pathname).toBe('');
    }
  });

  it('keeps the credential out of the authority when there is no username', () => {
    expect(
      buildProxyUrl({
        host: 'proxy.example.com',
        password: 'orphan',
        port: 8080,
        protocol: 'http',
      }),
    ).toBe('http://proxy.example.com:8080');
  });

  it('writes a username with no password as an empty pair', () => {
    expect(
      buildProxyUrl({ host: 'proxy.example.com', port: 8080, protocol: 'http', username: 'ops' }),
    ).toBe('http://ops@proxy.example.com:8080');
  });

  it('refuses an address that cannot form a URL, so callers fall back to "no proxy"', () => {
    expect(
      buildProxyUrl({ host: 'http://evil.example', port: 1080, protocol: 'socks5h' }),
    ).toBeUndefined();
    expect(buildProxyUrl({ host: 'a/b', port: 1080, protocol: 'socks5h' })).toBeUndefined();
    expect(buildProxyUrl({ host: '', port: 1080, protocol: 'socks5h' })).toBeUndefined();
    expect(buildProxyUrl({ host: 'h.example', port: 0, protocol: 'socks5h' })).toBeUndefined();
    expect(buildProxyUrl({ host: 'h.example', port: 65_536, protocol: 'socks5h' })).toBeUndefined();
  });

  it('keeps an IPv6 literal in brackets', () => {
    expect(buildProxyUrl({ host: '[::1]', port: 1080, protocol: 'socks5' })).toBe(
      'socks5://[::1]:1080',
    );
  });
});

describe('NO_PROXY handling', () => {
  it('normalises case, whitespace and duplicates', () => {
    expect(normalizeNoProxy(' Localhost , 127.0.0.1,localhost , ')).toBe('localhost,127.0.0.1');
  });

  it('matches an exact host, a port form, a suffix and the wildcard', () => {
    expect(isNoProxyHost('github.com', 'localhost,github.com')).toBe(true);
    expect(isNoProxyHost('github.com', 'github.com:443')).toBe(true);
    expect(isNoProxyHost('api.github.com', '.github.com')).toBe(true);
    expect(isNoProxyHost('github.com', '*')).toBe(true);
    expect(isNoProxyHost('github.com', 'localhost,127.0.0.1')).toBe(false);
  });
});
