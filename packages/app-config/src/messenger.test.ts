import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  getEnabledMessengerPlatforms,
  getMessengerWechatConfig,
  getMessengerYufengConfig,
  invalidateMessengerConfigCache,
  isMessengerPlatformEnabled,
} from './messenger';

const {
  gatewayEnvState,
  mockFindEnabledByPlatform,
  mockGetServerDB,
  mockInitWithEnvKey,
  mockResolveYufengSecretToken,
  mockSetWebhook,
  redisEnvState,
} = vi.hoisted(() => ({
  gatewayEnvState: {
    MESSAGE_GATEWAY_ENABLED: '1' as string | undefined,
    MESSAGE_GATEWAY_NODE_PLATFORMS: undefined as string | undefined,
    MESSAGE_GATEWAY_NODE_URL: undefined as string | undefined,
    MESSAGE_GATEWAY_SERVICE_TOKEN: 'gateway-token' as string | undefined,
    MESSAGE_GATEWAY_URL: 'https://gateway.example.com' as string | undefined,
  },
  mockFindEnabledByPlatform: vi.fn(),
  mockGetServerDB: vi.fn(),
  mockInitWithEnvKey: vi.fn(),
  mockResolveYufengSecretToken: vi.fn((botToken: string) => `secret-${botToken}`),
  mockSetWebhook: vi.fn(),
  redisEnvState: { REDIS_URL: 'redis://localhost:6379' as string | undefined },
}));

vi.mock('@/envs/app', () => ({ appEnv: { APP_URL: 'https://app.example.com' } }));
vi.mock('@/envs/gateway', () => ({ gatewayEnv: gatewayEnvState }));
vi.mock('@/envs/redis', () => ({ redisEnv: redisEnvState }));
vi.mock('@/database/core/db-adaptor', () => ({ getServerDB: mockGetServerDB }));
vi.mock('@/database/models/systemBotProvider', () => ({
  SystemBotProviderModel: { findEnabledByPlatform: mockFindEnabledByPlatform },
}));
vi.mock('@/server/modules/KeyVaultsEncrypt', () => ({
  KeyVaultsGateKeeper: { initWithEnvKey: mockInitWithEnvKey },
}));
vi.mock('@/server/services/bot/platforms/yufeng/api', () => ({
  YufengApi: class {
    setWebhook = mockSetWebhook;
  },
}));
vi.mock('@/server/services/bot/platforms/yufeng/helpers', () => ({
  resolveYufengSecretToken: mockResolveYufengSecretToken,
}));

describe('getMessengerWechatConfig', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllEnvs();
    invalidateMessengerConfigCache();
    gatewayEnvState.MESSAGE_GATEWAY_ENABLED = '1';
    gatewayEnvState.MESSAGE_GATEWAY_URL = 'https://gateway.example.com';
    gatewayEnvState.MESSAGE_GATEWAY_SERVICE_TOKEN = 'gateway-token';
    gatewayEnvState.MESSAGE_GATEWAY_NODE_URL = undefined;
    gatewayEnvState.MESSAGE_GATEWAY_NODE_PLATFORMS = undefined;
    redisEnvState.REDIS_URL = 'redis://localhost:6379';
    mockGetServerDB.mockResolvedValue({});
    mockInitWithEnvKey.mockResolvedValue({});
    mockFindEnabledByPlatform.mockResolvedValue({ platform: 'wechat' });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns the enabled provider when all polling prerequisites are configured', async () => {
    await expect(getMessengerWechatConfig()).resolves.toEqual({ enabled: true });
    expect(mockFindEnabledByPlatform).toHaveBeenCalledWith({}, 'wechat', {});
  });

  it.each([
    ['gateway disabled', () => (gatewayEnvState.MESSAGE_GATEWAY_ENABLED = '0')],
    ['gateway URL missing', () => (gatewayEnvState.MESSAGE_GATEWAY_URL = undefined)],
    ['gateway token missing', () => (gatewayEnvState.MESSAGE_GATEWAY_SERVICE_TOKEN = undefined)],
    ['Redis URL missing', () => (redisEnvState.REDIS_URL = undefined)],
    ['Redis explicitly disabled', () => vi.stubEnv('DISABLE_REDIS', '1')],
  ])('does not advertise WeChat when %s', async (_case, arrange) => {
    arrange();

    await expect(getMessengerWechatConfig()).resolves.toBeNull();
    expect(mockFindEnabledByPlatform).not.toHaveBeenCalled();
  });

  it('advertises WeChat when it is routed to the node host and the default host is live', async () => {
    // The cutover shape. WeChat's connection lives on the Node gateway while
    // the default host still carries every other platform.
    gatewayEnvState.MESSAGE_GATEWAY_NODE_URL = 'https://node-gateway.example.com';
    gatewayEnvState.MESSAGE_GATEWAY_NODE_PLATFORMS = 'wechat';

    await expect(getMessengerWechatConfig()).resolves.toEqual({ enabled: true });
  });

  it('does not advertise WeChat on a node-only deployment', async () => {
    // The runtime only enters gateway mode with a configured default host, so
    // here nothing would ever serve these links — advertising WeChat would
    // offer users a channel that silently never connects.
    gatewayEnvState.MESSAGE_GATEWAY_URL = undefined;
    gatewayEnvState.MESSAGE_GATEWAY_NODE_URL = 'https://node-gateway.example.com';
    gatewayEnvState.MESSAGE_GATEWAY_NODE_PLATFORMS = 'wechat';

    await expect(getMessengerWechatConfig()).resolves.toBeNull();
    expect(mockFindEnabledByPlatform).not.toHaveBeenCalled();
  });
});

describe('getMessengerYufengConfig', () => {
  const flush = async () => {
    await Promise.resolve();
    await Promise.resolve();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    invalidateMessengerConfigCache();
    mockGetServerDB.mockResolvedValue({});
    mockInitWithEnvKey.mockResolvedValue({});
    mockSetWebhook.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads botId from applicationId and botToken from credentials, then registers the B2 webhook', async () => {
    mockFindEnabledByPlatform.mockResolvedValue({
      applicationId: 'bot-1',
      credentials: { botToken: 'tok-a' },
      platform: 'yufeng',
    });

    await expect(getMessengerYufengConfig()).resolves.toEqual({
      botId: 'bot-1',
      botToken: 'tok-a',
    });
    expect(mockResolveYufengSecretToken).toHaveBeenCalledWith('tok-a');
    expect(mockSetWebhook).toHaveBeenCalledWith(
      'https://app.example.com/api/agent/messenger/webhooks/yufeng',
      'secret-tok-a',
    );
  });

  it('falls back to credentials.botId when applicationId is empty', async () => {
    mockFindEnabledByPlatform.mockResolvedValue({
      applicationId: null,
      credentials: { botId: 'bot-2', botToken: 'tok-b' },
      platform: 'yufeng',
    });

    await expect(getMessengerYufengConfig()).resolves.toEqual({
      botId: 'bot-2',
      botToken: 'tok-b',
    });
  });

  it('returns null and skips webhook registration when botToken is missing', async () => {
    mockFindEnabledByPlatform.mockResolvedValue({
      applicationId: 'bot-3',
      credentials: {},
      platform: 'yufeng',
    });

    await expect(getMessengerYufengConfig()).resolves.toBeNull();
    expect(mockSetWebhook).not.toHaveBeenCalled();
  });

  it('returns null and skips webhook registration when botId is missing', async () => {
    mockFindEnabledByPlatform.mockResolvedValue({
      applicationId: null,
      credentials: { botToken: 'tok-c' },
      platform: 'yufeng',
    });

    await expect(getMessengerYufengConfig()).resolves.toBeNull();
    expect(mockSetWebhook).not.toHaveBeenCalled();
  });

  it('registers the webhook once per process even after the config cache expires', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    mockFindEnabledByPlatform.mockResolvedValue({
      applicationId: 'bot-dedupe',
      credentials: { botToken: 'tok-dedupe' },
      platform: 'yufeng',
    });

    await getMessengerYufengConfig();
    await flush();

    now += 120_000;
    await getMessengerYufengConfig();

    expect(mockSetWebhook).toHaveBeenCalledTimes(1);
  });

  it('does not reject reads when B2 fails and retries only after the throttle', async () => {
    let now = 2_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    mockFindEnabledByPlatform.mockResolvedValue({
      applicationId: 'bot-retry',
      credentials: { botToken: 'tok-retry' },
      platform: 'yufeng',
    });
    mockSetWebhook.mockRejectedValueOnce(new Error('gateway down'));

    await expect(getMessengerYufengConfig()).resolves.toEqual({
      botId: 'bot-retry',
      botToken: 'tok-retry',
    });
    await flush();
    expect(mockSetWebhook).toHaveBeenCalledTimes(1);

    // Still inside the 60s retry throttle.
    now += 10_000;
    await getMessengerYufengConfig();
    expect(mockSetWebhook).toHaveBeenCalledTimes(1);

    // Past both the throttle and the 30s config cache TTL → retry.
    now += 120_000;
    await getMessengerYufengConfig();
    expect(mockSetWebhook).toHaveBeenCalledTimes(2);
  });

  it('counts yufeng as enabled and advertises it in getEnabledMessengerPlatforms', async () => {
    mockFindEnabledByPlatform.mockImplementation(async (_db: unknown, platform: string) =>
      platform === 'yufeng'
        ? { applicationId: 'bot-4', credentials: { botToken: 'tok-d' }, platform: 'yufeng' }
        : null,
    );

    await expect(isMessengerPlatformEnabled('yufeng')).resolves.toBe(true);
    await expect(getEnabledMessengerPlatforms()).resolves.toEqual(['yufeng']);
  });
});
