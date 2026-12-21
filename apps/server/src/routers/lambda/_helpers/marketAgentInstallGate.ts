import type { LobeChatDatabase } from '@lobechat/database';
import { TRPCError } from '@trpc/server';

import { isFeatureGateEnabledForUser } from '@/business/server/adminConsole/featureGates';

/**
 * Refuse "add an agent from the Market" while the entry point is switched off
 * for the caller (CUST-030).
 *
 * The gate is a visibility switch: the client does not render the entry point at
 * all, so a normal user never sees a control that would refuse them. This guard
 * is the other half of the same rule — without it the hidden entry point could
 * still be reached by a direct API call, and the switch would be cosmetic.
 *
 * Two gates constrain this one action, matching the client's own rule
 * (`visible = createAgent && marketplace`): the Market agent picker is both a
 * "create an agent" surface and a Market surface, so closing either one hides
 * it. `isFeatureGateEnabledForUser` already folds in the administrator bypass
 * and the exception list, so an administrator and an excepted account keep the
 * action.
 *
 * Fail-open is inherited from the resolver: an unreadable config answers "every
 * gate open", so a broken settings read never blocks an install.
 */
export const assertMarketAgentInstallEnabled = async (
  db: LobeChatDatabase,
  userId: string,
): Promise<void> => {
  const [createAgentEnabled, marketplaceEnabled] = await Promise.all([
    isFeatureGateEnabledForUser(db, 'createAgent', userId),
    isFeatureGateEnabledForUser(db, 'marketplace', userId),
  ]);

  if (!createAgentEnabled || !marketplaceEnabled) {
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Adding agents from the Market is not enabled for this account',
    });
  }
};
