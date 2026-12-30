import { resolveAdminState } from '@/business/server/adminConsole/permissions';
import { authedProcedure, router } from '@/libs/trpc/lambda';
import { serverDatabase } from '@/libs/trpc/lambda/middleware';

import { adminDeviceDetailProcedures } from './deviceDetail';
import { adminDeviceProcedures } from './devices';
import { adminDeviceShareProcedures } from './deviceShare';
import { adminFeatureGateProcedures } from './featureGates';
import { adminImGatewayRouter } from './imGateway';
import { adminLabsProcedures } from './labs';
import { adminModelServiceProcedures } from './modelService';
import { adminNasSourceProcedures } from './nasSources';
import { adminNetworkProxyProcedures } from './networkProxy';
import { adminTaskTemplateProcedures } from './taskTemplates';
import { adminUserProcedures } from './users';
import { adminWorkspaceProcedures } from './workspaces';

/**
 * Admin console (CUST-008).
 *
 * `whoami` is the only endpoint reachable by a normal user: the `/admin` guard
 * needs to tell "not an admin" apart from "session expired", and bootstrap
 * happens here on the first visit.
 */
export const adminConsoleRouter = router({
  ...adminUserProcedures,
  ...adminModelServiceProcedures,
  ...adminNetworkProxyProcedures,
  ...adminNasSourceProcedures,
  ...adminLabsProcedures,
  ...adminFeatureGateProcedures,
  ...adminTaskTemplateProcedures,
  imGateway: adminImGatewayRouter,
  ...adminDeviceProcedures,
  // Detail reads run as the device OWNER, so they live beside the inventory
  // procedures but keep their own file (see `deviceDetail.ts`).
  ...adminDeviceDetailProcedures,
  ...adminDeviceShareProcedures,
  ...adminWorkspaceProcedures,

  whoami: authedProcedure
    .use(serverDatabase)
    .query(({ ctx }) => resolveAdminState(ctx.serverDB, ctx.userId)),
});
