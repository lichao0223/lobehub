import { createHash } from 'node:crypto';

import { type LobeChatDatabase } from '@lobechat/database';
import {
  type SkillHubInstallResult,
  type SkillManifest,
  type SkillResourceMeta,
} from '@lobechat/types';
import debug from 'debug';
import pMap from 'p-map';

import { AgentSkillModel } from '@/database/models/agentSkill';
import { SkillImportError } from '@/server/services/skill/errors';
import { SkillParser } from '@/server/services/skill/parser';
import { SkillResourceService } from '@/server/services/skill/resource';

import { type SkillHubClient } from './client';
import { type SkillHubConfig } from './config';
import { SkillHubError } from './errors';

const log = debug('lobe-chat:service:skillhub:installer');

/**
 * Install bounds. A registry package is a handful of Markdown and script files,
 * though a data-heavy internal skill can carry a few hundred cached snippets
 * (the largest one published today has 201 files / ~3 MB). These caps keep one
 * install from exhausting a shared server process, and they are checked on the
 * *declared* manifest sizes before a single byte is fetched.
 */
export const MAX_FILE_COUNT = 2000;
export const MAX_FILE_SIZE = 16 * 1024 * 1024;
export const MAX_TOTAL_SIZE = 64 * 1024 * 1024;

/** Four parallel file fetches: enough to hide registry latency, gentle on its I/O. */
export const DOWNLOAD_CONCURRENCY = 4;

/** Stable identifier, so re-installing is idempotent and updates can be detected. */
export const skillHubIdentifier = (slug: string) => `skillhub.${slug}`;

export interface SkillHubInstallInput {
  /** Replace the installed row instead of reporting a conflict. */
  overwrite?: boolean;
  slug: string;
  version?: string;
}

const sha256 = (buffer: Buffer) => createHash('sha256').update(buffer).digest('hex');

/**
 * A registry path becomes an S3 key and a resource lookup key, so it must stay
 * relative and cannot contain traversal segments.
 */
const isSafeRelativePath = (path: string) => {
  if (!path || path.startsWith('/') || path.includes('\\')) return false;
  return path.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
};

const basePathOf = (skillMdPath: string) =>
  skillMdPath.includes('/') ? skillMdPath.slice(0, skillMdPath.lastIndexOf('/') + 1) : '';

/**
 * Installs a SkillHub skill into `agent_skills` using the same storage path as
 * ZIP / GitHub imports: `SkillResourceService.storeResources` writes every file,
 * `AgentSkillModel` owns the row, and only the final row write takes the import
 * lock. The registry has no archive endpoint, so the "package" is assembled from
 * per-file downloads instead of a ZIP buffer.
 */
export class SkillHubInstaller {
  private readonly parser = new SkillParser();
  private readonly resourceService: SkillResourceService;
  private readonly skillModel: AgentSkillModel;
  private readonly userId: string;
  private readonly workspaceId?: string;
  private readonly workspaceRole?: string;

  constructor(
    db: LobeChatDatabase,
    userId: string,
    workspaceId: string | undefined,
    private readonly client: SkillHubClient,
    private readonly config: SkillHubConfig,
    options?: { workspaceRole?: string },
  ) {
    this.userId = userId;
    this.workspaceId = workspaceId;
    this.workspaceRole = options?.workspaceRole;
    this.skillModel = new AgentSkillModel(db, userId, workspaceId);
    this.resourceService = new SkillResourceService(db, userId, workspaceId);
  }

  /** Re-installing a teammate's shared row is an overwrite: same rule as the importer. */
  private assertCanOverwrite(existing: { userId?: null | string }) {
    if (!this.workspaceId) return;
    if (this.workspaceRole === 'owner') return;
    if (existing.userId !== this.userId) {
      throw new SkillImportError(
        'Only the creator or a workspace owner can update this skill',
        'FORBIDDEN',
      );
    }
  }

  private assertWithinBounds(files: { path: string; size: number }[]) {
    if (files.length > MAX_FILE_COUNT) {
      throw new SkillHubError(
        `Skill package has ${files.length} files, over the ${MAX_FILE_COUNT} file limit`,
        'LIMIT_EXCEEDED',
      );
    }

    const oversized = files.find((file) => file.size > MAX_FILE_SIZE);
    if (oversized) {
      throw new SkillHubError(
        `Skill file "${oversized.path}" is ${oversized.size} bytes, over the ${MAX_FILE_SIZE} byte limit`,
        'LIMIT_EXCEEDED',
      );
    }

    const total = files.reduce((sum, file) => sum + file.size, 0);
    if (total > MAX_TOTAL_SIZE) {
      throw new SkillHubError(
        `Skill package is ${total} bytes, over the ${MAX_TOTAL_SIZE} byte total limit`,
        'LIMIT_EXCEEDED',
      );
    }
  }

  /** Downloads every file of a version, verifying the registry's own checksums. */
  private async download(
    slug: string,
    version: string,
    files: { path: string; sha256?: string; size: number }[],
  ) {
    return pMap(
      files,
      async (file) => {
        if (!isSafeRelativePath(file.path)) {
          throw new SkillHubError(`Skill file path "${file.path}" is not safe`, 'INVALID_RESPONSE');
        }

        const buffer = await this.client.downloadFile(slug, file.path, version);
        if (buffer.length > MAX_FILE_SIZE) {
          throw new SkillHubError(
            `Skill file "${file.path}" is ${buffer.length} bytes, over the ${MAX_FILE_SIZE} byte limit`,
            'LIMIT_EXCEEDED',
          );
        }
        if (file.sha256 && sha256(buffer) !== file.sha256) {
          throw new SkillHubError(
            `Skill file "${file.path}" does not match its registry checksum`,
            'INVALID_RESPONSE',
          );
        }

        log('download: %s (%d bytes)', file.path, buffer.length);
        return { buffer, path: file.path };
      },
      { concurrency: DOWNLOAD_CONCURRENCY },
    );
  }

  /**
   * Registry metadata first: a conflict or a missing skill must fail before any
   * file is fetched or uploaded.
   */
  private async precheck(slug: string, overwrite?: boolean) {
    const identifier = skillHubIdentifier(slug);
    const existing = await this.skillModel.findByIdentifier(identifier);

    if (existing && !overwrite) {
      throw new SkillImportError(
        `Skill "${existing.name}" is already installed from SkillHub`,
        'CONFLICT',
      );
    }

    return { existing, identifier };
  }

  async install(input: SkillHubInstallInput): Promise<SkillHubInstallResult> {
    const slug = input.slug.trim();
    if (!slug) throw new SkillHubError('A skill slug is required', 'NOT_FOUND');

    await this.precheck(slug, input.overwrite);

    const { meta, version } = await this.client.resolveVersion(slug, input.version);
    const files = await this.client.getVersionFiles(slug, version);
    this.assertWithinBounds(files);

    const skillMdEntry = files.find((file) =>
      /^([^/]+\/)?skill\.md$/i.test(file.path.replace(/^\.\//, '')),
    );
    if (!skillMdEntry) {
      throw new SkillHubError(`Skill "${slug}" has no SKILL.md`, 'INVALID_RESPONSE');
    }

    const basePath = basePathOf(skillMdEntry.path);
    const downloads = await this.download(slug, version, files);
    const skillMd = downloads.find((file) => file.path === skillMdEntry.path);
    if (!skillMd) throw new SkillHubError(`Skill "${slug}" has no SKILL.md`, 'INVALID_RESPONSE');

    // Every file except SKILL.md is a resource, stored at its path relative to
    // the skill root. The package hash prefixes their object keys and dedupes
    // two installs of the same release, mirroring the ZIP import path.
    const resources = new Map<string, Buffer>();
    for (const file of downloads) {
      if (file.path === skillMdEntry.path) continue;
      if (basePath && !file.path.startsWith(basePath)) continue;

      const relativePath = basePath ? file.path.slice(basePath.length) : file.path;
      if (!relativePath || relativePath.startsWith('.') || relativePath.includes('__MACOSX')) {
        continue;
      }
      resources.set(relativePath, file.buffer);
    }

    const packageHash = createHash('sha256')
      .update(
        [
          slug,
          version,
          ...[...resources.keys()].sort().map((path) => `${path}:${sha256(resources.get(path)!)}`),
        ].join('\n'),
      )
      .digest('hex');

    const parsed = this.parseSkillMd(
      skillMd.buffer.toString('utf8'),
      meta.displayName,
      meta.summary,
    );

    const manifest: SkillManifest = {
      ...parsed.manifest,
      version,
      ...(this.config.siteUrl && {
        sourceUrl: `${this.config.siteUrl}/${encodeURIComponent(slug)}`,
      }),
    };

    log(
      'install: slug=%s version=%s files=%d resources=%d',
      slug,
      version,
      files.length,
      resources.size,
    );

    const resourceIds: Record<string, SkillResourceMeta> =
      resources.size > 0 ? await this.resourceService.storeResources(packageHash, resources) : {};

    const data = {
      content: parsed.content,
      description: manifest.description,
      identifier: skillHubIdentifier(slug),
      manifest,
      name: manifest.name,
      resources: resourceIds,
      source: 'user' as const,
    };

    return this.skillModel.withImportLock(async (model) => {
      const { identifier } = data;
      const current = await model.findByIdentifier(identifier);

      // Re-checked under the lock: a concurrent install may have won the race
      // while this one was downloading.
      if (current && !input.overwrite) {
        throw new SkillImportError(
          `Skill "${current.name}" is already installed from SkillHub`,
          'CONFLICT',
        );
      }

      const named = await model.findByName(manifest.name);
      if (named && named.id !== current?.id) {
        throw new SkillImportError(`Skill name "${manifest.name}" is already in use`, 'CONFLICT');
      }

      if (current) {
        this.assertCanOverwrite(current);
        const updated = await model.replaceImportedSkill(current, data);
        if (!updated) {
          throw new SkillImportError('The installed skill changed. Retry the install.', 'CONFLICT');
        }
        return { identifier, name: updated.name, status: 'updated' };
      }

      const created = await model.create(data);
      return { identifier, name: created.name, status: 'created' };
    });
  }

  /**
   * SKILL.md is authored by whoever published the skill, and the store must not
   * refuse an install over a missing description. Parse strictly first; when the
   * manifest is unusable, fall back to the registry's own display name / summary
   * around the raw Markdown body.
   */
  private parseSkillMd(content: string, displayName?: string, summary?: string) {
    const fallbackName = displayName?.trim() || undefined;

    try {
      return this.parser.parseSkillMd(content, { fallbackName });
    } catch (error) {
      log('parseSkillMd: falling back to registry metadata, error=%s', (error as Error).message);
      const name = fallbackName;
      if (!name) {
        throw new SkillHubError(
          `Skill SKILL.md is unusable and the registry has no display name: ${(error as Error).message}`,
          'INVALID_RESPONSE',
        );
      }
      return {
        content: content.trim(),
        manifest: { description: summary?.trim() || name, name } as SkillManifest,
        raw: content,
      };
    }
  }
}
