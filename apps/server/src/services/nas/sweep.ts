import { and, asc, inArray, lte } from 'drizzle-orm';

import { getServerDB } from '@/database/core/db-adaptor';
import { nasSyncBindings } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';
import { redisService } from '@/server/services/redis';
import { afterUnscoped } from '@/server/utils/scheduleAfterResponse';

import { syncBinding } from './sync';

export interface NasSweepSummary {
  failed: number;
  processed: number;
  synced: number;
}

export interface NasSweepOptions {
  limit?: number;
  now?: Date;
}

export const sweepNasBindings = async (
  db: LobeChatDatabase,
  { limit = 5, now = new Date() }: NasSweepOptions = {},
): Promise<NasSweepSummary> => {
  const rows = await db
    .select()
    .from(nasSyncBindings)
    .where(
      and(
        inArray(nasSyncBindings.status, ['pending', 'idle', 'error']),
        lte(nasSyncBindings.nextSyncAt, now),
      ),
    )
    .orderBy(asc(nasSyncBindings.nextSyncAt))
    .limit(limit);

  const summary: NasSweepSummary = { failed: 0, processed: 0, synced: 0 };
  for (const row of rows) {
    summary.processed++;
    try {
      const result = await syncBinding(db, row.id);
      if (result?.status === 'idle') summary.synced++;
      else if (result?.status === 'error') summary.failed++;
    } catch (error) {
      summary.failed++;
      console.error('[nas:sweep] Binding sync failed', row.id, error);
    }
  }

  return summary;
};

/** Run one bounded NAS sweep after the current response, once per Redis slot. */
export const scheduleNasSweep = (): void => {
  afterUnscoped(async () => {
    try {
      if (await redisService.nasSweep.claimSweep()) await sweepNasBindings(await getServerDB());
    } catch (error) {
      console.error('[nas:sweep] Opportunistic sweep failed', error);
    }
  });
};
