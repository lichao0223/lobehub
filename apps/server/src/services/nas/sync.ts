import { createHash } from 'node:crypto';

import { MAX_FILE_PARSE_SIZE } from '@lobechat/const';
import type { NasFileTypeGroup, NasSyncStats } from '@lobechat/types';
import { FileSource } from '@lobechat/types';
import { and, eq, lt, ne, or } from 'drizzle-orm';
import { nanoid } from 'nanoid';

import { NasSourcesService, type NasSourceWithSecret } from '@/business/server/nas/nasSources';
import { KnowledgeBaseModel } from '@/database/models/knowledgeBase';
import { files, nasFileLinks, nasSyncBindings } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';
import { ChunkService } from '@/server/services/chunk';
import { FileService } from '@/server/services/file';
import { downloadFile, listDirectory, type NasSmbSource } from '@/server/services/nas/smb';

import { normalizeBindingPath } from './bindings';

const MAX_PROGRESS_WRITE_INTERVAL = 5;

/** A binding stuck in `syncing` longer than this is treated as a crashed run and reclaimed. */
export const NAS_SYNC_STALE_MS = 10 * 60_000;

const EXTENSIONS_BY_GROUP: Record<NasFileTypeGroup, readonly string[]> = {
  documents: ['doc', 'docx', 'md', 'markdown', 'txt', 'rtf', 'epub'],
  images: ['png', 'jpg', 'jpeg', 'gif', 'webp'],
  media: ['mp3', 'mp4', 'wav', 'm4a', 'mov'],
  pdf: ['pdf'],
  presentations: ['ppt', 'pptx'],
  spreadsheets: ['xls', 'xlsx', 'csv'],
};

const MIME_TYPES: Record<string, string> = {
  csv: 'text/csv',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  epub: 'application/epub+zip',
  gif: 'image/gif',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  markdown: 'text/markdown',
  md: 'text/markdown',
  m4a: 'audio/mp4',
  mov: 'video/quicktime',
  mp3: 'audio/mpeg',
  mp4: 'video/mp4',
  pdf: 'application/pdf',
  png: 'image/png',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  rtf: 'application/rtf',
  txt: 'text/plain',
  wav: 'audio/wav',
  webp: 'image/webp',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

interface NasFileCandidate {
  mtime: Date | null;
  relativePath: string;
  size: number;
}

export interface NasSyncUploadResult {
  fileId: string;
}

export interface NasSyncDeps {
  downloadFile?: (
    source: NasSmbSource,
    remotePath: string,
    options: { maxBytes: number },
  ) => Promise<Buffer>;
  getSource?: (
    sourceId: string,
    binding: typeof nasSyncBindings.$inferSelect,
  ) => Promise<NasSourceWithSecret>;
  listDirectory?: (
    source: NasSmbSource,
    remotePath: string,
  ) => Promise<
    Array<{ isDir: boolean; mtime?: string; name: string; path: string; size?: number }>
  >;
  now?: () => Date;
  parse?: (fileId: string) => Promise<unknown>;
  upload?: (args: {
    bindingId: string;
    bytes: Buffer;
    fileName: string;
    mimeType: string;
    relativePath: string;
    sourceId: string;
  }) => Promise<NasSyncUploadResult>;
}

export interface NasSyncRunResult {
  bindingId: string;
  durationMs: number;
  failures: { message: string; path: string }[];
  fileCount: number;
  stats: NasSyncStats;
  status: 'idle' | 'skipped' | 'error';
}

const extensionOf = (relativePath: string): string => {
  const name = relativePath.split('/').pop() ?? '';
  const extension = name.split('.').pop()?.toLowerCase() ?? '';
  return extension === name.toLowerCase() ? '' : extension;
};

const groupExtensions = (groups: NasFileTypeGroup[]): Set<string> =>
  new Set(groups.flatMap((group) => EXTENSIONS_BY_GROUP[group]));

const toDate = (value?: string): Date | null => {
  if (!value) return null;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? null : new Date(timestamp);
};

const safeFileName = (relativePath: string): string => {
  const name = relativePath.split('/').pop() || 'nas-file';
  return name.replaceAll(/[^A-Za-z0-9._-]/g, '_');
};

const fileMimeType = (relativePath: string): string =>
  MIME_TYPES[extensionOf(relativePath)] ?? 'application/octet-stream';

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

const sameSnapshot = (
  link: typeof nasFileLinks.$inferSelect,
  candidate: NasFileCandidate,
): boolean =>
  link.nasSize === candidate.size &&
  (link.nasMtime?.getTime() ?? null) === (candidate.mtime?.getTime() ?? null);

const joinRemotePath = (...parts: string[]): string =>
  parts
    .flatMap((part) => part.split(/[\\/]+/u))
    .filter((part) => part && part !== '.')
    .join('/');

const relativePathFromRoot = (root: string, path: string): string => {
  const normalizedRoot = normalizeBindingPath(root);
  const normalizedPath = normalizeBindingPath(path);
  if (normalizedPath === normalizedRoot) return '';
  const prefix = normalizedRoot ? `${normalizedRoot}/` : '';
  return normalizedPath.startsWith(prefix) ? normalizedPath.slice(prefix.length) : normalizedPath;
};

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const getBackoffAt = (now: Date, frequencyMinutes: number): Date =>
  new Date(now.getTime() + Math.max(frequencyMinutes || 30, 10) * 60_000);

const updateProgress = async (
  db: LobeChatDatabase,
  bindingId: string,
  progress: { done: number; total: number },
  now: () => Date,
) => {
  await db
    .update(nasSyncBindings)
    .set({ progress, updatedAt: now() })
    .where(eq(nasSyncBindings.id, bindingId));
};

const softDeleteFile = async (db: LobeChatDatabase, fileId: string, now: Date) => {
  await db
    .update(files)
    .set({ deletedAt: now, isDeleted: true, updatedAt: now })
    .where(eq(files.id, fileId));
};

const defaultSource = async (
  db: LobeChatDatabase,
  binding: typeof nasSyncBindings.$inferSelect,
  sourceId: string,
): Promise<NasSourceWithSecret> =>
  new NasSourcesService(db, binding.userId).getSourceWithSecret(sourceId);

const defaultUpload = async (
  db: LobeChatDatabase,
  binding: typeof nasSyncBindings.$inferSelect,
  sourceId: string,
  args: {
    bytes: Buffer;
    fileName: string;
    mimeType: string;
    relativePath: string;
  },
): Promise<NasSyncUploadResult> => {
  const pathname = `nas/${sourceId}/${nanoid(8)}-${safeFileName(args.fileName)}`;
  // The stored key is ASCII-only, but the library row keeps the NAS file's real name.
  const name = args.fileName.split('/').pop() || 'nas-file';
  const result = await new FileService(
    db,
    binding.userId,
    binding.workspaceId ?? undefined,
  ).uploadFromBuffer(args.bytes, args.mimeType, pathname, undefined, {
    ref: { type: 'library' },
    metadata: {
      filename: name,
      nasBindingId: binding.id,
      nasRelativePath: args.relativePath,
      nasSourceId: sourceId,
    },
    name,
    source: FileSource.Nas,
    visibility: 'private',
  });
  return { fileId: result.fileId };
};

const listCandidates = async (
  source: NasSourceWithSecret,
  binding: typeof nasSyncBindings.$inferSelect,
  list: NonNullable<NasSyncDeps['listDirectory']>,
): Promise<NasFileCandidate[]> => {
  const root = joinRemotePath(source.basePath, binding.path);
  const allowedExtensions = groupExtensions(binding.fileTypes);
  const candidates: NasFileCandidate[] = [];
  const queue = [''];

  while (queue.length > 0) {
    const relativeDirectory = queue.shift()!;
    const remoteDirectory = joinRemotePath(root, relativeDirectory);
    const entries = await list(source, remoteDirectory);
    for (const entry of entries) {
      const relativePath = relativePathFromRoot(
        root,
        entry.path || joinRemotePath(remoteDirectory, entry.name),
      );
      if (!relativePath) continue;
      if (entry.isDir) {
        if (binding.includeSubfolders) queue.push(relativePath);
        continue;
      }
      if (!allowedExtensions.has(extensionOf(relativePath))) continue;
      candidates.push({
        mtime: toDate(entry.mtime),
        relativePath,
        size: entry.size ?? 0,
      });
    }
  }

  return candidates;
};

export const syncBinding = async (
  db: LobeChatDatabase,
  bindingId: string,
  deps: NasSyncDeps = {},
): Promise<NasSyncRunResult | undefined> => {
  const now = deps.now ?? (() => new Date());
  const list = deps.listDirectory ?? listDirectory;
  const download = deps.downloadFile ?? downloadFile;
  const startedAt = now();

  const [binding] = await db
    .select()
    .from(nasSyncBindings)
    .where(eq(nasSyncBindings.id, bindingId))
    .limit(1);
  if (!binding) return;

  const claimedAt = now();
  const staleBefore = new Date(claimedAt.getTime() - NAS_SYNC_STALE_MS);
  const [claimed] = await db
    .update(nasSyncBindings)
    .set({
      lastError: null,
      progress: { done: 0, total: 0 },
      status: 'syncing',
      updatedAt: claimedAt,
    })
    .where(
      and(
        eq(nasSyncBindings.id, bindingId),
        or(ne(nasSyncBindings.status, 'syncing'), lt(nasSyncBindings.updatedAt, staleBefore)),
      ),
    )
    .returning({ id: nasSyncBindings.id });
  if (!claimed) {
    return {
      bindingId,
      durationMs: 0,
      failures: [],
      fileCount: binding.fileCount,
      stats: binding.stats ?? { added: 0, failed: 0, removed: 0, skipped: 0, updated: 0 },
      status: 'skipped',
    };
  }

  const knowledgeBaseModel = new KnowledgeBaseModel(
    db,
    binding.userId,
    binding.workspaceId ?? undefined,
  );

  let source: NasSourceWithSecret;
  let candidates: NasFileCandidate[];
  try {
    source = await (deps.getSource ?? ((sourceId, row) => defaultSource(db, row, sourceId)))(
      binding.sourceId,
      binding,
    );
    candidates = await listCandidates(source, binding, list);
  } catch (error) {
    const errorText =
      error instanceof Error && 'rawError' in error ? String(error.rawError) : errorMessage(error);
    const finishedAt = now();
    await db
      .update(nasSyncBindings)
      .set({
        lastError: errorText,
        nextSyncAt: getBackoffAt(finishedAt, binding.frequencyMinutes),
        progress: null,
        status: 'error',
        updatedAt: finishedAt,
      })
      .where(eq(nasSyncBindings.id, bindingId));
    return {
      bindingId,
      durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
      failures: [{ message: errorText, path: '' }],
      fileCount: binding.fileCount,
      stats: binding.stats ?? { added: 0, failed: 1, removed: 0, skipped: 0, updated: 0 },
      status: 'error',
    };
  }

  await updateProgress(db, bindingId, { done: 0, total: candidates.length }, now);
  const [links, currentBinding] = await Promise.all([
    db.select().from(nasFileLinks).where(eq(nasFileLinks.bindingId, bindingId)),
    db.select().from(nasSyncBindings).where(eq(nasSyncBindings.id, bindingId)).limit(1),
  ]);
  const linkByPath = new Map(links.map((link) => [link.relativePath, link]));
  const seen = new Set<string>();
  const failures: { message: string; path: string }[] = [];
  const skippedFiles: { path: string; reason: 'too_large'; size: number }[] = [];
  let added = 0;
  let failed = 0;
  let removed = 0;
  let skipped = 0;
  let updated = 0;
  let done = 0;
  const markDone = async () => {
    done++;
    if (done % MAX_PROGRESS_WRITE_INTERVAL === 0 || done === candidates.length) {
      await updateProgress(db, bindingId, { done, total: candidates.length }, now);
    }
  };

  for (const candidate of candidates) {
    seen.add(candidate.relativePath);
    const previous = linkByPath.get(candidate.relativePath);
    try {
      if (previous && sameSnapshot(previous, candidate) && previous.status === 'synced') {
        await markDone();
        continue;
      }
      if (
        previous &&
        sameSnapshot(previous, candidate) &&
        previous.status === 'skipped' &&
        previous.skipReason === 'too_large'
      ) {
        skipped++;
        skippedFiles.push({
          path: candidate.relativePath,
          reason: 'too_large',
          size: candidate.size,
        });
        await markDone();
        continue;
      }

      if (candidate.size > MAX_FILE_PARSE_SIZE) {
        if (previous?.fileId) {
          await knowledgeBaseModel.removeFilesFromKnowledgeBase(binding.knowledgeBaseId, [
            previous.fileId,
          ]);
          await softDeleteFile(db, previous.fileId, now());
        }
        await db
          .insert(nasFileLinks)
          .values({
            bindingId,
            fileId: null,
            fileHash: null,
            lastSyncedAt: now(),
            nasMtime: candidate.mtime,
            nasSize: candidate.size,
            relativePath: candidate.relativePath,
            skipReason: 'too_large',
            sourceId: binding.sourceId,
            status: 'skipped',
          })
          .onConflictDoUpdate({
            target: [nasFileLinks.bindingId, nasFileLinks.relativePath],
            set: {
              fileId: null,
              fileHash: null,
              lastSyncedAt: now(),
              nasMtime: candidate.mtime,
              nasSize: candidate.size,
              skipReason: 'too_large',
              status: 'skipped',
              updatedAt: now(),
            },
          });
        skipped++;
        skippedFiles.push({
          path: candidate.relativePath,
          reason: 'too_large',
          size: candidate.size,
        });
        await markDone();
        continue;
      }

      const bytes = await download(
        source,
        joinRemotePath(source.basePath, binding.path, candidate.relativePath),
        {
          maxBytes: MAX_FILE_PARSE_SIZE,
        },
      );
      const fileHash = sha256(bytes);
      if (previous?.fileHash === fileHash && previous.fileId) {
        await db
          .update(nasFileLinks)
          .set({
            lastSyncedAt: now(),
            nasMtime: candidate.mtime,
            nasSize: candidate.size,
            status: 'synced',
            skipReason: null,
            updatedAt: now(),
          })
          .where(eq(nasFileLinks.id, previous.id));
        await markDone();
        continue;
      }

      const upload = deps.upload
        ? await deps.upload({
            bindingId,
            bytes,
            fileName: candidate.relativePath,
            mimeType: fileMimeType(candidate.relativePath),
            relativePath: candidate.relativePath,
            sourceId: binding.sourceId,
          })
        : await defaultUpload(db, binding, binding.sourceId, {
            bytes,
            fileName: candidate.relativePath,
            mimeType: fileMimeType(candidate.relativePath),
            relativePath: candidate.relativePath,
          });

      await knowledgeBaseModel.addFilesToKnowledgeBase(binding.knowledgeBaseId, [upload.fileId]);
      try {
        if (deps.parse) await deps.parse(upload.fileId);
        else
          await new ChunkService(
            db,
            binding.userId,
            binding.workspaceId ?? undefined,
          ).asyncParseFileToChunks(upload.fileId, true);
      } catch (error) {
        failures.push({ message: errorMessage(error), path: candidate.relativePath });
        failed++;
      }

      if (previous?.fileId && previous.fileId !== upload.fileId) {
        await knowledgeBaseModel.removeFilesFromKnowledgeBase(binding.knowledgeBaseId, [
          previous.fileId,
        ]);
        await softDeleteFile(db, previous.fileId, now());
      }

      await db
        .insert(nasFileLinks)
        .values({
          bindingId,
          fileHash,
          fileId: upload.fileId,
          lastSyncedAt: now(),
          nasMtime: candidate.mtime,
          nasSize: candidate.size,
          relativePath: candidate.relativePath,
          skipReason: null,
          sourceId: binding.sourceId,
          status: 'synced',
        })
        .onConflictDoUpdate({
          target: [nasFileLinks.bindingId, nasFileLinks.relativePath],
          set: {
            fileHash,
            fileId: upload.fileId,
            lastSyncedAt: now(),
            nasMtime: candidate.mtime,
            nasSize: candidate.size,
            skipReason: null,
            status: 'synced',
            updatedAt: now(),
          },
        });
      if (previous?.fileId) updated++;
      else added++;
      await markDone();
    } catch (error) {
      failures.push({ message: errorMessage(error), path: candidate.relativePath });
      failed++;
      await markDone();
    }
  }

  for (const link of links) {
    if (seen.has(link.relativePath)) continue;
    if (link.status === 'skipped') {
      await db.delete(nasFileLinks).where(eq(nasFileLinks.id, link.id));
      continue;
    }
    if (link.status !== 'synced') continue;
    if (link.fileId) {
      await knowledgeBaseModel.removeFilesFromKnowledgeBase(binding.knowledgeBaseId, [link.fileId]);
      await softDeleteFile(db, link.fileId, now());
    }
    await db
      .update(nasFileLinks)
      .set({ fileId: null, status: 'removed', updatedAt: now() })
      .where(eq(nasFileLinks.id, link.id));
    removed++;
  }

  const liveLinks = await db
    .select({ id: nasFileLinks.id })
    .from(nasFileLinks)
    .where(and(eq(nasFileLinks.bindingId, bindingId), eq(nasFileLinks.status, 'synced')));
  const finishedAt = now();
  const stats: NasSyncStats = {
    added,
    durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
    failed,
    failures,
    finishedAt: finishedAt.toISOString(),
    removed,
    skipped,
    skippedFiles,
    updated,
  };
  const nextSyncAt =
    currentBinding[0]?.frequencyMinutes && currentBinding[0].frequencyMinutes > 0
      ? new Date(finishedAt.getTime() + currentBinding[0].frequencyMinutes * 60_000)
      : null;
  await db
    .update(nasSyncBindings)
    .set({
      fileCount: liveLinks.length,
      lastError: failures.length
        ? failures.map((failure) => `${failure.path}: ${failure.message}`).join('; ')
        : null,
      lastSyncAt: finishedAt,
      nextSyncAt,
      progress: null,
      stats,
      status: 'idle',
      updatedAt: finishedAt,
    })
    .where(eq(nasSyncBindings.id, bindingId));

  return {
    bindingId,
    durationMs: stats.durationMs ?? 0,
    failures,
    fileCount: liveLinks.length,
    stats,
    status: 'idle',
  };
};
