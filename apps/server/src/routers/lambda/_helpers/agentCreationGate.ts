import type { LobeChatDatabase } from '@lobechat/database';
import { TRPCError } from '@trpc/server';

import { isFeatureGateEnabledForUser } from '@/business/server/adminConsole/featureGates';

/**
 * Refuse creating an agent while the `createAgent` entry point is switched off
 * for the caller (CUST-030).
 *
 * The gate's promise is "a regular user can no longer create an agent", so it
 * has to be enforced where an agent is actually created, not only where the
 * button lives. Without this guard the switch is cosmetic: the client hides the
 * "+", but the same account can still call `agent.createAgent` directly, or ask
 * an agent in a conversation to create one through the Agent Builder tool.
 *
 * Every user-initiated create path runs this:
 * - `agent.createAgent` — the web/mobile "new agent" action;
 * - `agent.createAgentOnly` — the Agent Builder tool's "create an agent in this group";
 * - `agent.addPlatformAgent` — adding one of the deployment's platform agents.
 *
 * It is deliberately NOT applied to internal copies the user did not ask for as
 * a new agent (a Market fork has its own two-gate check, and duplicating an
 * agent the user already owns is a different action).
 *
 * `isFeatureGateEnabledForUser` already folds in the administrator bypass and
 * the exception list, so administrators and excepted accounts keep the action.
 * Fail-open is inherited from the resolver: an unreadable config answers "every
 * gate open", so a broken settings read never blocks a create.
 */
export const assertAgentCreationEnabled = async (
  db: LobeChatDatabase,
  userId: string,
): Promise<void> => {
  if (await isFeatureGateEnabledForUser(db, 'createAgent', userId)) return;

  throw new TRPCError({
    code: 'FORBIDDEN',
    message: 'Creating agents is not enabled for this account',
  });
};
