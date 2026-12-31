import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

/**
 * Fork 迁移车道维护脚本（上游合并后运行）。
 *
 * 约定：`packages/database/migrations` 归上游所有；本 Fork 的迁移一律排在 journal 尾部，
 * 且 `idx` 落在 9000+ 保留区。drizzle-kit 用「最后一条 idx + 1」命名新迁移，所以 fork
 * 条目保持在队尾时，fork 自己生成的迁移会自动是 9001、9002…，不会占用上游编号。
 *
 * 运行时由 `scripts/migrateServerDB/migrationReplay.js` 按 journal 数组顺序补跑缺失条目：
 * 一条 journal 条目只要 hash 或 `when`（folderMillis）命中任一已应用行即视为已应用，
 * 未命中的条目按序执行并写入 `__drizzle_migrations`，`idx` 不参与执行判定。
 * 因此本脚本只维护「顺序 / idx 归属 / when 单调 / 快照基准」，不改任何 SQL。
 *
 * 用法：
 *   tsx scripts/fork/reconcileMigrations.ts          # 检查并修复
 *   tsx scripts/fork/reconcileMigrations.ts --check  # 只检查，需要修复时退出码 1
 */

const META_DIR = path.join(__dirname, '../../packages/database/migrations/meta');
const JOURNAL_PATH = path.join(META_DIR, '_journal.json');

/** Fork 迁移编号保留区起点。上游迁移永远在它之前。 */
const FORK_IDX_START = 9000;

/** Fork 自己拥有的表：快照里必须有，其余表必须与上游最新快照保持一致。新增 fork 表时在这里补一行。 */
const FORK_TABLES = [
  'public.deploy_resume_queue',
  'public.admin_console_settings',
  'public.nas_sources',
  'public.nas_sync_bindings',
  'public.nas_file_links',
  'public.im_callback_outbox',
];

const SNAPSHOT_FILE = /^(\d+)_snapshot\.json$/;

/**
 * Fork 迁移对**上游表**的结构增量。`FORK_TABLES` 只能覆盖 fork 自有的整表，
 * 但 CUST-010 的 `9002_device_admin_share.sql` 给 `devices` 加了两列，重建快照时
 * 必须把这份增量叠回去，否则 `db:generate` 会把它们当成“未同步的变更”。
 *
 * 这里只描述结构（列/外键/索引），SQL 仍以 `migrations/9002_*.sql`、`9007_*.sql` 为准。
 * CUST-023 的 `9007_scm_identity_admin_exempt.sql` 给 `scm_identities` 加了
 * `is_admin` 列并把账号唯一索引改成 partial（豁免管理员绑定），索引增量必须一并登记，
 * 否则重建快照会把 partial 谓词抹掉、下次 generate 重复产出这条迁移。
 */
const FORK_TABLE_DELTAS: Record<
  string,
  {
    columns?: Record<string, unknown>;
    foreignKeys?: Record<string, unknown>;
    indexes?: Record<string, unknown>;
  }
> = {
  'public.devices': {
    columns: {
      share_origin: { name: 'share_origin', type: 'text', primaryKey: false, notNull: false },
      shared_by_user_id: {
        name: 'shared_by_user_id',
        type: 'text',
        primaryKey: false,
        notNull: false,
      },
      owner_personal_device_id: {
        name: 'owner_personal_device_id',
        type: 'varchar(32)',
        primaryKey: false,
        notNull: false,
      },
    },
    foreignKeys: {
      devices_shared_by_user_id_users_id_fk: {
        name: 'devices_shared_by_user_id_users_id_fk',
        tableFrom: 'devices',
        tableTo: 'users',
        columnsFrom: ['shared_by_user_id'],
        columnsTo: ['id'],
        onDelete: 'set null',
        onUpdate: 'no action',
      },
    },
  },
  'public.scm_identities': {
    columns: {
      is_admin: {
        name: 'is_admin',
        type: 'boolean',
        primaryKey: false,
        notNull: true,
        default: false,
      },
    },
    indexes: {
      scm_identities_provider_external_user_unique: {
        name: 'scm_identities_provider_external_user_unique',
        columns: [
          { expression: 'provider', isExpression: false, asc: true, nulls: 'last' },
          { expression: 'external_user_id', isExpression: false, asc: true, nulls: 'last' },
        ],
        isUnique: true,
        where: 'not "scm_identities"."is_admin"',
        concurrently: false,
        method: 'btree',
        with: {},
      },
    },
  },
};

interface JournalEntry {
  breakpoints: boolean;
  idx: number;
  tag: string;
  version: string;
  when: number;
}

interface Journal {
  dialect: string;
  entries: JournalEntry[];
  version: string;
}

interface SnapshotMeta {
  columns?: Record<string, unknown>;
  schemas?: Record<string, unknown>;
  tables?: Record<string, unknown>;
}

interface Snapshot {
  [key: string]: unknown;
  _meta?: SnapshotMeta;
  dialect: string;
  id: string;
  prevId: string;
  tables: Record<string, unknown>;
  version: string;
}

interface SnapshotFile {
  idx: number;
  path: string;
  snapshot: Snapshot;
}

const readJournal = (): Journal => JSON.parse(readFileSync(JOURNAL_PATH, 'utf8')) as Journal;

const readSnapshots = (): SnapshotFile[] => {
  const snapshots: SnapshotFile[] = [];

  for (const file of readdirSync(META_DIR)) {
    const match = SNAPSHOT_FILE.exec(file);
    if (!match) continue;

    const filePath = path.join(META_DIR, file);
    snapshots.push({
      idx: Number(match[1]),
      path: filePath,
      snapshot: JSON.parse(readFileSync(filePath, 'utf8')) as Snapshot,
    });
  }

  return snapshots.sort((a, b) => a.idx - b.idx);
};

const padded = (idx: number) => String(idx).padStart(4, '0');

const pick = (
  source: Record<string, unknown> | undefined,
  keys: string[],
): Record<string, unknown> => {
  const picked: Record<string, unknown> = {};
  if (!source) return picked;

  for (const key of keys) {
    if (key in source) picked[key] = source[key];
  }

  return picked;
};

/** 深比较用：对象键排序，数组保持顺序。 */
const canonical = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map((item) => canonical(item));

  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    return Object.fromEntries(entries.map(([key, item]) => [key, canonical(item)]));
  }

  return value;
};

const sameJson = (a: unknown, b: unknown) =>
  JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

/** drizzle-kit 写出的 JSON 文件都以换行结尾，保持一致避免无意义 diff。 */
const writeJson = (filePath: string, value: unknown) =>
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);

const stripIds = (snapshot: Snapshot) => {
  const copy: Record<string, unknown> = { ...snapshot };
  delete copy.id;
  delete copy.prevId;
  return copy;
};

/** 以最新上游快照为底，叠加 fork 表，重建 fork 快照（id 重新生成，prevId 指向文件名排序上的前一个快照）。 */
const buildSnapshot = (upstream: Snapshot, fork: Snapshot, prevId: string): Snapshot => {
  const tables = { ...upstream.tables };
  const forkMeta = fork._meta ?? {};
  const meta: SnapshotMeta = { ...upstream._meta };

  for (const table of FORK_TABLES) {
    tables[table] = fork.tables[table];
  }

  for (const [table, delta] of Object.entries(FORK_TABLE_DELTAS)) {
    const target = tables[table] as
      | {
          columns?: Record<string, unknown>;
          foreignKeys?: Record<string, unknown>;
          indexes?: Record<string, unknown>;
        }
      | undefined;
    if (!target) continue;
    target.columns = { ...target.columns, ...delta.columns };
    target.foreignKeys = { ...target.foreignKeys, ...delta.foreignKeys };
    target.indexes = { ...target.indexes, ...delta.indexes };
  }

  if (forkMeta.tables) meta.tables = { ...meta.tables, ...pick(forkMeta.tables, FORK_TABLES) };
  if (forkMeta.columns) meta.columns = { ...meta.columns, ...pick(forkMeta.columns, FORK_TABLES) };

  return { ...upstream, id: randomUUID(), prevId, tables, _meta: meta };
};

const main = () => {
  const checkOnly = process.argv.includes('--check');
  const journal = readJournal();
  const snapshots = readSnapshots();
  const migrationsDir = path.join(META_DIR, '..');

  const fixes: string[] = [];
  const problems: string[] = [];

  // 1. 每个 journal 条目都必须有对应的 SQL 文件。
  for (const entry of journal.entries) {
    if (!existsSync(path.join(migrationsDir, `${entry.tag}.sql`))) {
      problems.push(`缺少迁移文件 ${entry.tag}.sql`);
    }
  }

  const upstream = journal.entries
    .filter((entry) => entry.idx < FORK_IDX_START)
    .sort((a, b) => a.idx - b.idx);
  const fork = journal.entries
    .filter((entry) => entry.idx >= FORK_IDX_START)
    .sort((a, b) => a.idx - b.idx);

  // 2. 上游条目必须从 0 开始连续；fork 条目 idx 必须唯一。上游碰到保留区说明约定失效。
  upstream.forEach((entry, index) => {
    if (entry.idx !== index) {
      problems.push(`上游 journal idx 不连续：第 ${index} 条是 ${entry.idx}（${entry.tag}）`);
    }
  });

  const duplicated =
    new Set(journal.entries.map((entry) => entry.idx)).size !== journal.entries.length;
  if (duplicated) problems.push('journal idx 存在重复');

  // 3. 顺序：上游在前，fork 在尾；fork 条目按 idx 升序。
  const ordered = [...upstream, ...fork];
  const orderChanged = ordered.some((entry, index) => entry.tag !== journal.entries[index]?.tag);
  let journalChanged = orderChanged;
  if (orderChanged) fixes.push('journal 顺序：上游条目在前，fork 条目排在尾部');

  // 4. when：fork 条目必须晚于全部上游条目，且彼此递增。
  //    新执行器按「已应用集合」补跑，不再依赖高水位；保留 when 单调是为了兼容旧镜像与确定性。
  let previousWhen = upstream.reduce((max, entry) => Math.max(max, entry.when), 0);
  for (const entry of fork) {
    if (entry.when <= previousWhen) {
      const nextWhen = previousWhen + 1;
      fixes.push(`journal when：${entry.tag} ${entry.when} → ${nextWhen}`);
      entry.when = nextWhen;
      journalChanged = true;
    }
    previousWhen = entry.when;
  }

  // 5. 快照基准：drizzle-kit 只拿「文件名排序最后一个」快照做 diff，
  //    即最新的 fork 快照。它必须等于「上游最新快照 + fork 表」，否则下次 generate 会重复上游变更。
  if (fork.length > 0) {
    const latestForkIdx = fork.at(-1).idx;
    const upstreamSnapshot = [...snapshots].reverse().find((item) => item.idx < FORK_IDX_START);
    const forkSnapshot = [...snapshots].reverse().find((item) => item.idx >= FORK_IDX_START);

    if (!upstreamSnapshot) {
      problems.push('找不到上游快照（可能已被 prune 清理），无法校验 fork 快照内容');
    } else if (!forkSnapshot) {
      problems.push('找不到 fork 快照，无法确定快照基准；请先用 drizzle-kit 生成 fork 迁移');
    } else {
      const missingTables = FORK_TABLES.filter((table) => !forkSnapshot.snapshot.tables[table]);
      if (missingTables.length > 0) {
        problems.push(`fork 快照缺少表定义：${missingTables.join(', ')}`);
      } else {
        const targetPath = path.join(META_DIR, `${padded(latestForkIdx)}_snapshot.json`);
        // 链约定：prevId 指向文件名排序上的前一个快照 id（与 drizzle-kit 生成新快照的行为一致）。
        const predecessor = snapshots.filter((item) => item.path !== targetPath).at(-1);
        if (!predecessor) {
          problems.push(
            `找不到 ${padded(latestForkIdx)}_snapshot.json 的前一个快照，无法确定 prevId`,
          );
        } else {
          const expectedPrevId = predecessor.snapshot.id;
          const expected = buildSnapshot(
            upstreamSnapshot.snapshot,
            forkSnapshot.snapshot,
            expectedPrevId,
          );
          const current: Snapshot | undefined = existsSync(targetPath)
            ? (JSON.parse(readFileSync(targetPath, 'utf8')) as Snapshot)
            : undefined;

          if (!current) {
            fixes.push(`快照：缺失 ${padded(latestForkIdx)}_snapshot.json，按上游快照重建`);
            if (!checkOnly) writeJson(targetPath, expected);
          } else if (!sameJson(stripIds(current), stripIds(expected))) {
            fixes.push(
              `快照：${padded(latestForkIdx)}_snapshot.json 与「上游最新快照 + fork 表」不一致，已按上游快照重建`,
            );
            if (!checkOnly) writeJson(targetPath, expected);
          } else {
            // drizzle-kit 要求所有快照的 prevId 两两不同：两个快照指向同一个
            // 父快照时它报 "pointing to a parent snapshot … which is a
            // collision" 并拒绝生成。fork 快照因此不挂在上游链上，而是按
            // 文件名顺序串成一条 fork 链（9007 → 9006，9008 → 9007…），
            // 既保证 prevId 两两不同，也让 9008 的 prevId 指向 9007 快照。
            // 运行时（drizzle-orm）只按 journal 执行，prevId 对它无语义；
            // drizzle-kit 只拿文件名排序最后一个快照做 diff。只在新上游
            // 快照落地后跑一次 reconcile 即可。
            const prevIds = new Set(
              snapshots
                .filter((item) => item.path !== targetPath)
                .map((item) => item.snapshot.prevId),
            );
            if (prevIds.has(expectedPrevId)) {
              problems.push(
                `快照：${padded(latestForkIdx)}_snapshot.json 的 prevId 与前一个快照 id 碰撞（${expectedPrevId}），请先修复 ${padded(predecessor.idx)}_snapshot.json 的 prevId 链`,
              );
            } else if (current.prevId !== expectedPrevId) {
              fixes.push(
                `快照：${padded(latestForkIdx)}_snapshot.json 的 prevId 指向前一个快照 ${padded(predecessor.idx)}_snapshot.json`,
              );
              if (!checkOnly) writeJson(targetPath, { ...current, prevId: expectedPrevId });
            }
          }
        }
      }
    }
  }

  if (problems.length > 0) {
    console.error('❌ Fork 迁移车道存在问题：');
    for (const problem of problems) console.error(`  - ${problem}`);
    process.exit(1);
  }

  if (checkOnly && fixes.length > 0) {
    console.error('❌ Fork 迁移车道需要修复（去掉 --check 或运行 bun run db:fork:reconcile）：');
    for (const fix of fixes) console.error(`  - ${fix}`);
    process.exit(1);
  }

  if (!checkOnly && fixes.length > 0) {
    if (journalChanged) writeJson(JOURNAL_PATH, { ...journal, entries: ordered });

    console.log('🔧 已修复：');
    for (const fix of fixes) console.log(`  - ${fix}`);
  }

  const upstreamRange = upstream.length > 0 ? `0–${upstream.at(-1).idx}` : '空';
  const forkRange = fork.length > 0 ? fork.map((entry) => entry.idx).join(', ') : '空';

  console.log('✅ Fork 迁移车道一致');
  console.log(`  upstream: ${upstreamRange}（${upstream.length} 条）`);
  console.log(`  fork: ${forkRange}（${fork.length} 条）`);
  console.log(`  快照基准: ${snapshots.length > 0 ? path.basename(snapshots.at(-1).path) : '无'}`);
};

main();
