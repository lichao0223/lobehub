import i18n from 'i18next';
import { describe, expect, it, vi } from 'vitest';

import integrationEn from '@/locales/default/integration';

import integrationZh from '../../locales/zh-CN/integration.json';
import { tfsService } from './tfs';

// vi.mock is hoisted above the imports by vitest; written here only to keep
// import statements physically first.
vi.mock('@/libs/trpc/client', () => ({
  lambdaClient: {
    tfs: {
      connect: { mutate: vi.fn() },
      disconnect: { mutate: vi.fn() },
      agentContext: { query: vi.fn() },
      resolveRepository: { query: vi.fn() },
      status: { query: vi.fn() },
    },
  },
}));

void i18n.addResourceBundle('en-US', 'integration', integrationEn, true, true);
void i18n.addResourceBundle('zh-CN', 'integration', integrationZh, true, true);

const errorMessage = (message: string) => Object.assign(new Error(message), { message });

describe('tfsService error mapping', () => {
  it('keeps the localized message when the server appends an HTTP detail suffix', async () => {
    const { lambdaClient } = await import('@/libs/trpc/client');
    vi.mocked(lambdaClient.tfs.status.query).mockRejectedValueOnce(
      errorMessage('TFS_AUTH_FAILED (HTTP 401): 401 - 未授权: 由于凭据无效，访问被拒绝。'),
    );

    await expect(tfsService.query({ kind: 'status' })).rejects.toThrow(
      'TFS 认证失败，请更新你的个人账号凭据。',
    );
  });

  it('maps TFS_IDENTITY_TAKEN to the exclusivity copy', async () => {
    const { lambdaClient } = await import('@/libs/trpc/client');
    vi.mocked(lambdaClient.tfs.status.query).mockRejectedValueOnce(
      errorMessage('TFS_IDENTITY_TAKEN'),
    );

    await expect(tfsService.query({ kind: 'status' })).rejects.toThrow(
      '该 TFS 账号已绑定其他 LobeHub 用户。',
    );
  });

  it('falls back to the generic copy for non-TFS errors', async () => {
    const { lambdaClient } = await import('@/libs/trpc/client');
    vi.mocked(lambdaClient.tfs.status.query).mockRejectedValueOnce(errorMessage('fetch failed'));

    await expect(tfsService.query({ kind: 'status' })).rejects.toThrow(
      '无法访问 TFS 或响应不兼容，请重试。',
    );
  });
});
