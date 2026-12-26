import { appEnv } from '@/envs/app';

/**
 * Where the company SkillHub registry lives.
 *
 * Both URLs are server-side only: the internal API address must never reach a
 * browser, so the client calls this server and this server calls the registry.
 */
export interface SkillHubConfig {
  /** Registry API base, e.g. `http://192.168.63.50:3001`. */
  apiBaseUrl?: string;
  enabled: boolean;
  /** Public site, e.g. `http://192.168.63.50:3003/skills`, used for links only. */
  siteUrl?: string;
}

const normalizeUrl = (value?: string) => {
  const trimmed = value?.trim().replace(/\/+$/, '');
  return trimmed || undefined;
};

const originOf = (url: string) => {
  try {
    return normalizeUrl(new URL(url).origin);
  } catch {
    return undefined;
  }
};

/**
 * Pure resolution of the two env variables, kept separate from `appEnv` so the
 * "nothing configured" branch is testable without reloading modules.
 *
 * The registry serves its API on a different port than the site, so an explicit
 * `SKILLHUB_API_BASE_URL` wins; otherwise the site's origin is assumed.
 */
export const resolveSkillHubConfig = (input: {
  apiBaseUrl?: string;
  siteUrl?: string;
}): SkillHubConfig => {
  const siteUrl = normalizeUrl(input.siteUrl);
  const apiBaseUrl = normalizeUrl(input.apiBaseUrl) ?? (siteUrl ? originOf(siteUrl) : undefined);

  return { apiBaseUrl, enabled: Boolean(apiBaseUrl), siteUrl };
};

export const getSkillHubConfig = (): SkillHubConfig =>
  resolveSkillHubConfig({
    apiBaseUrl: appEnv.SKILLHUB_API_BASE_URL,
    siteUrl: appEnv.SKILLHUB_BASE_URL,
  });
