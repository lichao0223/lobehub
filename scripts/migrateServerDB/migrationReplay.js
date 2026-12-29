/**
 * Fork migration runner: replays every journal entry that is not yet recorded in
 * `drizzle.__drizzle_migrations`, instead of only running entries newer than the
 * highest `created_at`.
 *
 * Drizzle's own PG migrator (0.45.4) compares `when` with the single latest
 * `created_at`. A fork migration applied earlier (large `created_at`) then makes a
 * later-merged upstream migration with an older `when` (e.g. 0264) permanently
 * invisible. Here an entry counts as applied when EITHER its hash matches an applied
 * row (survives reconcile rewriting `when`) OR its `folderMillis` matches an applied
 * `created_at` (survives upstream editing a released migration file). Everything not
 * matched is executed in journal order inside one transaction.
 *
 * Plain CommonJS because the Docker image requires it beside `docker.cjs` without
 * bundling.
 */
const { sql } = require('drizzle-orm');
const { readMigrationFiles } = require('drizzle-orm/migrator');

const MIGRATIONS_SCHEMA = 'drizzle';
const MIGRATIONS_TABLE = '__drizzle_migrations';

const isMigrationApplied = (migration, applied) =>
  applied.hashes.has(migration.hash) || applied.createdAt.has(Number(migration.folderMillis));

/**
 * @param {{ hash: string, folderMillis: number, sql: string[] }[]} migrations
 * @param {{ hash: string, created_at: number | string }[]} appliedRows
 */
const selectPendingMigrations = (migrations, appliedRows) => {
  const applied = {
    hashes: new Set(appliedRows.map((row) => row.hash)),
    createdAt: new Set(appliedRows.map((row) => Number(row.created_at))),
  };

  return migrations.filter((migration) => !isMigrationApplied(migration, applied));
};

/**
 * @param {{ session: { execute: Function, all: Function }, transaction: Function }} db
 * @param {{ migrationsFolder: string }} config
 */
const migrateWithAppliedSet = async (db, { migrationsFolder }) => {
  const migrations = readMigrationFiles({ migrationsFolder });
  const { session } = db;

  await session.execute(sql`CREATE SCHEMA IF NOT EXISTS ${sql.identifier(MIGRATIONS_SCHEMA)}`);
  await session.execute(sql`
    CREATE TABLE IF NOT EXISTS ${sql.identifier(MIGRATIONS_SCHEMA)}.${sql.identifier(MIGRATIONS_TABLE)} (
      id SERIAL PRIMARY KEY,
      hash text NOT NULL,
      created_at bigint
    )
  `);

  const appliedRows = await session.all(
    sql`select hash, created_at from ${sql.identifier(MIGRATIONS_SCHEMA)}.${sql.identifier(MIGRATIONS_TABLE)}`,
  );
  const pending = selectPendingMigrations(migrations, appliedRows);

  if (pending.length === 0) return pending;

  await db.transaction(async (tx) => {
    for (const migration of pending) {
      for (const statement of migration.sql) {
        await tx.execute(sql.raw(statement));
      }
      await tx.execute(
        sql`insert into ${sql.identifier(MIGRATIONS_SCHEMA)}.${sql.identifier(MIGRATIONS_TABLE)} ("hash", "created_at") values (${migration.hash}, ${migration.folderMillis})`,
      );
    }
  });

  return pending;
};

module.exports = {
  MIGRATIONS_SCHEMA,
  MIGRATIONS_TABLE,
  migrateWithAppliedSet,
  selectPendingMigrations,
};
