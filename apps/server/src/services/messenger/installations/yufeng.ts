import debug from 'debug';

import { getMessengerYufengConfig } from '@/config/messenger';

import type { InstallationCredentials, MessengerInstallationStore } from './types';

const log = debug('lobe-server:messenger:install-store:yufeng');

/**
 * Yufeng bots are global — one deployment-level bot serves every chat — so
 * "tenant" is meaningless. Returns a single DB-backed credential bundle
 * regardless of the inbound payload.
 */
export const YUFENG_INSTALLATION_KEY = 'yufeng:singleton';

const buildCreds = async (): Promise<InstallationCredentials | null> => {
  const config = await getMessengerYufengConfig();
  if (!config) return null;
  return {
    // The bot id is only needed by the Yufeng client for thread identity; use
    // the installation key as the stable opaque application id (mirrors Telegram).
    applicationId: YUFENG_INSTALLATION_KEY,
    botId: config.botId,
    botToken: config.botToken,
    installationKey: YUFENG_INSTALLATION_KEY,
    metadata: { botId: config.botId },
    platform: 'yufeng',
    tenantId: '',
  };
};

export class YufengInstallationStore implements MessengerInstallationStore {
  async resolveByPayload(): Promise<InstallationCredentials | null> {
    const creds = await buildCreds();
    if (!creds) log('resolveByPayload: yufeng credentials not configured in DB');
    return creds;
  }

  async resolveByKey(installationKey: string): Promise<InstallationCredentials | null> {
    if (installationKey !== YUFENG_INSTALLATION_KEY) return null;
    return buildCreds();
  }
}
