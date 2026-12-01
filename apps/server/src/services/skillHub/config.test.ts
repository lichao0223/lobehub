// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { resolveSkillHubConfig } from './config';

describe('resolveSkillHubConfig', () => {
  it('disables the feature when neither env variable is set', () => {
    expect(resolveSkillHubConfig({})).toEqual({
      apiBaseUrl: undefined,
      enabled: false,
      siteUrl: undefined,
    });
  });

  it('treats blank values as unset', () => {
    expect(resolveSkillHubConfig({ apiBaseUrl: '  ', siteUrl: '' }).enabled).toBe(false);
  });

  it('keeps the site URL and falls back to its origin for the API base', () => {
    expect(resolveSkillHubConfig({ siteUrl: 'http://192.168.63.50:3003/skills' })).toEqual({
      apiBaseUrl: 'http://192.168.63.50:3003',
      enabled: true,
      siteUrl: 'http://192.168.63.50:3003/skills',
    });
  });

  it('prefers the explicit API base because the registry serves it on another port', () => {
    expect(
      resolveSkillHubConfig({
        apiBaseUrl: 'http://192.168.63.50:3001/',
        siteUrl: 'http://192.168.63.50:3003/skills/',
      }),
    ).toEqual({
      apiBaseUrl: 'http://192.168.63.50:3001',
      enabled: true,
      siteUrl: 'http://192.168.63.50:3003/skills',
    });
  });

  it('still enables the feature when only the API base is configured', () => {
    expect(resolveSkillHubConfig({ apiBaseUrl: 'http://192.168.63.50:3001' })).toEqual({
      apiBaseUrl: 'http://192.168.63.50:3001',
      enabled: true,
      siteUrl: undefined,
    });
  });
});
