// @vitest-environment node
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '@/database/core/getTestDB';
import { adminConsoleSettings, users } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';

import { adminConsoleRouter } from './index';

/**
 * The three admin procedures, driven the way the browser drives them.
 *
 * This is the layer where "the read never returns the password" has to hold:
 * the service already drops it, but only a caller-level assertion proves the
 * tRPC response body is clean, and it is the response body that reaches the
 * network. The stored row is checked in the same test to show the plaintext is
 * not sitting in `config.networkProxy` either.
 */

const mocks = vi.hoisted(() => ({ getServerDB: vi.fn() }));

vi.mock('@/database/core/db-adaptor', () => ({ getServerDB: mocks.getServerDB }));

const serverDB: LobeChatDatabase = await getTestDB();
mocks.getServerDB.mockResolvedValue(serverDB);

const ids = { admin: 'admin-netproxy-admin', member: 'admin-netproxy-member' };

const PASSWORD = 'tellhow'; // the real proxy's password, used to prove it never echoes
const USERNAME = 'socksuser';

const proxyInput = {
  enabled: true,
  host: '23.149.36.133',
  noProxy: 'localhost,127.0.0.1',
  password: PASSWORD,
  port: 1080,
  protocol: 'socks5h' as const,
  username: USERNAME,
};

let originalSecret: string | undefined;

beforeAll(() => {
  originalSecret = process.env.KEY_VAULTS_SECRET;
  process.env.KEY_VAULTS_SECRET = 'Q10pwdq00KXUu9R+c8A8p4PSlIRWi7KwgUophBtkHVk=';
});

afterAll(() => {
  if (originalSecret === undefined) delete process.env.KEY_VAULTS_SECRET;
  else process.env.KEY_VAULTS_SECRET = originalSecret;
});

const cleanup = async () => {
  await serverDB.delete(adminConsoleSettings).where(eq(adminConsoleSettings.id, 'singleton'));
  await serverDB.delete(users).where(eq(users.id, ids.admin));
  await serverDB.delete(users).where(eq(users.id, ids.member));
};

beforeEach(async () => {
  await cleanup();
  await serverDB.insert(users).values([
    { email: 'admin@tellhowsoft.com', id: ids.admin, role: 'admin', username: 'NETPROXY-ADMIN' },
    { email: 'member@tellhowsoft.com', id: ids.member, role: 'user', username: 'NETPROXY-MEMBER' },
  ]);
});

afterEach(cleanup);

const callerFor = (userId?: string) => adminConsoleRouter.createCaller({ userId } as never);
const admin = () => callerFor(ids.admin);

const readStoredProxy = async () => {
  const [row] = await serverDB
    .select()
    .from(adminConsoleSettings)
    .where(eq(adminConsoleSettings.id, 'singleton'));

  return row?.config.networkProxy;
};

describe('getNetworkProxyConfig', () => {
  it('returns defaults before anything is saved, without a credential', async () => {
    const result = await admin().getNetworkProxyConfig();

    expect(result.config).toMatchObject({
      credentialConfigured: false,
      credentialUpdatedAt: null,
      enabled: false,
      noProxy: 'localhost,127.0.0.1',
      protocol: 'socks5h',
      updatedAt: null,
    });
  });

  it('never puts the password — or the ciphertext — in the response body', async () => {
    await admin().updateNetworkProxyConfig(proxyInput);

    const result = await admin().getNetworkProxyConfig();
    const serialized = JSON.stringify(result);

    // The flag is the whole credential surface the page gets.
    expect(result.config.credentialConfigured).toBe(true);
    expect(result.config.credentialUpdatedAt).toBeTruthy();

    expect(serialized).not.toContain(PASSWORD);
    expect(serialized).not.toContain(USERNAME);
    expect(serialized).not.toContain('ciphertext');
    expect(serialized).not.toContain('credential"');
    expect(Object.keys(result.config).sort()).toEqual([
      'credentialConfigured',
      'credentialUpdatedAt',
      'enabled',
      'host',
      'noProxy',
      'port',
      'protocol',
      'updatedAt',
      'updatedBy',
    ]);
  });

  it('reflects a save: address, protocol and bypass list round-trip', async () => {
    const saved = await admin().updateNetworkProxyConfig(proxyInput);

    expect(saved.config).toMatchObject({
      enabled: true,
      host: '23.149.36.133',
      noProxy: 'localhost,127.0.0.1',
      port: 1080,
      protocol: 'socks5h',
      // The page shows a human name, never the raw user id.
      updatedBy: 'NETPROXY-ADMIN',
    });
    await expect(admin().getNetworkProxyConfig()).resolves.toEqual(saved);

    // Authoritative-enough for a reviewer: the row itself holds no plaintext.
    const stored = await readStoredProxy();
    expect(JSON.stringify(stored)).not.toContain(PASSWORD);
    expect(stored?.credential?.ciphertext).toBeTruthy();
  });

  it('keeps the stored credential on a save that omits the password', async () => {
    await admin().updateNetworkProxyConfig(proxyInput);
    const { password: _password, username: _username, ...withoutCredential } = proxyInput;
    const storedBefore = (await readStoredProxy())?.credential;

    const second = await admin().updateNetworkProxyConfig({ ...withoutCredential, port: 1081 });

    expect(second.config.port).toBe(1081);
    expect(second.config.credentialConfigured).toBe(true);
    // An omitted password must leave the ciphertext byte-for-byte untouched.
    expect((await readStoredProxy())?.credential).toEqual(storedBefore);
  });

  it('drops the credential on clearCredential', async () => {
    await admin().updateNetworkProxyConfig(proxyInput);

    const cleared = await admin().updateNetworkProxyConfig({
      clearCredential: true,
      enabled: true,
      host: proxyInput.host,
      port: 1080,
      protocol: 'socks5h',
    });

    expect(cleared.config.credentialConfigured).toBe(false);
    expect(cleared.config.credentialUpdatedAt).toBeNull();
    expect((await readStoredProxy())?.credential).toBeNull();
  });
});

describe('admin gate', () => {
  it('refuses a signed-out caller and a normal member', async () => {
    await expect(callerFor(undefined).getNetworkProxyConfig()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(callerFor(ids.member).getNetworkProxyConfig()).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(callerFor(ids.member).testNetworkProxyConnection({})).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

describe('testNetworkProxyConnection', () => {
  it('rejects an unusable address at the wire schema', async () => {
    // A scheme or path in `host` is a field error from zod, not a probe result;
    // `URL` would otherwise parse `socks5h://a/b:1080` into host `a`.
    await expect(
      admin().testNetworkProxyConnection({ host: 'socks5h://23.149.36.133:1080' }),
    ).rejects.toMatchObject({ code: 'BAD_REQUEST' });
  });

  it('answers a shape — ok, latencyMs, and error when it fails — and never the credential', async () => {
    await admin().updateNetworkProxyConfig(proxyInput);

    // Port 9 on loopback: connection refused, so no network dependency.
    const result = await admin().testNetworkProxyConnection({
      host: '127.0.0.1',
      password: PASSWORD,
      port: 9,
      protocol: 'socks5h',
      username: USERNAME,
    });

    expect(result.ok).toBe(false);
    expect(typeof result.latencyMs).toBe('number');
    expect(typeof result.error).toBe('string');
    expect(JSON.stringify(result)).not.toContain(PASSWORD);
  });
});
