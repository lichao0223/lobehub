import { PLATFORM_UNSUPPORTED_MESSAGE_APIS } from '../messageCapabilities';
import type { PlatformDefinition } from '../types';
import { YufengClientFactory } from './client';
import { YUFENG_PLATFORM_ID } from './protocol';
import { schema } from './schema';

/**
 * 一期（v6 C4）只落 B4 发送 / B5 编辑 / B6 typing：媒体、投票、话题、
 * reaction、历史读取都不在协议面。能力表以 `PLATFORM_UNSUPPORTED_MESSAGE_APIS`
 * 为唯一真源（lobe-message 没有 yufeng service，故全部渠道 API 不支持）。
 */
export const yufeng: PlatformDefinition = {
  id: YUFENG_PLATFORM_ID,
  name: 'Yufeng',
  connectionMode: 'webhook',
  description: 'Connect a Yufeng IM bot over the native v6 protocol',
  // 口令派生自 botToken（helpers），不需要用户手填 secretToken。
  showWebhookUrl: true,
  supportsMarkdown: true,
  supportsMessageEdit: true,
  schema,
  unsupportedMessageApis: PLATFORM_UNSUPPORTED_MESSAGE_APIS.yufeng,
  clientFactory: new YufengClientFactory(),
};
