// @vitest-environment node
import type * as DatabaseModule from '@lobechat/database';
import type { LobeChatDatabase } from '@lobechat/database';
import { getTestDB } from '@lobechat/database/test-utils';
import type { CompanyModel } from '@lobechat/types';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AdminConsoleModelService } from '@/business/server/adminConsole/modelService';
import {
  ensureCompanyProviderReady,
  getCompanyProviderRuntime,
  invalidateCompanyProviderCache,
} from '@/business/server/companyProvider';
import { adminConsoleSettings, aiProviders, users } from '@/database/schemas';
import { KeyVaultsGateKeeper } from '@/server/modules/KeyVaultsEncrypt';
import { getAutoMemoryRuntime } from '@/server/services/memory/userMemory/auto/runtime';

const mocks = vi.hoisted(() => ({ getServerDB: vi.fn() }));

vi.mock('@lobechat/database', async (importOriginal) => ({
  ...(await importOriginal<typeof DatabaseModule>()),
  getServerDB: mocks.getServerDB,
}));

// The locked writer model only exists in the cloud build; pin it here the way
// auto/__tests__/service.test.ts does so the automatic branch is exercisable.
vi.mock('@lobechat/business-const', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  LOCKED_MEMORY_WRITER_MODEL: { model: 'tellhow-chat-1', provider: 'tellhow' },
}));

const serverDB: LobeChatDatabase = await getTestDB();
mocks.getServerDB.mockResolvedValue(serverDB);

const userId = 'persona-auto-runtime-user';
const baseURL = 'http://10.20.30.40:8080/v1';

const chatModel: CompanyModel = {
  contextWindowTokens: 32_768,
  id: 'tellhow-chat-1',
  name: 'Tellhow Chat 1',
  open: true,
  source: 'manual',
  type: 'chat',
};

let originalSecret: string | undefined;

beforeAll(async () => {
  // Both the console write (encrypt) and the runtime read (decrypt) go through
  // KeyVaultsGateKeeper, which needs the secret — same setup as
  // companyProvider.integration.test.ts.
  originalSecret = process.env.KEY_VAULTS_SECRET;
  process.env.KEY_VAULTS_SECRET = 'Q10pwdq00KXUu9R+c8A8p4PSlIRWi7KwgUophBtkHVk=';
});

afterAll(() => {
  if (originalSecret === undefined) delete process.env.KEY_VAULTS_SECRET;
  else process.env.KEY_VAULTS_SECRET = originalSecret;
});

beforeEach(async () => {
  invalidateCompanyProviderCache();
  await serverDB.delete(aiProviders).where(eq(aiProviders.id, 'tellhow'));
  await serverDB.delete(adminConsoleSettings).where(eq(adminConsoleSettings.id, 'singleton'));
  await serverDB.delete(users).where(eq(users.id, userId));
  await serverDB.insert(users).values({ id: userId });
});

/**
 * T-473 regression: the upstream automatic persona branch must work with the
 * fork's `getAutoMemoryRuntime` / `initModelRuntimeFromDB` — the path that
 * carries the company-credential resolution (CUST-011). The existing
 * service.test.ts mocks `getAutoMemoryRuntime` away entirely, so this is the
 * only test that runs the automatic branch against the real runtime resolver.
 */
describe('persona automatic branch × fork runtime (T-473)', () => {
  it('builds a tellhow runtime from the console credential without any per-user keyVaults', async () => {
    const gateKeeper = await KeyVaultsGateKeeper.initWithEnvKey();
    await new AdminConsoleModelService(serverDB, userId, {
      gatekeeper: { encrypt: (plaintext) => gateKeeper.encrypt(plaintext) },
    }).updateConfig({
      apiKey: 'sk-tellhow-persona',
      baseURL,
      enabled: true,
      models: [chatModel],
    });

    // What fork's getAutoMemoryRuntime does inside initModelRuntimeFromDB:
    // warm the company snapshot before the sync payload builder reads it.
    await ensureCompanyProviderReady('tellhow', serverDB);

    const { model, runtime } = await getAutoMemoryRuntime(serverDB, userId);
    const [providerRow] = await serverDB
      .select({ keyVaults: aiProviders.keyVaults })
      .from(aiProviders)
      .where(eq(aiProviders.id, 'tellhow'));

    expect(model).toBe('tellhow-chat-1');
    expect(runtime).toBeDefined();
    expect(typeof runtime.chat).toBe('function');
    // The company path owns credentials: the user-side tellhow row never
    // carries them (a fork without ensureCompanyProviderReady would build a
    // keyless runtime that fails on every call instead).
    expect(providerRow?.keyVaults ?? null).toBeNull();
    expect(await getCompanyProviderRuntime(serverDB)).toMatchObject({
      apiKey: 'sk-tellhow-persona',
      baseURL,
    });
  });

  it('fails with the readable "service unavailable" error when the console has no credential', async () => {
    // AgentRuntimeError is a plain payload, not an Error instance, so inspect
    // the rejection reason instead of rejects.toThrow.
    const error = await getAutoMemoryRuntime(serverDB, userId).catch((value) => value);

    expect(error).toMatchObject({
      error: { message: expect.stringContaining('The Tellhow AI service is not available') },
      errorType: 'NoAvailableProvider',
    });
  });
});
