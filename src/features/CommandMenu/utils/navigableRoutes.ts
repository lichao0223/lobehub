import type { NavigationRoute } from '@/config/routes';

/**
 * The route id the Marketplace page kept after the URL rename — see
 * `src/features/Marketplace/paths.ts` (the persisted sidebar setting relies on
 * the same id).
 */
export const MARKETPLACE_NAVIGATE_ROUTE_ID = 'community';

interface NavigateRoutesVisibility {
  dashboardEnabled: boolean;
  /** Whether the `marketplace` gate is open for this user (CUST-030). */
  marketplaceEnabled: boolean;
}

/**
 * Which navigation destinations the command palette offers.
 *
 * The home dashboard is personal-only and behind its own flag; a closed
 * `marketplace` gate hides the Marketplace destination entirely instead of
 * leaving a dead entry in the "Navigate" group.
 */
export const getVisibleNavigateRoutes = (
  routes: NavigationRoute[],
  { dashboardEnabled, marketplaceEnabled }: NavigateRoutesVisibility,
): NavigationRoute[] =>
  routes.filter((route) => {
    if (route.id === 'dashboard' && !dashboardEnabled) return false;
    if (route.id === MARKETPLACE_NAVIGATE_ROUTE_ID && !marketplaceEnabled) return false;
    return true;
  });
