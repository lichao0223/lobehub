/**
 * SkillHub (company-internal ClawHub registry) contracts.
 *
 * These DTOs are the frozen shape shared with the Skill store UI (T-155b).
 * The server maps the registry's own response shape into them in
 * `apps/server/src/services/skillHub/client.ts`; nothing here mirrors a raw
 * registry payload, so an upstream field rename only touches that mapper.
 */

export interface SkillHubOwner {
  /** Display name, falling back to the handle when the registry has none. */
  displayName: string;
  handle: string;
}

export interface SkillHubStats {
  downloads: number;
  /** Registry `installsAllTime`; falls back to `installsCurrent` when absent. */
  installs: number;
  stars: number;
}

export interface SkillHubListItem {
  displayName: string;
  labels: string[];
  latestVersion?: string;
  owner?: SkillHubOwner;
  slug: string;
  stats: SkillHubStats;
  summary?: string;
  /** Unix epoch milliseconds, as the registry reports it. */
  updatedAt: number;
}

export interface SkillHubLabel {
  count: number;
  label: string;
}

export interface SkillHubVersionSummary {
  createdAt: number;
  fileCount: number;
  fileSize: number;
  version: string;
}

export interface SkillHubFileSummary {
  path: string;
  size: number;
}

export interface SkillHubSkillDetail {
  displayName: string;
  files: SkillHubFileSummary[];
  labels: string[];
  owner?: SkillHubOwner;
  /** Version actually resolved: the requested one, or the latest published. */
  selectedVersion: string;
  /** Raw SKILL.md text of the selected version. */
  skillMd: string;
  slug: string;
  stats: SkillHubStats;
  summary?: string;
  versions: SkillHubVersionSummary[];
}

export interface SkillHubStatus {
  /** False when neither SKILLHUB_* env variable is set: the whole feature is off. */
  enabled: boolean;
  /** Public registry site used for links; the API base is never exposed. */
  siteUrl?: string;
}

export interface SkillHubListResult {
  items: SkillHubListItem[];
  nextCursor?: null | string;
  totalCount: number;
}

export interface SkillHubSearchResult {
  items: SkillHubListItem[];
}

export interface SkillHubInstallResult {
  /** Installed row identifier, always `skillhub.<slug>`. */
  identifier: string;
  name: string;
  status: 'created' | 'updated';
}
