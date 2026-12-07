import { TfsIdentifier } from '@lobechat/builtin-tool-tfs';
import { TfsExecutionRuntime } from '@lobechat/builtin-tool-tfs/executionRuntime';

import { createTfsToolService } from '@/server/services/tfs/toolService';

import { type ServerRuntimeRegistration } from './types';

/**
 * TFS credentials are decrypted inside this process only, so the tool runs
 * here and nowhere else. The service is scoped to `userId` alone: a workspace
 * membership never grants another person's TFS binding.
 */
export const tfsRuntime: ServerRuntimeRegistration = {
  factory: async (context) => {
    if (!context.userId || !context.serverDB)
      throw new Error('userId and serverDB are required for TFS tool execution');

    return new TfsExecutionRuntime(
      createTfsToolService(context.serverDB, { userId: context.userId }),
    );
  },
  identifier: TfsIdentifier,
};
