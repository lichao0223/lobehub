import { describe, expect, it } from 'vitest';

import { TfsManifest } from './manifest';
import { resolveTfsManifest, resolveTfsManifestFromContext } from './resolveManifest';

describe('resolveTfsManifest', () => {
  it('hides the tool when the deployment has no collection URL', () => {
    expect(resolveTfsManifest({ configured: false, hasBinding: false })).toBeUndefined();
    // A stale identity row must not resurrect the tool on an unconfigured server.
    expect(resolveTfsManifest({ configured: false, hasBinding: true })).toBeUndefined();
  });

  it('hides the tool when the user has not bound an account', () => {
    expect(resolveTfsManifest({ configured: true, hasBinding: false })).toBeUndefined();
  });

  it('exposes the manifest only when configured and bound', () => {
    expect(resolveTfsManifest({ configured: true, hasBinding: true })).toBe(TfsManifest);
  });
});

describe('resolveTfsManifestFromContext', () => {
  it('resolves the run facts from `context.tfs`', () => {
    expect(resolveTfsManifestFromContext({})).toBeNull();
    expect(
      resolveTfsManifestFromContext({ tfs: { configured: true, hasBinding: false } }),
    ).toBeNull();
    expect(resolveTfsManifestFromContext({ tfs: { configured: true, hasBinding: true } })).toBe(
      TfsManifest,
    );
  });
});
