/**
 * Human-readable platform text, kept apart from the TSX icon mapping so pure
 * list helpers can use it without pulling React components in.
 *
 * `undefined` when neither part is known; an absent architecture never leaves a
 * dangling separator behind ("macOS", not "macOS · ").
 */
const PLATFORM_NAMES: Record<string, string> = {
  android: 'Android',
  darwin: 'macOS',
  ios: 'iOS',
  linux: 'Linux',
  win32: 'Windows',
};

export const platformLabel = (
  platform: string | null | undefined,
  architecture: string | null | undefined,
) => {
  const os = platform ? (PLATFORM_NAMES[platform] ?? platform) : undefined;
  return [os, architecture].filter(Boolean).join(' · ') || undefined;
};
