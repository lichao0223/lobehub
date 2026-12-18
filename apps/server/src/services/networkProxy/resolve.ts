import type { LobeChatDatabase } from '@lobechat/database';

import {
  type ResolvedGitProxy,
  resolveGitProxy,
} from '@/business/server/adminConsole/networkProxy';

import { withGitProxyEnv } from './gitEnv';

/**
 * The proxy every server-side git execution point reads (CUST-026).
 *
 * One function for all of them, so the rules — host-scoped keys only, appended
 * to whatever `GIT_CONFIG_*` the command already carries, nothing at all when
 * the feature is off — are decided in one place instead of re-derived per call
 * site.
 *
 * A read failure is reported as "no proxy" rather than thrown: a device push
 * must not fail because the settings row could not be read, and the operator
 * sees the outage on the admin page's own test button.
 */
export const applyGitProxyEnv = async (
  db: LobeChatDatabase,
  env: Record<string, string> | undefined,
): Promise<Record<string, string> | undefined> => {
  const proxy = await resolveGitProxy(db).catch(() => null);
  if (!proxy) return env;

  return withGitProxyEnv(env, proxy);
};

/** The pairs alone, for a caller that owns its own base environment. */
export const resolveGitProxyEnv = async (
  db: LobeChatDatabase,
): Promise<Record<string, string> | undefined> => {
  const proxy = await resolveGitProxy(db).catch(() => null);
  if (!proxy) return undefined;

  return withGitProxyEnv(undefined, proxy);
};

export type { ResolvedGitProxy };
