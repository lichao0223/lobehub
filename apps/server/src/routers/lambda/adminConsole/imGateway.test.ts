// @vitest-environment node
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '@/database/core/getTestDB';
import { adminConsoleSettings, users } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';

import { resolveImCallbackConfig } from '@/business/server/adminConsole/imGateway';

import { adminConsoleRouter } from './index';

/**
 * The IM gateway token procedures, driven the way the browser drives them.
 *
 * `get` must only ever return the last-4 mask; `generate` returns the plaintext
 * once and replaces the stored value on every call (reset). A signed-out caller
 * and a normal member are refused by the shared admin gate.
 */

const mocks = vi.hoisted(() => ({ getServerDB: vi.fn() }));

vi.mock('@/database/core/db-adaptor', () => ({ getServerDB: mocks.getServerDB }));

const serverDB: LobeChatDatabase = await getTestDB();
mocks.getServerDB.mockResolvedValue(serverDB);

const ids = { admin: 'admin-imgateway-admin', member: 'admin-imgateway-member' };

const cleanup = async () => {
  await serverDB.delete(adminConsoleSettings).where(eq(adminConsoleSettings.id, 'singleton'));
  await serverDB.delete(users).where(eq(users.id, ids.admin));
  await serverDB.delete(users).where(eq(users.id, ids.member));
};

beforeEach(async () => {
  await cleanup();
  await serverDB.insert(users).values([
    { email: 'admin@tellhowsoft.com', id: ids.admin, role: 'admin', username: 'IMGATEWAY-ADMIN' },
    { email: 'member@tellhowsoft.com', id: ids.member, role: 'user', username: 'IMGATEWAY-MEMBER' },
  ]);
});

afterEach(cleanup);

const callerFor = (userId?: string) => adminConsoleRouter.createCaller({ userId } as never);
const admin = () => callerFor(ids.admin);

const readStoredConfig = async () => {
  const [row] = await serverDB
    .select()
    .from(adminConsoleSettings)
    .where(eq(adminConsoleSettings.id, 'singleton'));

  return row?.config;
};

describe('imGateway.get', () => {
  it('reports unconfigured before a token exists', async () => {
    await expect(admin().imGateway.get()).resolves.toEqual({
      configured: false,
      maskedToken: null,
    });
  });
});

describe('imGateway.generate', () => {
  it('stores a 32-byte base64url token and get returns only the last-4 mask', async () => {
    const generated = await admin().imGateway.generate();

    expect(generated.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generated.maskedToken).toBe(`••••••••${generated.token.slice(-4)}`);
    expect(generated.maskedToken).not.toContain(generated.token);

    // The jsonb row carries the plaintext (zero migration) so the OpenAPI auth
    // layer can verify an incoming bearer token against it.
    expect((await readStoredConfig())?.imGateway).toEqual({ token: generated.token });

    const status = await admin().imGateway.get();
    expect(status).toEqual({ configured: true, maskedToken: generated.maskedToken });
    expect(JSON.stringify(status)).not.toContain(generated.token);
    expect(Object.keys(status).sort()).toEqual(['configured', 'maskedToken']);
  });

  it('acts as reset: a second call stores a new token and drops the old one', async () => {
    const first = await admin().imGateway.generate();
    const second = await admin().imGateway.generate();

    expect(second.token).not.toBe(first.token);
    expect(second.maskedToken).toBe(`••••••••${second.token.slice(-4)}`);

    const stored = await readStoredConfig();
    expect(stored?.imGateway).toEqual({ token: second.token });
    expect(JSON.stringify(stored)).not.toContain(first.token);

    await expect(admin().imGateway.get()).resolves.toEqual({
      configured: true,
      maskedToken: second.maskedToken,
    });
  });

  it('keeps the other config slices when it writes the token', async () => {
    await serverDB.insert(adminConsoleSettings).values({
      config: { labs: { flags: { someFlag: true }, mode: 'admin' } },
      id: 'singleton',
      updatedBy: ids.admin,
    });

    const generated = await admin().imGateway.generate();
    const stored = await readStoredConfig();

    expect(stored?.imGateway).toEqual({ token: generated.token });
    expect(stored?.labs).toEqual({ flags: { someFlag: true }, mode: 'admin' });
  });
});

describe('admin gate', () => {
  it('refuses a signed-out caller and a normal member', async () => {
    await expect(callerFor(undefined).imGateway.get()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(callerFor(ids.member).imGateway.get()).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(callerFor(ids.member).imGateway.generate()).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });
});

describe('resolveImCallbackConfig', () => {
  const secret = Buffer.alloc(32, 3).toString('base64url');
  const callback = {
    keyId: 'demo-k1',
    secret,
    url: 'http://192.168.63.55:7777/api/im/v2/hub/callback',
  };

  const writeCallback = async (value: unknown) => {
    await serverDB
      .insert(adminConsoleSettings)
      .values({
        config: { imGateway: { callback: value } } as never,
        id: 'singleton',
        updatedBy: ids.admin,
      })
      .onConflictDoUpdate({
        set: { config: { imGateway: { callback: value } } as never, updatedBy: ids.admin },
        target: adminConsoleSettings.id,
      });
  };

  it('returns null while the callback slice is not stored', async () => {
    await expect(resolveImCallbackConfig(serverDB)).resolves.toBeNull();
  });

  it('reads config.imGateway.callback once url, keyId and secret are valid', async () => {
    await serverDB.insert(adminConsoleSettings).values({
      config: { imGateway: { callback, token: 'service-token' } },
      id: 'singleton',
      updatedBy: ids.admin,
    });

    await expect(resolveImCallbackConfig(serverDB)).resolves.toEqual(callback);
  });

  it.each([
    ['missing secret', { keyId: 'demo-k1', url: callback.url }],
    ['missing key id', { secret, url: callback.url }],
    ['missing url', { keyId: 'demo-k1', secret }],
    ['not a url', { ...callback, url: 'not-a-url' }],
    ['non-http url', { ...callback, url: 'ftp://host/callback' }],
    ['bad key id', { ...callback, keyId: 'bad key id' }],
    ['secret too short', { ...callback, secret: Buffer.alloc(16, 3).toString('base64url') }],
    ['secret not base64url', { ...callback, secret: 'not base64url at all!' }],
  ])('returns null when the stored config is unusable (%s)', async (_label, value) => {
    await writeCallback(value);

    await expect(resolveImCallbackConfig(serverDB)).resolves.toBeNull();
  });
});
