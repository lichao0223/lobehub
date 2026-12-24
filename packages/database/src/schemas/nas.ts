import type {
  NasBindingStatus,
  NasFileTypeGroup,
  NasProtocol,
  NasSourceStatus,
  NasSyncStats,
} from '@lobechat/types';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
  varchar,
} from 'drizzle-orm/pg-core';

import { idGenerator } from '../utils/idGenerator';
import { createdAt, timestamptz, updatedAt } from './_helpers';
import { files, knowledgeBases } from './file';
import { users } from './user';
import { workspaces } from './workspace';

/**
 * NAS (SMB) sources and their knowledge-base bindings (CUST-031).
 *
 * An admin registers an SMB share as a `nas_sources` row (credential kept as
 * KeyVaults ciphertext, never returned to a client). A user then binds one
 * directory of that share to a knowledge base through `nas_sync_bindings`, and
 * `nas_file_links` tracks every file the sync engine has seen under a binding.
 *
 * The NAS is the source of truth: files are mirrored into the library
 * (`files.source = 'nas'`) and a NAS-side deletion removes the local copy —
 * `nas_file_links` is the index that makes incremental sync (hash, mtime,
 * size) possible without rescanning the whole directory.
 */

/** SMB dialects a source may negotiate; `auto` picks the highest the server supports. */
export const NAS_PROTOCOLS: NasProtocol[] = ['auto', 'smb2', 'smb3'];

/** Connection-test outcome stored on a source. */
export const NAS_SOURCE_STATUSES: NasSourceStatus[] = ['ok', 'error', 'untested'];

/** File type groups a binding can pull from the share. */
export const NAS_FILE_TYPE_GROUPS: NasFileTypeGroup[] = [
  'documents',
  'pdf',
  'spreadsheets',
  'presentations',
  'images',
  'media',
];

/** Sync card / binding list lifecycle. */
export const NAS_BINDING_STATUSES: NasBindingStatus[] = [
  'pending',
  'syncing',
  'idle',
  'paused',
  'error',
];

/**
 * Default for `nas_sync_bindings.file_types` (documents / pdf / spreadsheets /
 * presentations).
 */
const DEFAULT_NAS_FILE_TYPES: NasFileTypeGroup[] = [
  'documents',
  'pdf',
  'spreadsheets',
  'presentations',
];

/** Lifecycle of one tracked file under a binding. */
export const NAS_FILE_LINK_STATUSES = ['synced', 'skipped', 'removed'] as const;
export type NasFileLinkStatus = (typeof NAS_FILE_LINK_STATUSES)[number];

/**
 * One SMB share an admin has registered.
 *
 * `passwordCipher` is KeyVaults ciphertext and is never selected into an API
 * response (`NasSourceItemView` exposes only `credentialConfigured`).
 * `createdBy` uses `on delete set null` so removing an admin account keeps the
 * source (and the bindings depending on it) alive.
 */
export const nasSources = pgTable('nas_sources', {
  id: text('id')
    .$defaultFn(() => idGenerator('nasSources'))
    .primaryKey(),

  name: text('name').notNull(),
  host: text('host').notNull(),
  port: integer('port').notNull().default(445),
  /** SMB share name. */
  share: text('share').notNull(),
  /** Directory inside the share; '' is the share root. */
  basePath: text('base_path').notNull().default(''),
  username: text('username').notNull(),
  /** KeyVaults ciphertext of the password — write-only, never returned to a client. */
  passwordCipher: text('password_cipher').notNull(),
  protocol: text('protocol').$type<NasProtocol>().notNull().default('auto'),

  status: text('status').$type<NasSourceStatus>().notNull().default('untested'),
  lastError: text('last_error'),
  lastCheckedAt: timestamptz('last_checked_at'),

  createdBy: text('created_by').references(() => users.id, { onDelete: 'set null' }),

  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export type NasSourceItem = typeof nasSources.$inferSelect;
export type NewNasSource = typeof nasSources.$inferInsert;

/**
 * One NAS directory bound to one knowledge base.
 *
 * `frequencyMinutes = 0` means manual sync only. `stats` and `progress` are
 * written by the sync engine while a run is in flight and when it settles;
 * `fileCount` is the number of live `nas_file_links` rows for the binding.
 */
export const nasSyncBindings = pgTable(
  'nas_sync_bindings',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('nasBindings'))
      .primaryKey(),

    sourceId: text('source_id')
      .notNull()
      .references(() => nasSources.id, { onDelete: 'cascade' }),
    knowledgeBaseId: text('knowledge_base_id')
      .notNull()
      .references(() => knowledgeBases.id, { onDelete: 'cascade' }),

    userId: text('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    workspaceId: text('workspace_id').references(() => workspaces.id, { onDelete: 'cascade' }),

    /** Directory inside the source's basePath; '' means the source root. */
    path: text('path').notNull().default(''),
    /** Minutes between automatic syncs; 0 means manual only. */
    frequencyMinutes: integer('frequency_minutes').notNull().default(30),
    includeSubfolders: boolean('include_subfolders').notNull().default(true),
    fileTypes: jsonb('file_types')
      .$type<NasFileTypeGroup[]>()
      .notNull()
      .default(DEFAULT_NAS_FILE_TYPES),

    status: text('status').$type<NasBindingStatus>().notNull().default('pending'),
    lastError: text('last_error'),
    lastSyncAt: timestamptz('last_sync_at'),
    nextSyncAt: timestamptz('next_sync_at'),

    stats: jsonb('stats').$type<NasSyncStats | null>(),
    progress: jsonb('progress').$type<{ done: number; total: number } | null>(),
    fileCount: integer('file_count').notNull().default(0),

    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('nas_sync_bindings_kb_idx').on(t.knowledgeBaseId),
    index('nas_sync_bindings_source_idx').on(t.sourceId),
    index('nas_sync_bindings_due_idx').on(t.status, t.nextSyncAt),
  ],
);

export type NasBindingItem = typeof nasSyncBindings.$inferSelect;
export type NewNasBinding = typeof nasSyncBindings.$inferInsert;

/**
 * One file the sync engine has seen under a binding.
 *
 * The pair `(bindingId, relativePath)` is unique, so a rescan upserts instead
 * of duplicating. `relativePath` is relative to the binding's directory,
 * `/`-separated with no leading `/`. `sourceId` is denormalized so a binding
 * delete or a source-level query does not need the join.
 */
export const nasFileLinks = pgTable(
  'nas_file_links',
  {
    id: text('id')
      .$defaultFn(() => idGenerator('nasFileLinks'))
      .primaryKey(),

    bindingId: text('binding_id')
      .notNull()
      .references(() => nasSyncBindings.id, { onDelete: 'cascade' }),
    /** Denormalized copy of `binding.source_id`. */
    sourceId: text('source_id').notNull(),
    fileId: text('file_id').references(() => files.id, { onDelete: 'cascade' }),

    /** Path relative to the binding directory, `/`-separated, no leading `/`. */
    relativePath: text('relative_path').notNull(),
    nasMtime: timestamptz('nas_mtime'),
    nasSize: integer('nas_size'),
    /** sha256 of the file bytes; a change triggers a re-copy and re-parse. */
    fileHash: varchar('file_hash', { length: 64 }),

    status: text('status').$type<NasFileLinkStatus>().notNull().default('synced'),
    /** Why the file was skipped (e.g. `too_large`) — set when status is `skipped`. */
    skipReason: text('skip_reason'),
    lastSyncedAt: timestamptz('last_synced_at'),

    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('nas_file_links_binding_path_unique').on(t.bindingId, t.relativePath),
    index('nas_file_links_file_id_idx').on(t.fileId),
  ],
);

export type NasFileLinkItem = typeof nasFileLinks.$inferSelect;
export type NewNasFileLink = typeof nasFileLinks.$inferInsert;
