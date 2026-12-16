// @vitest-environment node
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '@/database/core/getTestDB';
import { adminConsoleSettings, users } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';

import type { SecretEncryptor } from './networkProxy';
import {
  AdminConsoleNetworkProxyService,
  invalidateGitProxyCache,
  resolveGitProxy,
} from './networkProxy';

const serverDB: LobeChatDatabase = await getTestDB();

const ids = { admin: 'network-proxy-admin' };

let gatekeeper: SecretEncryptor;
let originalSecret: string | undefined;

beforeAll(async () => {
  originalSecret = process.env.KEY_VAULTS_SECRET;
  process.env.KEY_VAULTS_SECRET = 'Q10pwdq00KXUu9R+c8A8p4PSlIRWi7KwgUophBtkHVk=';
  const { KeyVaultsGateKeeper } = await import('@/server/modules/KeyVaultsEncrypt');
  gatekeeper = await KeyVaultsGateKeeper.initWithEnvKey();
});

afterAll(() => {
  if (originalSecret === undefined) delete process.env.KEY_VAULTS_SECRET;
  else process.env.KEY_VAULTS_SECRET = originalSecret;
});

const cleanup = async () => {
  invalidateGitProxyCache();
  await serverDB.delete(adminConsoleSettings).where(eq(adminConsoleSettings.id, 'singleton'));
  await serverDB.delete(users).where(eq(users.id, ids.admin));
};

beforeEach(async () => {
  await cleanup();
  await serverDB
    .insert(users)
    .values({ email: 'proxy-admin@tellhowsoft.com', id: ids.admin, role: 'admin' });
});

afterEach(cleanup);

const service = () => new AdminConsoleNetworkProxyService(serverDB, ids.admin, { gatekeeper });

const storedProxy = async () => {
  const [row] = await serverDB
    .select()
    .from(adminConsoleSettings)
    .where(eq(adminConsoleSettings.id, 'singleton'));

  return row?.config.networkProxy;
};

const savedConfig = {
  enabled: true,
  host: '23.149.36.133',
  password: 'tellhow',
  port: 1080,
  protocol: 'socks5h' as const,
  username: 'socksuser',
};

describe('read never returns the password', () => {
  it('returns credentialConfigured + updatedAt and no credential material at all', async () => {
    const result = await service().updateConfig(savedConfig);

    // The acceptance contract: the read shape has no password and no ciphertext.
    expect(result.config).not.toHaveProperty('password');
    expect(result.config).not.toHaveProperty('credential');
    expect(result.config).not.toHaveProperty('username');
    expect(result.config.credentialConfigured).toBe(true);
    expect(result.config.credentialUpdatedAt).toEqual(expect.any(String));

    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain('tellhow');
    expect(serialized).not.toContain('socksuser');
    expect(serialized).not.toContain('ciphertext');

    const read = await service().getConfig();
    expect(read).toEqual(result);
    expect(JSON.stringify(read)).not.toContain('tellhow');
  });

  it('stores AES-256-GCM ciphertext from KEY_VAULTS_SECRET, never plaintext', async () => {
    await service().updateConfig(savedConfig);

    const stored = await storedProxy();
    const ciphertext = stored?.credential?.ciphertext;

    expect(ciphertext).toBeTruthy();
    expect(ciphertext).not.toContain('tellhow');
    expect(ciphertext).not.toContain('socksuser');
    // KeyVaults format: hexIv:hexTag:hexCiphertext
    expect(ciphertext!.split(':')).toHaveLength(3);

    const decrypted = await gatekeeper.decrypt(ciphertext!);
    expect(decrypted.wasAuthentic).toBe(true);
    expect(JSON.parse(decrypted.plaintext)).toEqual({
      password: 'tellhow',
      username: 'socksuser',
    });
  });

  it('never lands in EnvironmentConfiguration or any digest-bearing field', async () => {
    await service().updateConfig(savedConfig);

    const [row] = await serverDB
      .select()
      .from(adminConsoleSettings)
      .where(eq(adminConsoleSettings.id, 'singleton'));

    // The config stores one opaque ciphertext; there is no plaintext key
    // anywhere on the row that a snapshot or a digest could pick up.
    expect(Object.keys(row!.config)).toEqual(['networkProxy']);
    expect(JSON.stringify(row!.config)).not.toContain('tellhow');
  });

  it('keeps the stored credential when a save omits it, and drops it on clear', async () => {
    await service().updateConfig(savedConfig);

    const kept = await service().updateConfig({
      ...savedConfig,
      password: undefined,
      username: undefined,
    });
    expect(kept.config.credentialConfigured).toBe(true);

    const cleared = await service().updateConfig({
      ...savedConfig,
      clearCredential: true,
      password: undefined,
      username: undefined,
    });
    expect(cleared.config.credentialConfigured).toBe(false);
    expect(cleared.config.credentialUpdatedAt).toBeNull();
    expect((await storedProxy())?.credential).toBeNull();
  });

  it('refuses an address that would not form a URL', async () => {
    await expect(
      service().updateConfig({ ...savedConfig, host: 'http://evil.example' }),
    ).rejects.toThrow();
    await expect(service().updateConfig({ ...savedConfig, port: 0 })).rejects.toThrow();
  });

  it('refuses a half credential', async () => {
    await expect(service().updateConfig({ ...savedConfig, password: undefined })).rejects.toThrow();
    await expect(service().updateConfig({ ...savedConfig, username: undefined })).rejects.toThrow();
  });
});

describe('resolveGitProxy: the single method every injection point calls', () => {
  it('returns null while the feature is off', async () => {
    await service().updateConfig({ ...savedConfig, enabled: false });

    expect(await resolveGitProxy(serverDB)).toBeNull();
  });

  it('returns null when nothing was ever saved', async () => {
    expect(await resolveGitProxy(serverDB)).toBeNull();
  });

  it('returns the password-bearing proxyUrl and the noProxy list when enabled', async () => {
    await service().updateConfig({ ...savedConfig, noProxy: 'localhost,127.0.0.1' });
    invalidateGitProxyCache();

    const resolved = await resolveGitProxy(serverDB);

    expect(resolved).toEqual({
      noProxy: 'localhost,127.0.0.1',
      proxyUrl: 'socks5h://socksuser:tellhow@23.149.36.133:1080',
    });
  });

  it('returns null when github.com itself is in the bypass list', async () => {
    await service().updateConfig({ ...savedConfig, noProxy: 'localhost,github.com' });
    invalidateGitProxyCache();

    expect(await resolveGitProxy(serverDB)).toBeNull();
  });

  it('applies bypass rules per target even when the other host populated the cache', async () => {
    const api = { host: 'api.github.com' } as const;
    await service().updateConfig({ ...savedConfig, noProxy: 'github.com' });
    expect(await resolveGitProxy(serverDB)).toBeNull();
    expect(await resolveGitProxy(serverDB, api)).not.toBeNull();

    await service().updateConfig({ ...savedConfig, noProxy: 'api.github.com' });
    expect(await resolveGitProxy(serverDB, api)).toBeNull();
    expect(await resolveGitProxy(serverDB)).not.toBeNull();
  });

  it('takes effect on the next read after a save clears the cache', async () => {
    expect(await resolveGitProxy(serverDB)).toBeNull();

    await service().updateConfig(savedConfig);

    // The write path invalidates, so no TTL has to pass before git sees it.
    expect((await resolveGitProxy(serverDB))?.proxyUrl).toContain('@23.149.36.133:1080');

    await service().updateConfig({ ...savedConfig, enabled: false });
    expect(await resolveGitProxy(serverDB)).toBeNull();
  });

  it('percent-encodes a password that would otherwise break the URL', async () => {
    await service().updateConfig({ ...savedConfig, password: 'p@ss:w/o#rd' });
    invalidateGitProxyCache();

    const resolved = await resolveGitProxy(serverDB);
    expect(resolved?.proxyUrl).toBe('socks5h://socksuser:p%40ss%3Aw%2Fo%23rd@23.149.36.133:1080');

    // And it round-trips back to the original secret.
    const parsed = new URL(resolved!.proxyUrl);
    expect(decodeURIComponent(parsed.password)).toBe('p@ss:w/o#rd');
    expect(decodeURIComponent(parsed.username)).toBe('socksuser');
  });
});

describe('testConnection', () => {
  it('probes the unsaved form values and saves nothing', async () => {
    const probe = vi.fn().mockResolvedValue({ latencyMs: 1234, ok: true });
    const svc = new AdminConsoleNetworkProxyService(serverDB, ids.admin, {
      gatekeeper,
      probe,
    });

    const result = await svc.testConnection({
      host: '10.255.255.1',
      password: 'tellhow',
      port: 1080,
      protocol: 'socks5h',
      username: 'socksuser',
    });

    expect(result).toEqual({ latencyMs: 1234, ok: true });
    expect(probe).toHaveBeenCalledWith({
      host: '10.255.255.1',
      password: 'tellhow',
      port: 1080,
      protocol: 'socks5h',
      username: 'socksuser',
    });

    // A test never writes: the row still does not exist.
    const row = await service().getConfig();
    expect(row.config.updatedAt).toBeNull();
  });

  it('falls back to the stored credential when the form only changes the address', async () => {
    await service().updateConfig(savedConfig);

    const probe = vi.fn().mockResolvedValue({ latencyMs: 42, ok: false, error: 'nope' });
    const svc = new AdminConsoleNetworkProxyService(serverDB, ids.admin, { gatekeeper, probe });

    const result = await svc.testConnection({ host: '127.0.0.1', port: 9 });

    expect(result).toEqual({ error: 'nope', latencyMs: 42, ok: false });
    expect(probe).toHaveBeenCalledWith(
      expect.objectContaining({ password: 'tellhow', username: 'socksuser' }),
    );
  });

  it('answers without probing when the address is incomplete', async () => {
    const probe = vi.fn();
    const svc = new AdminConsoleNetworkProxyService(serverDB, ids.admin, { gatekeeper, probe });

    const result = await svc.testConnection({ host: '', port: 0 });

    expect(result.ok).toBe(false);
    expect(probe).not.toHaveBeenCalled();
  });

  it('reports a failure instead of throwing, so a test can never block a save', async () => {
    const svc = new AdminConsoleNetworkProxyService(serverDB, ids.admin, {
      gatekeeper,
      probe: async () => ({
        error: 'Timed out connecting to the proxy.',
        latencyMs: 15_000,
        ok: false,
      }),
    });

    await expect(
      svc.testConnection({ host: '10.255.255.1', port: 1080, protocol: 'socks5h' }),
    ).resolves.toEqual({
      error: 'Timed out connecting to the proxy.',
      latencyMs: 15_000,
      ok: false,
    });
  });
});
