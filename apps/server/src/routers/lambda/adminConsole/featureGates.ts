import type { AdminConsoleFeatureGatesConfigUpdate } from '@lobechat/types';
import { ADMIN_FEATURE_GATE_IDS } from '@lobechat/types';
import { z } from 'zod';

import {
  readAdminFeatureGatesConfig,
  updateAdminFeatureGatesConfig,
} from '@/business/server/adminConsole/featureGates';
import { adminProcedure } from '@/business/server/adminConsole/permissions';

/**
 * Feature gate endpoints (CUST-030).
 *
 * The gate registry is not duplicated here: `gates` is a partial record keyed by
 * `ADMIN_FEATURE_GATE_IDS`, so a gate added to that list is accepted by the
 * wire schema immediately and an unknown id is a field error rather than a
 * silently dropped write. The business layer still re-validates the id list
 * itself — the schema proves the SHAPE, `assertFeatureGatesConfig` proves the
 * VALUES (user ids, list length).
 */

const gateSchema = z.object({
  enabled: z.boolean(),
  excludeUserIds: z.array(z.string().min(1).max(128)).max(500),
});

const featureGatesInputSchema = z.object({
  expectedUpdatedAt: z.string().datetime({ offset: true }).optional(),
  gates: z.partialRecord(z.enum(ADMIN_FEATURE_GATE_IDS), gateSchema),
});

export const adminFeatureGateProcedures = {
  /** Uncached read so the page always paints the stored row. */
  getFeatureGatesConfig: adminProcedure.query(({ ctx }) =>
    readAdminFeatureGatesConfig(ctx.serverDB),
  ),

  /**
   * Replace the whole gate map.
   *
   * A stale `expectedUpdatedAt` is a `CONFIG_CONFLICT` from
   * `updateSettingsConfig` — the same code path every other console slice uses,
   * so the page needs no second conflict handler.
   */
  updateFeatureGatesConfig: adminProcedure
    .input(featureGatesInputSchema)
    .mutation(({ ctx, input }) =>
      updateAdminFeatureGatesConfig(
        ctx.serverDB,
        input as AdminConsoleFeatureGatesConfigUpdate,
        ctx.adminUserId,
      ),
    ),
};
