// @vitest-environment node
import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { describe, expect, it } from 'vitest';

import { migrateWithAppliedSet, selectPendingMigrations } from './migrationReplay';

type AppliedRow = { created_at: number | string; hash: string };
type RecordedQuery = { params: unknown[]; sql: string };
type JournalEntry = { idx: number; tag: string; when: number };

const migrationsFolder = path.join(__dirname, '../..', 'packages/database/migrations');
const migrations = readMigrationFiles({ migrationsFolder });
const journalEntries = (
  JSON.parse(readFileSync(path.join(migrationsFolder, 'meta/_journal.json'), 'utf8')) as {
    entries: JournalEntry[];
  }
).entries;

const indexByTag = new Map(journalEntries.map((entry, index) => [entry.tag, index]));
const migrationIndexOf = (tag: string) => {
  const index = indexByTag.get(tag);
  if (index === undefined) throw new Error(`missing journal entry: ${tag}`);
  return index;
};

/** 14.51 incident facts: 0090 / 0247 were edited after release (hash mismatch, created_at match). */
const EDITED_UPSTREAM_TAGS = ['0090_enable_pg_search', '0247_flowery_falcon'];
const INCIDENT_0264_TAG = '0264_document_body_storage';

/** 9000–9006 were applied with the pre-reconcile `when`s, while their current hashes still match. */
const forkEntriesBefore9007 = journalEntries.filter(
  (entry) => entry.idx >= 9000 && entry.idx <= 9006,
);
const forkOldCreatedAt = new Map(
  forkEntriesBefore9007.map((entry, index) => [entry.tag, 1798273723069 + index]),
);

const dialect = new PgDialect();

/** Record every statement the runner sends, without touching a real database. */
const createFakeDb = (appliedRows: AppliedRow[]) => {
  const queries: RecordedQuery[] = [];
  let transactionCount = 0;

  const record = (query: SQL) => {
    const { params, sql } = dialect.sqlToQuery(query);
    queries.push({ params, sql });
  };

  const db = {
    session: {
      all: async (query: SQL) => {
        record(query);
        return appliedRows;
      },
      execute: async (query: SQL) => {
        record(query);
      },
    },
    transaction: async (
      callback: (tx: { execute: (query: SQL) => Promise<void> }) => Promise<void>,
    ) => {
      transactionCount += 1;
      await callback({
        execute: async (query: SQL) => {
          record(query);
        },
      });
    },
  };

  return { db, queries, transactionCount: () => transactionCount };
};

describe('migrationReplay', () => {
  it('replays a late-merged upstream migration below the applied created_at high-water mark (0264 incident)', async () => {
    const appliedRows: AppliedRow[] = migrations.flatMap((migration, index) => {
      const entry = journalEntries[index];

      if (entry.tag === INCIDENT_0264_TAG) return [];

      if (EDITED_UPSTREAM_TAGS.includes(entry.tag)) {
        return [
          {
            created_at: String(migration.folderMillis),
            hash: `edited-after-release:${entry.tag}`,
          },
        ];
      }

      const oldCreatedAt = forkOldCreatedAt.get(entry.tag);
      if (oldCreatedAt !== undefined) {
        return [{ created_at: String(oldCreatedAt), hash: migration.hash }];
      }

      return [{ created_at: String(migration.folderMillis), hash: migration.hash }];
    });

    const missing = migrations[migrationIndexOf(INCIDENT_0264_TAG)];
    const highWater = Math.max(...appliedRows.map((row) => Number(row.created_at)));

    expect(highWater).toBe(1798431170908);
    expect(highWater).toBeGreaterThan(missing.folderMillis);
    expect(selectPendingMigrations(migrations, appliedRows)).toEqual([missing]);

    const { db, queries, transactionCount } = createFakeDb(appliedRows);
    await expect(migrateWithAppliedSet(db, { migrationsFolder })).resolves.toEqual([missing]);
    expect(transactionCount()).toBe(1);
    expect(queries.slice(3)).toEqual([
      ...missing.sql.map((statement) => ({ params: [], sql: statement })),
      {
        params: [missing.hash, missing.folderMillis],
        sql: 'insert into "drizzle"."__drizzle_migrations" ("hash", "created_at") values ($1, $2)',
      },
    ]);
  });

  it('does not rerun fork migrations whose when was recomputed by reconcile when their hash matches', async () => {
    const appliedRows: AppliedRow[] = migrations.map((migration, index) => {
      const entry = journalEntries[index];
      const oldCreatedAt = forkOldCreatedAt.get(entry.tag);

      return oldCreatedAt === undefined
        ? { created_at: String(migration.folderMillis), hash: migration.hash }
        : { created_at: String(oldCreatedAt), hash: migration.hash };
    });

    for (const entry of forkEntriesBefore9007) {
      const migration = migrations[migrationIndexOf(entry.tag)];
      expect(migration.folderMillis).not.toBe(forkOldCreatedAt.get(entry.tag));
    }

    expect(selectPendingMigrations(migrations, appliedRows)).toEqual([]);

    const { db, queries, transactionCount } = createFakeDb(appliedRows);
    await expect(migrateWithAppliedSet(db, { migrationsFolder })).resolves.toEqual([]);
    expect(queries).toHaveLength(3);
    expect(transactionCount()).toBe(0);
  });

  it('does not rerun upstream migrations whose file was edited after release when created_at matches', async () => {
    const editedTags = new Set(EDITED_UPSTREAM_TAGS);
    const appliedRows: AppliedRow[] = migrations.map((migration, index) => {
      const entry = journalEntries[index];

      return editedTags.has(entry.tag)
        ? {
            created_at: String(migration.folderMillis),
            hash: `edited-after-release:${entry.tag}`,
          }
        : { created_at: String(migration.folderMillis), hash: migration.hash };
    });

    for (const tag of EDITED_UPSTREAM_TAGS) {
      const index = migrationIndexOf(tag);
      const migration = migrations[index];
      const row = appliedRows[index];

      expect(row.created_at).toBe(String(migration.folderMillis));
      expect(row.hash).not.toBe(migration.hash);
    }

    expect(selectPendingMigrations(migrations, appliedRows)).toEqual([]);

    const { db, queries, transactionCount } = createFakeDb(appliedRows);
    await expect(migrateWithAppliedSet(db, { migrationsFolder })).resolves.toEqual([]);
    expect(queries).toHaveLength(3);
    expect(transactionCount()).toBe(0);
  });

  it('applies every journal entry in order and records each migration on an empty database', async () => {
    const { db, queries, transactionCount } = createFakeDb([]);

    const pending = await migrateWithAppliedSet(db, { migrationsFolder });

    expect(pending).toHaveLength(migrations.length);
    expect(pending.map((migration) => migration.folderMillis)).toEqual(
      journalEntries.map((entry) => entry.when),
    );
    expect(transactionCount()).toBe(1);
    expect(queries[0]).toEqual({ params: [], sql: 'CREATE SCHEMA IF NOT EXISTS "drizzle"' });
    expect(queries[1]?.sql).toContain(
      'CREATE TABLE IF NOT EXISTS "drizzle"."__drizzle_migrations"',
    );
    expect(queries[2]).toEqual({
      params: [],
      sql: 'select hash, created_at from "drizzle"."__drizzle_migrations"',
    });

    expect(queries.slice(3)).toEqual(
      migrations.flatMap((migration) => [
        ...migration.sql.map((statement) => ({ params: [], sql: statement })),
        {
          params: [migration.hash, migration.folderMillis],
          sql: 'insert into "drizzle"."__drizzle_migrations" ("hash", "created_at") values ($1, $2)',
        },
      ]),
    );
  });
});
