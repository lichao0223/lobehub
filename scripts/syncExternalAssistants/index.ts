/**
 * 手工触发一次御风数字助理同步（CUST-029）。
 *
 * SSO 登录会自动触发，但验收 / 排障时需要能单独跑一次：这个脚本接收本地用户 id 与
 * 对端用户 id，直接调 `syncExternalAssistants` 并打印逐助理结果。
 *
 * 用法（在仓库根目录，必须 `--key=value` 形式）：
 *   bun scripts/syncExternalAssistants/index.ts --user-id=<localUserId> --external-user-id=<platformUserId>
 *
 * 用 `bun` 而不是 `tsx`：`packages/agent-templates` 里有 `import './AGENTS.md'`，`tsx`
 * 会把它当 JS 解析而报 `SyntaxError`（仓库基线问题，与本脚本无关）。
 *
 * 常用参数：
 *   --user-id          本地 LobeHub 用户 id（必填）
 *   --external-user-id 御风平台的用户 id（必填；赵辉是 30505607882985485e17）
 *   --email            按邮箱查本地用户 id，替代 --user-id
 *   --dry-run          只拉列表并打印将要做什么，不写库
 *   --verbose         打开 debug 日志（DEBUG=lobe-chat:service:external-assistant）
 *
 * 环境：`DATABASE_URL`、`TELLHOW_GATEWAY_URL`，以及 S3（`S3_ENDPOINT` / `S3_BUCKET` /
 * `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` / `S3_REGION`）——技能包与资源要落到对象存储。
 * 与部署的服务器保持同一份配置，否则 `zip_file_hash` 会指向不存在的对象。
 *
 * 退出码：0 = 同步完成（含「对端不可用、本地未动」的失败安全结果，会打印原因）；
 * 1 = 参数或环境错误。
 */
import type { LobeChatDatabase } from '@lobechat/database';
import * as schemaModule from '@lobechat/database/schemas';
import * as dotenv from 'dotenv';
import dotenvExpand from 'dotenv-expand';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';

import { fetchUserAssistants, syncExternalAssistants } from '@/server/services/externalAssistant';

const env = process.env.NODE_ENV || 'development';
dotenvExpand.expand(dotenv.config());
dotenvExpand.expand(dotenv.config({ override: true, path: `.env.${env}` }));
dotenvExpand.expand(dotenv.config({ override: true, path: `.env.${env}.local` }));

const parseFlag = (name: string) => {
  const prefix = `--${name}=`;
  const hit = process.argv.find((arg) => arg.startsWith(prefix));

  return hit ? hit.slice(prefix.length) : undefined;
};

const hasFlag = (name: string) => process.argv.includes(`--${name}`);

const fail = (message: string): never => {
  console.error(`❌ ${message}`);
  process.exit(1);
};

/** 窄化一个必填值：缺了就直接退出，后续代码无需再判 undefined。 */
const mustHave = (name: string, value: string | undefined): string =>
  value?.trim() ? value : fail(`${name} is not set`);

const main = async () => {
  const dryRun = hasFlag('dry-run');
  const email = parseFlag('email');
  const explicitUserId = parseFlag('user-id');
  const externalUserId = mustHave('external-user-id', parseFlag('external-user-id'));

  if (!explicitUserId && !email) fail('Missing --user-id=<localUserId> or --email=<address>');

  const gatewayUrl = mustHave('TELLHOW_GATEWAY_URL', process.env.TELLHOW_GATEWAY_URL);
  const databaseUrl = mustHave('DATABASE_URL', process.env.DATABASE_URL);

  if (hasFlag('verbose')) process.env.DEBUG ||= 'lobe-chat:service:external-assistant';

  const pool = new pg.Pool({ connectionString: databaseUrl });
  const db = drizzle(pool, { schema: schemaModule }) as unknown as LobeChatDatabase;

  try {
    const userId =
      explicitUserId ??
      (await resolveUserIdByEmail(db, email!)) ??
      fail(`No user found for email ${email}`);

    console.log(JSON.stringify({ dryRun, externalUserId, gateway: gatewayUrl, userId }, null, 2));

    if (dryRun) {
      const list = await fetchUserAssistants(externalUserId, { baseUrl: gatewayUrl });

      if (!list.ok) {
        console.error(`\n❌ 对端不可用，本地数据保持原样：${list.reason}`);
        return;
      }

      console.log(`\n对端返回 ${list.assistants.length} 个助理：`);
      for (const assistant of list.assistants) {
        const mcpCount = assistant.tools.length;
        const mcpNames = assistant.tools.map((tool) => tool.name).join(', ');
        console.log(
          `  - ${assistant.name} (${assistant.id}) skills=${assistant.skills.length} mcp=${mcpCount} enabled=${assistant.enabled}` +
            (mcpCount > 0 ? `\n      mcp: ${mcpNames}` : ''),
        );
      }
      console.log('\n(dry-run：未写库。去掉 --dry-run 才会真正同步。)');
      return;
    }

    const started = Date.now();
    // 脚本允许临时指向另一套网关（验收 / 排障），所以把地址显式传下去，而不是依赖
    // 导入期固化的进程级常量。
    process.env.TELLHOW_GATEWAY_URL = gatewayUrl;
    const summary = await syncExternalAssistants({ externalUserId, userId }, { db });
    const elapsedMs = Date.now() - started;

    console.log(
      `\nstatus=${summary.status} created=${summary.created} updated=${summary.updated} deleted=${summary.deleted}` +
        (summary.error ? ` error=${summary.error}` : ''),
    );
    console.log(`elapsed=${elapsedMs}ms\n`);

    for (const outcome of summary.outcomes) {
      const parts = [`${outcome.action.padEnd(15)}`, outcome.name ?? outcome.externalAssistantId];
      if (outcome.skills)
        parts.push(
          `skills(created=${outcome.skills.created} updated=${outcome.skills.updated} failed=${outcome.skills.failed})`,
        );
      if (outcome.connectors)
        parts.push(
          `connectors(created=${outcome.connectors.created} updated=${outcome.connectors.updated} deleted=${outcome.connectors.deleted})`,
        );
      if (outcome.reason) parts.push(`reason=${outcome.reason}`);
      console.log(`  ${parts.join('  ')}`);
    }

    if (summary.status === 'failed') {
      console.error('\n⚠️  对端不可用：本地 agent 与技能一条都没动（失败安全）。');
    }
  } finally {
    await pool.end();
  }
};

/** 按邮箱找本地用户 id（`users.email`）。 */
const resolveUserIdByEmail = async (
  db: LobeChatDatabase,
  email: string,
): Promise<string | undefined> => {
  const { eq } = await import('drizzle-orm');
  const [row] = await db
    .select({ id: schemaModule.users.id })
    .from(schemaModule.users)
    .where(eq(schemaModule.users.email, email))
    .limit(1);

  return row?.id;
};

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
