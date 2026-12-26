import { TRPCClientError } from '@trpc/client';
import { t } from 'i18next';

/**
 * The refusals a user can act on, in their language. `CONFLICT` covers both a
 * running topic and a destination owned by another environment; only the
 * first is resolved by waiting, so each keeps its own advice.
 */
const CONFLICT_MESSAGES = [
  ['running topics', 'settings.editDirectoryBusy'],
  ['another environment', 'settings.editDirectoryOtherEnvironment'],
] as const;

export const describeDirectoryError = (error: unknown) => {
  if (error instanceof TRPCClientError && error.data?.code === 'CONFLICT') {
    const key = CONFLICT_MESSAGES.find(([match]) => error.message.includes(match))?.[1];
    if (key) return t(key, { ns: 'project' });
  }
  return error instanceof Error ? error.message : undefined;
};
