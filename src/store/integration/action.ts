import type { StoreSetter } from '@/store/types';
import { setNamespace } from '@/utils/storeDebug';

import { initialIntegrationState, type IntegrationState } from './initialState';
import { IntegrationPrivateAction } from './privateAction';
import { INTEGRATION_PARAMS } from './projection';
import { useIntegrationStore } from './store';

const n = setNamespace('integration');

/** The overview card and the detail page mount the same reads. */
const DEDUPING_INTERVAL = 10_000;

type Setter = StoreSetter<IntegrationState>;

export class IntegrationActionImpl {
  readonly #private: IntegrationPrivateAction;
  readonly #set: Setter;

  constructor(set: Setter, _get: () => IntegrationState, privateAction: IntegrationPrivateAction) {
    this.#set = set;
    this.#private = privateAction;
  }

  reset = (): void => {
    this.#set(initialIntegrationState, false, n('reset'));
  };

  useFetchGithubInstallations = (enabled: boolean) =>
    this.#private.scmInstallations.useSync(INTEGRATION_PARAMS, {
      dedupingInterval: DEDUPING_INTERVAL,
      enabled,
    });

  /**
   * The Personal access token connection. Read alongside the App data — the
   * page decides which of the two it is looking at — never instead of it, so a
   * deployment that adds an App later picks it up without a code change.
   */
  useFetchGithubPat = () =>
    this.#private.githubPat.useSync(INTEGRATION_PARAMS, { dedupingInterval: DEDUPING_INTERVAL });

  /** Config, identity and installations of the GitHub integration; flags of all three. */
  useFetchGithub = () => {
    const options = { dedupingInterval: DEDUPING_INTERVAL };
    const config = this.#private.scmConfig.useSync(INTEGRATION_PARAMS, options);
    const identity = this.#private.scmIdentity.useSync(INTEGRATION_PARAMS, options);
    const installations = this.#private.scmInstallations.useSync(INTEGRATION_PARAMS, options);
    return {
      error: config.error ?? installations.error ?? identity.error,
      isValidating: config.isValidating || identity.isValidating || installations.isValidating,
    };
  };

  refreshGithub = () =>
    Promise.all([
      this.#private.scmConfig.fetch(INTEGRATION_PARAMS, { fresh: true }),
      this.#private.scmIdentity.fetch(INTEGRATION_PARAMS, { fresh: true }),
      this.#private.scmInstallations.fetch(INTEGRATION_PARAMS, { fresh: true }),
      this.#private.githubPat.fetch(INTEGRATION_PARAMS, { fresh: true }),
    ]);

  /** Drop the cached PAT status so the next read comes from the server. */
  refreshGithubPat = () => this.#private.githubPat.fetch(INTEGRATION_PARAMS, { fresh: true });
}

export const integrationActions = new IntegrationActionImpl(
  useIntegrationStore.setState,
  useIntegrationStore.getState,
  new IntegrationPrivateAction(useIntegrationStore.setState, useIntegrationStore.getState),
);
