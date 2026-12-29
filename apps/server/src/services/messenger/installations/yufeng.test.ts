// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { YUFENG_INSTALLATION_KEY, YufengInstallationStore } from './yufeng';

vi.mock('@/config/messenger', () => ({
  getMessengerYufengConfig: vi.fn(),
}));

const { getMessengerYufengConfig } = await import('@/config/messenger');

const VALID_CONFIG = { botId: 'bot-10001', botToken: 'yf-bot-token' };

beforeEach(() => {
  vi.mocked(getMessengerYufengConfig).mockResolvedValue(VALID_CONFIG as any);
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('YufengInstallationStore.resolveByPayload', () => {
  it('returns DB-backed credentials regardless of payload', async () => {
    const store = new YufengInstallationStore();
    const creds = await store.resolveByPayload();
    expect(creds).toEqual({
      applicationId: YUFENG_INSTALLATION_KEY,
      botId: 'bot-10001',
      botToken: 'yf-bot-token',
      installationKey: YUFENG_INSTALLATION_KEY,
      metadata: { botId: 'bot-10001' },
      platform: 'yufeng',
      tenantId: '',
    });
  });

  it('returns null when yufeng is not configured', async () => {
    vi.mocked(getMessengerYufengConfig).mockResolvedValueOnce(null);
    const store = new YufengInstallationStore();
    expect(await store.resolveByPayload()).toBeNull();
  });
});

describe('YufengInstallationStore.resolveByKey', () => {
  it('returns the DB-backed credentials when the key matches the singleton', async () => {
    const store = new YufengInstallationStore();
    const creds = await store.resolveByKey(YUFENG_INSTALLATION_KEY);
    expect(creds?.botToken).toBe('yf-bot-token');
    expect(creds?.tenantId).toBe('');
  });

  it('returns null for any other installation key', async () => {
    const store = new YufengInstallationStore();
    expect(await store.resolveByKey('yufeng:other')).toBeNull();
    expect(getMessengerYufengConfig).not.toHaveBeenCalled();
  });
});
