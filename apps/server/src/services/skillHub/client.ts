import {
  type SkillHubLabel,
  type SkillHubListItem,
  type SkillHubListResult,
  type SkillHubOwner,
  type SkillHubSearchResult,
  type SkillHubSkillDetail,
  type SkillHubStats,
  type SkillHubVersionSummary,
} from '@lobechat/types';
import debug from 'debug';

import { type SkillHubConfig } from './config';
import { SkillHubError } from './errors';

const log = debug('lobe-chat:service:skillhub');

/** Registry calls are user-facing (a click waiting on a list); 10s is the ceiling. */
export const SKILLHUB_REQUEST_TIMEOUT_MS = 10_000;

/** The registry caps pages itself; ask for everything it will return per version list. */
const VERSIONS_PAGE_LIMIT = 100;

/**
 * Raw registry payloads. Every field is `unknown` on purpose: the registry is a
 * separate service that deploys on its own schedule, so mapping tolerates a
 * missing or renamed field instead of failing the whole page.
 */
interface RawOwner {
  displayName?: unknown;
  handle?: unknown;
}

interface RawStats {
  downloads?: unknown;
  installsAllTime?: unknown;
  installsCurrent?: unknown;
  stars?: unknown;
}

interface RawSkill {
  displayName?: unknown;
  labels?: unknown;
  latestVersion?: { fileCount?: unknown; fileSize?: unknown; version?: unknown };
  owner?: RawOwner;
  slug?: unknown;
  stats?: RawStats;
  summary?: unknown;
  tags?: Record<string, unknown>;
  updatedAt?: unknown;
  /** Search results carry the latest version flat instead of under `latestVersion`. */
  version?: unknown;
}

interface RawFile {
  path?: unknown;
  sha256?: unknown;
  size?: unknown;
}

type JsonObject = Record<string, unknown>;

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const asNumber = (value: unknown): number => (typeof value === 'number' ? value : 0);

const asNumberOrUndefined = (value: unknown): number | undefined =>
  typeof value === 'number' ? value : undefined;

const asString = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value : undefined;

const asStringArray = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];

const toOwner = (raw?: RawOwner): SkillHubOwner | undefined => {
  const handle = asString(raw?.handle);
  if (!handle) return;
  return { displayName: asString(raw?.displayName) ?? handle, handle };
};

/**
 * `installs` in our contract is the lifetime count; the registry exposes both a
 * current and an all-time number and older payloads may carry only one.
 */
const toStats = (raw?: RawStats): SkillHubStats => ({
  downloads: asNumber(raw?.downloads),
  installs: asNumberOrUndefined(raw?.installsAllTime) ?? asNumber(raw?.installsCurrent) ?? 0,
  stars: asNumber(raw?.stars),
});

const toListItem = (raw: RawSkill): SkillHubListItem | undefined => {
  const slug = asString(raw.slug);
  if (!slug) return;

  const latestVersion =
    asString(raw.latestVersion?.version) ?? asString(raw.version) ?? asString(raw.tags?.latest);

  return {
    displayName: asString(raw.displayName) ?? slug,
    labels: asStringArray(raw.labels),
    ...(latestVersion && { latestVersion }),
    owner: toOwner(raw.owner),
    slug,
    stats: toStats(raw.stats),
    ...(asString(raw.summary) && { summary: asString(raw.summary) }),
    updatedAt: asNumber(raw.updatedAt),
  };
};

const toVersionSummary = (raw: unknown): SkillHubVersionSummary | undefined => {
  if (!isObject(raw)) return;
  const version = asString(raw.version);
  if (!version) return;
  return {
    createdAt: asNumber(raw.createdAt),
    fileCount: asNumber(raw.fileCount),
    fileSize: asNumber(raw.fileSize),
    version,
  };
};

const invalidResponse = (what: string) =>
  new SkillHubError(`SkillHub returned an unexpected ${what} payload`, 'INVALID_RESPONSE');

const readArray = (body: JsonObject, key: string, what: string): unknown[] => {
  const value = body[key];
  if (!Array.isArray(value)) throw invalidResponse(what);
  return value;
};

const encode = (segment: string) => encodeURIComponent(segment);

/**
 * Server-side client for the company ClawHub registry.
 *
 * The base URL comes only from env: browsers never receive it, and every
 * failure mode is mapped onto `SkillHubError` so routers can answer with a
 * readable tRPC error instead of a 500.
 */
export class SkillHubClient {
  private readonly apiBaseUrl?: string;

  constructor(
    private readonly config: SkillHubConfig,
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
  ) {
    this.apiBaseUrl = config.apiBaseUrl;
  }

  private url(path: string, params: Record<string, number | string | undefined> = {}) {
    if (!this.apiBaseUrl) {
      throw new SkillHubError(
        'SkillHub is not configured on this server (set SKILLHUB_BASE_URL / SKILLHUB_API_BASE_URL)',
        'NOT_CONFIGURED',
      );
    }

    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === '') continue;
      search.set(key, String(value));
    }

    const query = search.toString();
    return `${this.apiBaseUrl}${path}${query ? `?${query}` : ''}`;
  }

  private async request(url: string, accept: string): Promise<Response> {
    log('request: %s', url);

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        headers: { accept },
        signal: AbortSignal.timeout(SKILLHUB_REQUEST_TIMEOUT_MS),
      });
    } catch (error) {
      const name = (error as { name?: string }).name;
      if (name === 'TimeoutError' || name === 'AbortError') {
        throw new SkillHubError(
          `SkillHub did not answer within ${SKILLHUB_REQUEST_TIMEOUT_MS / 1000}s`,
          'UPSTREAM_ERROR',
        );
      }
      throw new SkillHubError(
        `Failed to reach SkillHub: ${(error as Error).message}`,
        'UPSTREAM_ERROR',
      );
    }

    if (response.ok) return response;

    // A missing skill / version is a normal 404, not a broken registry.
    if (response.status === 404) {
      throw new SkillHubError('SkillHub resource not found', 'NOT_FOUND', 404);
    }

    throw new SkillHubError(
      `SkillHub responded with ${response.status}`,
      'UPSTREAM_ERROR',
      response.status,
    );
  }

  private async requestJson(
    path: string,
    params: Record<string, number | string | undefined> = {},
  ): Promise<JsonObject> {
    const response = await this.request(this.url(path, params), 'application/json');
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      throw invalidResponse('JSON');
    }
    if (!isObject(body)) throw invalidResponse('JSON');
    return body;
  }

  private async requestBuffer(
    path: string,
    params: Record<string, number | string | undefined> = {},
  ): Promise<Buffer> {
    const response = await this.request(this.url(path, params), '*/*');
    return Buffer.from(await response.arrayBuffer());
  }

  // ===== Reads =====

  async listSkills(params: {
    cursor?: string;
    dir?: string;
    label?: string;
    limit?: number;
    sort?: string;
  }): Promise<SkillHubListResult> {
    const body = await this.requestJson('/api/v1/skills', {
      cursor: params.cursor,
      dir: params.dir,
      label: params.label,
      limit: params.limit,
      sort: params.sort,
    });

    const items = readArray(body, 'items', 'skill list')
      .map((item) => (isObject(item) ? toListItem(item) : undefined))
      .filter((item): item is SkillHubListItem => Boolean(item));

    return {
      items,
      nextCursor: asString(body.nextCursor) ?? null,
      totalCount: asNumberOrUndefined(body.totalCount) ?? items.length,
    };
  }

  async searchSkills(params: {
    label?: string;
    limit?: number;
    query: string;
  }): Promise<SkillHubSearchResult> {
    const body = await this.requestJson('/api/v1/search', {
      label: params.label,
      limit: params.limit,
      q: params.query,
    });

    const items = readArray(body, 'results', 'search')
      .map((item) => (isObject(item) ? toListItem(item) : undefined))
      .filter((item): item is SkillHubListItem => Boolean(item));

    return { items };
  }

  async listLabels(): Promise<SkillHubLabel[]> {
    const body = await this.requestJson('/api/v1/skills/labels');

    return readArray(body, 'items', 'label list').flatMap((item) => {
      if (!isObject(item)) return [];
      const label = asString(item.label);
      if (!label) return [];
      return [{ count: asNumber(item.count), label }];
    });
  }

  /** Skill metadata without the version list or file contents. */
  async getSkillMeta(slug: string): Promise<{
    displayName: string;
    latestVersion?: SkillHubVersionSummary;
    owner?: SkillHubOwner;
    labels: string[];
    slug: string;
    stats: SkillHubStats;
    summary?: string;
  }> {
    const body = await this.requestJson(`/api/v1/skills/${encode(slug)}`);
    if (!isObject(body.skill)) throw invalidResponse('skill detail');

    const skill = body.skill as RawSkill;
    const resolvedSlug = asString(skill.slug) ?? slug;
    const latestVersion = toVersionSummary(skill.latestVersion);

    return {
      displayName: asString(skill.displayName) ?? resolvedSlug,
      labels: asStringArray(skill.labels),
      owner: toOwner(body.owner as RawOwner | undefined) ?? toOwner(skill.owner),
      slug: resolvedSlug,
      stats: toStats(skill.stats),
      ...(latestVersion && { latestVersion }),
      ...(asString(skill.summary) && { summary: asString(skill.summary) }),
    };
  }

  async listVersions(slug: string): Promise<SkillHubVersionSummary[]> {
    const body = await this.requestJson(`/api/v1/skills/${encode(slug)}/versions`, {
      limit: VERSIONS_PAGE_LIMIT,
    });

    return readArray(body, 'items', 'version list')
      .map((item) => toVersionSummary(item))
      .filter((item): item is SkillHubVersionSummary => Boolean(item));
  }

  /**
   * The file manifest of one version: the only way to install, because the
   * registry exposes no archive download.
   */
  async getVersionFiles(
    slug: string,
    version: string,
  ): Promise<{ path: string; sha256?: string; size: number }[]> {
    const body = await this.requestJson(
      `/api/v1/skills/${encode(slug)}/versions/${encode(version)}`,
    );
    if (!isObject(body.version)) throw invalidResponse('version detail');

    const files = (body.version as { files?: unknown }).files;
    if (!Array.isArray(files)) throw invalidResponse('version file list');

    return files.flatMap((item) => {
      if (!isObject(item)) return [];
      const path = asString((item as RawFile).path);
      if (!path) return [];
      return [
        {
          path,
          sha256: asString((item as RawFile).sha256),
          size: asNumber((item as RawFile).size),
        },
      ];
    });
  }

  /** Raw bytes of one file at one version. */
  async downloadFile(slug: string, path: string, version: string): Promise<Buffer> {
    return this.requestBuffer(`/api/v1/skills/${encode(slug)}/file`, { path, version });
  }

  async getFileText(slug: string, path: string, version: string): Promise<string> {
    return (await this.downloadFile(slug, path, version)).toString('utf8');
  }

  // ===== Composite =====

  /**
   * Resolve which version a caller means: the requested one when it is
   * published, otherwise the latest.
   */
  async resolveVersion(
    slug: string,
    version?: string,
  ): Promise<{
    meta: Awaited<ReturnType<SkillHubClient['getSkillMeta']>>;
    version: string;
    versions: SkillHubVersionSummary[];
  }> {
    const [meta, versions] = await Promise.all([this.getSkillMeta(slug), this.listVersions(slug)]);
    const selected = version?.trim() || meta.latestVersion?.version || versions[0]?.version;

    if (!selected) {
      throw new SkillHubError(`Skill "${slug}" has no published version`, 'NOT_FOUND');
    }
    if (!versions.some((item) => item.version === selected)) {
      throw new SkillHubError(`Skill "${slug}" has no version "${selected}"`, 'NOT_FOUND');
    }

    return { meta, version: selected, versions };
  }

  /** Detail view of the SkillHub tab: metadata + versions + file list + SKILL.md. */
  async getSkillDetail(slug: string, version?: string): Promise<SkillHubSkillDetail> {
    const { meta, version: selected, versions } = await this.resolveVersion(slug, version);
    const files = await this.getVersionFiles(slug, selected);
    const skillMdPath = findSkillMdPath(files.map((file) => file.path));

    if (!skillMdPath) {
      throw new SkillHubError(`Skill "${slug}" has no SKILL.md`, 'INVALID_RESPONSE');
    }

    const skillMd = await this.getFileText(slug, skillMdPath, selected);

    return {
      displayName: meta.displayName,
      files: files.map((file) => ({ path: file.path, size: file.size })),
      labels: meta.labels,
      owner: meta.owner,
      selectedVersion: selected,
      skillMd,
      slug: meta.slug,
      stats: meta.stats,
      versions,
      ...(meta.summary && { summary: meta.summary }),
    };
  }
}

/**
 * Root `SKILL.md` wins; a single nested directory (`<skill>/SKILL.md`) is
 * accepted the same way the ZIP parser accepts it.
 */
export const findSkillMdPath = (paths: string[]): string | undefined => {
  const root = paths.find((path) => path.replace(/^\.\//, '').toLowerCase() === 'skill.md');
  if (root) return root;
  return paths.find((path) => /^[^/]+\/skill\.md$/i.test(path));
};
