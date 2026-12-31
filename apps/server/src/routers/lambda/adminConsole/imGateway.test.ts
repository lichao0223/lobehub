// @vitest-environment node
import { ADMIN_CONSOLE_ERROR } from '@lobechat/types';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getTestDB } from '@/database/core/getTestDB';
import { adminConsoleSettings, imCallbackOutbox, users } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';

import { resolveImCallbackConfig } from '@/business/server/adminConsole/imGateway';

import { adminConsoleRouter } from './index';

/**
 * The IM gateway procedures, driven the way the browser drives them.
 *
 * `get` must only ever return the last-4 mask; `generate` returns the plaintext
 * once and replaces the stored value on every call (reset). `getCallback` /
 * `saveCallback` are the callback card: the secret is masked, an omitted secret
 * keeps the stored one, and neither write drops the other slice. A signed-out
 * caller and a normal member are refused by the shared admin gate.
 */

const mocks = vi.hoisted(() => ({ getServerDB: vi.fn() }));

vi.mock('@/database/core/db-adaptor', () => ({ getServerDB: mocks.getServerDB }));

const serverDB: LobeChatDatabase = await getTestDB();
mocks.getServerDB.mockResolvedValue(serverDB);

const ids = { admin: 'admin-imgateway-admin', member: 'admin-imgateway-member' };

const cleanup = async () => {
  await serverDB.delete(adminConsoleSettings).where(eq(adminConsoleSettings.id, 'singleton'));
  await serverDB.delete(imCallbackOutbox);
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

describe('imGateway.getCallback', () => {
  it('reports unconfigured with no delivery before anything is saved', async () => {
    await expect(admin().imGateway.getCallback()).resolves.toEqual({
      configured: false,
      keyId: null,
      lastDelivery: null,
      maskedSecret: null,
      url: null,
    });
  });

  it('returns the newest non-awaiting delivery row', async () => {
    const seed = {
      agentId: 'agt_cb_demo',
      clientMessageId: 'client-1',
      externalUserId: 'ext-1',
      topicId: 'tpc_cb_1',
      userId: ids.admin,
      userMessageId: 'msg_cb_1',
    };
    await serverDB.insert(imCallbackOutbox).values([
      {
        ...seed,
        attempts: 2,
        eventId: 'evt_cb_old',
        lastAttemptAt: new Date('2026-12-31T08:00:05.000Z'),
        lastErrorCode: 'task_pending',
        lastHttpStatus: 503,
        nextAttemptAt: new Date('2026-12-31T08:25:12.000Z'),
        operationId: 'op_cb_old',
        state: 'pending',
      },
      {
        ...seed,
        clientMessageId: 'client-2',
        eventId: 'evt_cb_new',
        operationId: 'op_cb_new',
        state: 'awaiting',
        userMessageId: 'msg_cb_2',
      },
    ]);

    await expect(admin().imGateway.getCallback()).resolves.toEqual({
      configured: false,
      keyId: null,
      lastDelivery: {
        attempts: 2,
        duplicate: null,
        durationMs: null,
        errorCode: 'task_pending',
        httpStatus: 503,
        lastAttemptAt: '2026-12-31T08:00:05.000Z',
        nextAttemptAt: '2026-12-31T08:25:12.000Z',
        state: 'pending',
      },
      maskedSecret: null,
      url: null,
    });
  });
});

describe('imGateway.saveCallback', () => {
  const secret = Buffer.alloc(32, 3).toString('base64url');
  const callback = {
    keyId: 'demo-k1',
    secret,
    url: 'http://192.168.63.55:7777/api/im/v2/hub/callback',
  };

  it('stores the callback target, masks the secret and keeps the service token', async () => {
    const generated = await admin().imGateway.generate();

    const saved = await admin().imGateway.saveCallback({
      keyId: callback.keyId,
      secret,
      url: callback.url,
    });

    expect(saved).toEqual({
      configured: true,
      keyId: 'demo-k1',
      lastDelivery: null,
      maskedSecret: `••••••••••••••••${secret.slice(-4)}`,
      url: callback.url,
    });
    expect(JSON.stringify(saved)).not.toContain(secret);
    expect((await readStoredConfig())?.imGateway).toEqual({ callback, token: generated.token });
    await expect(admin().imGateway.get()).resolves.toEqual({
      configured: true,
      maskedToken: generated.maskedToken,
    });
  });

  it('keeps the callback when the token is regenerated, and the token when it is saved again', async () => {
    const first = await admin().imGateway.generate();
    await admin().imGateway.saveCallback({ keyId: callback.keyId, secret, url: callback.url });

    const second = await admin().imGateway.generate();
    expect(second.token).not.toBe(first.token);
    expect((await readStoredConfig())?.imGateway).toEqual({ callback, token: second.token });

    await admin().imGateway.saveCallback({
      keyId: 'demo-k2',
      secret,
      url: 'https://im.example.com/hub/callback',
    });
    expect((await readStoredConfig())?.imGateway).toEqual({
      callback: { keyId: 'demo-k2', secret, url: 'https://im.example.com/hub/callback' },
      token: second.token,
    });
  });

  it('keeps the stored secret when the input omits it', async () => {
    await admin().imGateway.saveCallback({ keyId: callback.keyId, secret, url: callback.url });

    const saved = await admin().imGateway.saveCallback({
      keyId: 'demo-k2',
      url: 'https://im.example.com/hub/callback',
    });

    expect(saved).toMatchObject({
      configured: true,
      keyId: 'demo-k2',
      maskedSecret: `••••••••••••••••${secret.slice(-4)}`,
      url: 'https://im.example.com/hub/callback',
    });
    expect((await readStoredConfig())?.imGateway).toEqual({
      callback: { keyId: 'demo-k2', secret, url: 'https://im.example.com/hub/callback' },
    });
  });

  it('rejects an invalid target with BAD_REQUEST and writes nothing', async () => {
    await expect(
      admin().imGateway.saveCallback({
        keyId: 'demo key 1',
        secret: 'demo-secret-2026',
        url: '192.168.63.55:7777/api/im/v2/hub/callback',
      }),
    ).rejects.toMatchObject({
      code: 'BAD_REQUEST',
      message: ADMIN_CONSOLE_ERROR.invalidImCallbackConfig,
    });
    await expect(readStoredConfig()).resolves.toBeUndefined();
  });

  it('refuses a signed-out caller and a normal member', async () => {
    await expect(callerFor(undefined).imGateway.getCallback()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });
    await expect(callerFor(ids.member).imGateway.getCallback()).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    await expect(
      callerFor(ids.member).imGateway.saveCallback({
        keyId: callback.keyId,
        secret,
        url: callback.url,
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });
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
