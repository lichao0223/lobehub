import debug from 'debug';

import { signHeteroOperationJWT } from '@/libs/trpc/utils/internalJwt';
import { heteroOperationCapabilities } from '@/server/services/aiAgent/pipeline/heteroOperationCapabilities';

const log = debug('lobe-server:lh-command');

/**
 * Mint the run token a device's `lh` acts with.
 *
 * A device shell needs one because the CLI refuses the machine's stored login
 * as soon as it sees `LOBEHUB_OPERATION_ID` ("this run passed no LobeHub
 * sign-in") — the guard that keeps one member's login from acting for another's
 * run. What a device gets instead is the run's own `hetero-operation` token: it
 * names no human, is re-checked against the run row on every request (still
 * running, still this user's, still inside this workspace), and stops working
 * when the run ends. That makes it safe to hand to the caller's own machine AND
 * to a workspace device shared by a colleague, so both behave the same way.
 *
 * `deviceId` is carried in the claims as context, not enforced: `caller:act`
 * authorization checks the run, not the machine it was issued for.
 *
 * Lives away from `preprocessLhCommand` so the runtimes that already mock that
 * module (for the sandbox shim) do not have to mock this too.
 *
 * A signing failure must not fail the tool call: the command still runs, and
 * the CLI reports the missing sign-in it always used to.
 */
export const mintDeviceRunJwt = async ({
  deviceId,
  operationId,
  taskId,
  userId,
  workspaceId,
}: {
  deviceId: string;
  operationId: string;
  taskId?: string;
  userId: string;
  workspaceId?: string;
}): Promise<string | undefined> => {
  try {
    return await signHeteroOperationJWT({
      // A device run answers a person's message, so it gets what a user turn
      // gets: `goal:manage` for `lh goal plan|report`, plus `acceptance:evidence`
      // when it is a Task run filing into its own verification round.
      capabilities: heteroOperationCapabilities(undefined, { taskId, userTurn: true }),
      deviceId,
      operationId,
      userId,
      workspaceId,
    });
  } catch (error) {
    log('failed to mint the device run token for operation %s: %O', operationId, error);
    return undefined;
  }
};
