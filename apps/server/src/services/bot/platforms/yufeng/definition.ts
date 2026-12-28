import { MessageApiName } from '@lobechat/builtin-tool-message';

import type { PlatformDefinition } from '../types';
import { YufengClientFactory } from './client';
import { YUFENG_PLATFORM_ID } from './protocol';
import { schema } from './schema';

/**
 * 一期（v6 C4）只落 B4 发送 / B5 编辑 / B6 typing：媒体、投票、话题、
 * reaction、历史读取都不在协议面，逐项列出不支持的 API。
 */
const YUFENG_UNSUPPORTED_MESSAGE_APIS: string[] = [
  MessageApiName.createPoll,
  MessageApiName.createThread,
  MessageApiName.deleteMessage,
  MessageApiName.getChannelInfo,
  MessageApiName.getMemberInfo,
  MessageApiName.getReactions,
  MessageApiName.listChannels,
  MessageApiName.listPins,
  MessageApiName.listThreads,
  MessageApiName.pinMessage,
  MessageApiName.reactToMessage,
  MessageApiName.readDocument,
  MessageApiName.readMessages,
  MessageApiName.replyToThread,
  MessageApiName.searchMessages,
  MessageApiName.sendDirectMessage,
  MessageApiName.unpinMessage,
];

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
  unsupportedMessageApis: YUFENG_UNSUPPORTED_MESSAGE_APIS,
  clientFactory: new YufengClientFactory(),
};
