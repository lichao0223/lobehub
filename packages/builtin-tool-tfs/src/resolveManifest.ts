import type { BuiltinManifestResolver } from '@lobechat/types';

import { TfsManifest } from './manifest';

/**
 * TFS is visible only when the deployment has a collection URL AND the user has
 * bound an account: both are runtime state, not a global feature flag, so the
 * gate lives here instead of `featureGates.ts`. The task-discovery pipeline
 * reads the two facts once per run and passes them as `context.tfs`; either one
 * missing returns `undefined`, so the tool never reaches the pool for an
 * unbound user (it could only answer TFS_NOT_CONNECTED) or an unconfigured
 * deployment. Binding is per user, never per workspace.
 */
export interface TfsAvailability {
  /** `tfsCollection()` resolved a collection URL. */
  configured: boolean;
  /** The user has a TFS identity bound with the current collection. */
  hasBinding: boolean;
}

export const resolveTfsManifest = (availability: TfsAvailability) =>
  availability.configured && availability.hasBinding ? TfsManifest : undefined;

/** Adapter for the builtin registry, which hands the resolver the run's context. */
export const resolveTfsManifestFromContext: BuiltinManifestResolver = (context) =>
  resolveTfsManifest({
    configured: context.tfs?.configured === true,
    hasBinding: context.tfs?.hasBinding === true,
  }) ?? null;
