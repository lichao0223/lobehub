import type { NasBindingInput, NasBindingItem, NasFileTypeGroup } from '@lobechat/types';
import { TRPCError } from '@trpc/server';
import { asc, eq } from 'drizzle-orm';

import { KnowledgeBaseModel } from '@/database/models/knowledgeBase';
import { nasSources, nasSyncBindings } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';
import { scheduleNasSweep } from '@/server/services/nas/sweep';

export const NAS_BINDING_FILE_TYPES: readonly NasFileTypeGroup[] = [
  'documents',
  'pdf',
  'spreadsheets',
  'presentations',
  'images',
  'media',
] as const;

export type NasBindingPatch = Partial<
  Pick<NasBindingInput, 'fileTypes' | 'frequencyMinutes' | 'includeSubfolders' | 'path'>
>;

export interface NasBindingServiceOptions {
  now?: () => Date;
  scheduleSweep?: () => void;
}

const isFileTypeGroup = (value: unknown): value is NasFileTypeGroup =>
  typeof value === 'string' && NAS_BINDING_FILE_TYPES.includes(value as NasFileTypeGroup);

/** Normalize an SMB directory relative to the configured source base path. */
export const normalizeBindingPath = (value: string): string => {
  if (typeof value !== 'string') {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'NAS path must be a string.' });
  }

  const segments = value
    .trim()
    .split(/[\\/]+/u)
    .filter((segment) => segment && segment !== '.');
  if (segments.some((segment) => segment === '..')) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'NAS path cannot contain .. .' });
  }

  return segments.join('/');
};

const normalizeFileTypes = (fileTypes: NasFileTypeGroup[]): NasFileTypeGroup[] => {
  if (
    !Array.isArray(fileTypes) ||
    fileTypes.length === 0 ||
    fileTypes.some((item) => !isFileTypeGroup(item))
  ) {
    throw new TRPCError({ code: 'BAD_REQUEST', message: 'Unsupported NAS file type group.' });
  }

  return [...new Set(fileTypes)];
};

const normalizeFrequency = (frequencyMinutes: number): number => {
  if (!Number.isInteger(frequencyMinutes) || frequencyMinutes < 0) {
    throw new TRPCError({
      code: 'BAD_REQUEST',
      message: 'frequencyMinutes must be 0 or a positive integer.',
    });
  }
  return frequencyMinutes;
};

const toBindingItem = (
  row: typeof nasSyncBindings.$inferSelect,
  sourceName?: string,
): NasBindingItem => ({
  createdAt: row.createdAt.toISOString(),
  fileCount: row.fileCount,
  fileTypes: row.fileTypes,
  frequencyMinutes: row.frequencyMinutes,
  id: row.id,
  includeSubfolders: row.includeSubfolders,
  knowledgeBaseId: row.knowledgeBaseId,
  lastError: row.lastError,
  lastSyncAt: row.lastSyncAt?.toISOString() ?? null,
  nextSyncAt: row.nextSyncAt?.toISOString() ?? null,
  path: row.path,
  progress: row.progress,
  sourceId: row.sourceId,
  sourceName,
  stats: row.stats,
  status: row.status,
  updatedAt: row.updatedAt.toISOString(),
});

export class NasBindingService {
  private readonly knowledgeBaseModel: KnowledgeBaseModel;
  private readonly now: () => Date;
  private readonly scheduleSweep: () => void;

  constructor(
    private readonly db: LobeChatDatabase,
    private readonly userId: string,
    private readonly workspaceId?: string,
    options: NasBindingServiceOptions = {},
  ) {
    this.knowledgeBaseModel = new KnowledgeBaseModel(db, userId, workspaceId);
    this.now = options.now ?? (() => new Date());
    this.scheduleSweep = options.scheduleSweep ?? scheduleNasSweep;
  }

  /** Verify the caller can write this knowledge base before a NAS read is made on its behalf. */
  assertKnowledgeBaseAccess = async (knowledgeBaseId: string): Promise<void> => {
    const knowledgeBase = await this.knowledgeBaseModel.findById(knowledgeBaseId);
    if (!knowledgeBase)
      throw new TRPCError({ code: 'NOT_FOUND', message: 'Knowledge base not found.' });
  };

  createBinding = async (input: NasBindingInput): Promise<NasBindingItem> => {
    await this.assertKnowledgeBaseAccess(input.knowledgeBaseId);
    await this.assertSourceExists(input.sourceId);

    const now = this.now();
    const [row] = await this.db
      .insert(nasSyncBindings)
      .values({
        fileTypes: normalizeFileTypes(input.fileTypes),
        frequencyMinutes: normalizeFrequency(input.frequencyMinutes),
        includeSubfolders: input.includeSubfolders,
        knowledgeBaseId: input.knowledgeBaseId,
        nextSyncAt: now,
        path: normalizeBindingPath(input.path),
        status: 'pending',
        userId: this.userId,
        workspaceId: this.workspaceId ?? null,
        sourceId: input.sourceId,
        fileCount: 0,
      })
      .returning();

    return toBindingItem(row);
  };

  listBindings = async (knowledgeBaseId: string): Promise<NasBindingItem[]> => {
    await this.assertKnowledgeBaseAccess(knowledgeBaseId);

    const rows = await this.db
      .select({ binding: nasSyncBindings, sourceName: nasSources.name })
      .from(nasSyncBindings)
      .innerJoin(nasSources, eq(nasSyncBindings.sourceId, nasSources.id))
      .where(eq(nasSyncBindings.knowledgeBaseId, knowledgeBaseId))
      .orderBy(asc(nasSyncBindings.createdAt));

    return rows.map(({ binding, sourceName }) => toBindingItem(binding, sourceName));
  };

  updateBinding = async (id: string, patch: NasBindingPatch): Promise<NasBindingItem> => {
    const current = await this.getWritableBinding(id);
    const now = this.now();
    const [row] = await this.db
      .update(nasSyncBindings)
      .set({
        ...(patch.fileTypes === undefined
          ? {}
          : { fileTypes: normalizeFileTypes(patch.fileTypes) }),
        ...(patch.frequencyMinutes === undefined
          ? {}
          : { frequencyMinutes: normalizeFrequency(patch.frequencyMinutes) }),
        ...(patch.includeSubfolders === undefined
          ? {}
          : { includeSubfolders: patch.includeSubfolders }),
        ...(patch.path === undefined ? {} : { path: normalizeBindingPath(patch.path) }),
        nextSyncAt: now,
        updatedAt: now,
      })
      .where(eq(nasSyncBindings.id, current.id))
      .returning();

    return toBindingItem(row);
  };

  deleteBinding = async (id: string): Promise<void> => {
    const current = await this.getWritableBinding(id);
    await this.db.delete(nasSyncBindings).where(eq(nasSyncBindings.id, current.id));
  };

  pauseBinding = async (id: string): Promise<NasBindingItem> => {
    const current = await this.getWritableBinding(id);
    const [row] = await this.db
      .update(nasSyncBindings)
      .set({ status: 'paused', updatedAt: this.now() })
      .where(eq(nasSyncBindings.id, current.id))
      .returning();
    return toBindingItem(row);
  };

  resumeBinding = async (id: string): Promise<NasBindingItem> => {
    const current = await this.getWritableBinding(id);
    const now = this.now();
    const [row] = await this.db
      .update(nasSyncBindings)
      .set({ nextSyncAt: now, status: 'idle', updatedAt: now })
      .where(eq(nasSyncBindings.id, current.id))
      .returning();
    this.scheduleSweep();
    return toBindingItem(row);
  };

  syncNow = async (id: string): Promise<NasBindingItem> => {
    const current = await this.getWritableBinding(id);
    const now = this.now();
    const [row] = await this.db
      .update(nasSyncBindings)
      .set({
        ...(current.status === 'paused' ? { status: 'idle' as const } : {}),
        nextSyncAt: now,
        updatedAt: now,
      })
      .where(eq(nasSyncBindings.id, current.id))
      .returning();
    this.scheduleSweep();
    return toBindingItem(row);
  };

  private assertSourceExists = async (sourceId: string): Promise<void> => {
    const [source] = await this.db
      .select({ id: nasSources.id })
      .from(nasSources)
      .where(eq(nasSources.id, sourceId))
      .limit(1);
    if (!source) throw new TRPCError({ code: 'NOT_FOUND', message: 'NAS source not found.' });
  };

  private getWritableBinding = async (id: string) => {
    const [binding] = await this.db
      .select()
      .from(nasSyncBindings)
      .where(eq(nasSyncBindings.id, id))
      .limit(1);
    if (!binding) throw new TRPCError({ code: 'NOT_FOUND', message: 'NAS binding not found.' });

    const knowledgeBase = await this.knowledgeBaseModel.findById(binding.knowledgeBaseId);
    if (!knowledgeBase) {
      throw new TRPCError({
        code: 'FORBIDDEN',
        message: 'No write access to this knowledge base.',
      });
    }
    return binding;
  };
}

export const createNasBindingService = (
  db: LobeChatDatabase,
  userId: string,
  workspaceId?: string,
  options?: NasBindingServiceOptions,
) => new NasBindingService(db, userId, workspaceId, options);

export const createBinding = (
  db: LobeChatDatabase,
  userId: string,
  workspaceId: string | undefined,
  input: NasBindingInput,
  options?: NasBindingServiceOptions,
) => createNasBindingService(db, userId, workspaceId, options).createBinding(input);
