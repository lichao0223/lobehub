interface MarketplaceFallbackState {
  hasLocalTopicResults: boolean;
  hasResults: boolean;
  isLoading: boolean;
  /**
   * Whether the `marketplace` gate is open for this user (CUST-030). Closed, the
   * entries would lead into a market a normal user cannot use, so they must not
   * render at all — the fallback is not a disabled state.
   */
  marketplaceEnabled: boolean;
  typeFilter: string | undefined;
}

/**
 * The aggregate search is DB-only, so marketplace hits never appear in its
 * results; the typed-search entries (MCP / plugin / community agent) are the
 * fallback route into marketplace discovery — provided the marketplace gate is
 * open at all. Only surface them once the aggregate search has settled with no
 * results — they must not crowd out real matches or the loading skeleton.
 */
export const shouldShowMarketplaceFallback = ({
  hasLocalTopicResults,
  hasResults,
  isLoading,
  marketplaceEnabled,
  typeFilter,
}: MarketplaceFallbackState): boolean =>
  marketplaceEnabled && !typeFilter && !hasResults && !hasLocalTopicResults && !isLoading;
