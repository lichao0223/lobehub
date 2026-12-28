import debug from 'debug';

import { YufengApi, YufengApiError } from './api';
import { stripYufengHTML } from './markdownToHTML';

const log = debug('bot-platform:yufeng:fallback');

/**
 * B4 发消息 + v6 B0.1 `text_invalid_markup` 降级：去掉 HTML 标记重试一次。
 * adapter 与 messenger（client.getMessenger）共用，避免两份降级实现。
 */
export const sendWithPlainFallback = async (
  api: YufengApi,
  chatId: string,
  text: string,
): Promise<string> => {
  try {
    return await api.sendMessage(chatId, text);
  } catch (error) {
    if (error instanceof YufengApiError && error.code === 'text_invalid_markup') {
      log('markup rejected on create, retrying as plain text');
      return await api.sendMessage(chatId, stripYufengHTML(text));
    }
    throw error;
  }
};

/**
 * B5 编辑 + v6 B0.1 降级（返回最终承载该消息的 message id）：
 * - not_modified：静默成功，返回原 messageId。
 * - message_not_found：放弃编辑，改 B4 新发，返回新 messageId。
 * - text_invalid_markup：去标记纯文本重发 PATCH 一次，返回原 messageId。
 */
export const editWithPlainFallback = async (
  api: YufengApi,
  chatId: string,
  messageId: string,
  text: string,
): Promise<string> => {
  try {
    await api.editMessage(chatId, messageId, text);
    return messageId;
  } catch (error) {
    if (!(error instanceof YufengApiError)) throw error;
    if (error.code === 'not_modified') return messageId;
    if (error.code === 'message_not_found') {
      log('edit failed (message_not_found), falling back to create: %s', messageId);
      return await sendWithPlainFallback(api, chatId, text);
    }
    if (error.code === 'text_invalid_markup') {
      log('markup rejected on edit, retrying as plain text');
      await api.editMessage(chatId, messageId, stripYufengHTML(text));
      return messageId;
    }
    throw error;
  }
};
