/**
 * Upstream brand literals baked into the locale files, each paired with the
 * constant a white-label deployment overrides.
 *
 * Shared by the runtime post-processor and by build scripts that rewrite static
 * copy outside i18next (the desktop shell's generated update strings), so this
 * file must stay import-free: Node loads it directly by path.
 *
 * ORDER MATTERS — entries are matched longest-first, so `LobeHub Cloud` has to
 * come before `LobeHub`, or a deployment that renamed the hosted service could
 * never see its own LOBE_CHAT_CLOUD in translated copy. A deployment that
 * renames only BRANDING_NAME drops the (now identity) Cloud pair and falls
 * through to the shorter rule, yielding `<brand> Cloud` — degraded, but still
 * not a leak.
 *
 * `LobeChat` is the pre-rename product name. It still appears in locales that
 * have not been retranslated since the rename, so a deployment that rewrote
 * only `LobeHub` would keep leaking it.
 *
 * The third column is the upstream default of the constant. A literal is only
 * rewritten once the deployment moved that constant off its default, which
 * keeps default branding a strict no-op — including `LobeChat`, which upstream
 * leaves as translated.
 */
export interface BrandStringSources {
  brandingName: string;
  cloudName: string;
  inboxTitle: string;
}

interface BrandLiteral {
  from: string;
  to: string;
  upstream: string;
}

const brandLiterals = (sources: BrandStringSources): BrandLiteral[] => [
  { from: 'LobeHub Cloud', to: sources.cloudName, upstream: 'LobeHub Cloud' },
  { from: 'LobeHub', to: sources.brandingName, upstream: 'LobeHub' },
  { from: 'LobeChat', to: sources.brandingName, upstream: 'LobeHub' },
  { from: 'Lobe AI', to: sources.inboxTitle, upstream: 'Lobe AI' },
];

/**
 * Every literal above starts with this, which is what makes the pre-filter in
 * the rewriter sound. Kept beside the table so the two cannot drift.
 */
const COMMON_PREFIX = 'Lobe';

/**
 * Build the rewriter for one branding. A deployment that renamed nothing gets
 * `enabled: false` and an identity `apply`, so default branding stays a no-op.
 */
export const createBrandStringRewriter = (sources: BrandStringSources) => {
  const replacements = brandLiterals(sources).filter(({ to, upstream }) => to !== upstream);
  const lookup = new Map(replacements.map(({ from, to }) => [from, to]));

  /**
   * One alternation covering every active literal, rather than a replaceAll
   * pass per entry: this runs on every single t() call, so the work has to stay
   * proportional to the string rather than to the size of the table.
   *
   * The `from` values are letters and spaces only, so they need no regex
   * escaping. `(?<!@)` leaves social handles such as `@LobeHub` alone (see the
   * Slack copy in messenger.json): a handle names an account that exists under
   * the upstream brand and has no counterpart in a white-label deployment, so
   * rewriting it would hand the user an address that does not resolve.
   */
  const pattern = replacements.length
    ? new RegExp(`(?<!@)(${replacements.map(({ from }) => from).join('|')})`, 'g')
    : undefined;

  return {
    enabled: replacements.length > 0,
    apply: (value: string): string => {
      // Fast path: the overwhelming majority of translated strings never mention
      // the brand, and one substring scan is much cheaper than running the regex.
      if (!pattern || !value.includes(COMMON_PREFIX)) return value;

      return value.replaceAll(pattern, (match) => lookup.get(match) ?? match);
    },
  };
};
