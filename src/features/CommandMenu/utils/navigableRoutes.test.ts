import { describe, expect, it } from 'vitest';

import { getNavigableRoutes } from '@/config/routes';

import { getVisibleNavigateRoutes } from './navigableRoutes';

const base = { dashboardEnabled: false, marketplaceEnabled: true };
const ids = (routes: ReturnType<typeof getVisibleNavigateRoutes>) =>
  routes.map((route) => route.id);

describe('getVisibleNavigateRoutes', () => {
  it('keeps the Marketplace destination while the marketplace gate is open', () => {
    expect(ids(getVisibleNavigateRoutes(getNavigableRoutes(), base))).toContain('community');
  });

  it('drops the Marketplace destination once the marketplace gate is closed', () => {
    const visible = ids(
      getVisibleNavigateRoutes(getNavigableRoutes(), { ...base, marketplaceEnabled: false }),
    );

    expect(visible).not.toContain('community');
    expect(visible).toEqual(['image', 'resource', 'page', 'memory']);
  });
});
