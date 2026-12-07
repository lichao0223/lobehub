import { TfsIdentifier } from '@lobechat/builtin-tool-tfs';
import { BaseExecutor } from '@lobechat/types';

/**
 * ponytail: inert placeholder. TFS credentials are decrypted in the server
 * process only (`serverOnlyToolIds`), so this executor is NEVER invoked: the
 * empty `apiEnum` keeps `hasApi()` false and the client dispatcher never routes
 * here. It is registered so the builtin registry carries the identifier — the
 * same shape `droidExecutor` / `traeExecutor` use for tools the browser cannot
 * run. Add a real `onAfterCall` only when a client surface needs to react to a
 * TFS result.
 */
const EMPTY_API_ENUM = {} as Record<string, string>;

class TfsExecutor extends BaseExecutor<typeof EMPTY_API_ENUM> {
  readonly identifier = TfsIdentifier;
  protected readonly apiEnum = EMPTY_API_ENUM;
}

export const tfsExecutor = new TfsExecutor();
