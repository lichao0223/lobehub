// @vitest-environment node
import { BRANDING_NAME } from '@lobechat/business-const/branding';
import { afterEach, describe, expect, it, vi } from 'vitest';

import manifest from './manifest';

// Regression guard for the white-label display name (CUST-016): the fast
// development branch of the manifest hardcoded `LobeHub`. An upstream merge
// that restores the literal fails here instead of on a deployed instance.
describe('manifest (development branch)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('reads every display name from BRANDING_NAME', async () => {
    vi.stubEnv('NODE_ENV', 'development');

    const result = await manifest();

    expect(result.name).toBe(BRANDING_NAME);
    expect(result.short_name).toBe(BRANDING_NAME);
    expect(result.description).toBe(`${BRANDING_NAME} Development`);
    expect(JSON.stringify(result)).not.toContain('LobeHub');
  });
});
