// @vitest-environment node
import type { LobeChatDatabase } from '@lobechat/database';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// `import type` + `typeof` 都在编译期被擦除，不会把被测模块提前求值（它们会在导入期读 env）。
import type * as AgentMirrorNamespace from './agentMirror';
import type * as ServiceNamespace from './index';

type AgentMirrorModule = typeof AgentMirrorNamespace;
type ServiceModule = typeof ServiceNamespace;

/**
 * 真实环境端到端验证（CUST-029）：真网关 + 真 Postgres + 真对象存储。
 *
 * 默认跳过：它会在目标库里真的写入 agent 与技能，CI 不该跑。手工执行：
 *
 *   EXTERNAL_ASSISTANT_E2E=1 \
 *   EXTERNAL_ASSISTANT_E2E_USER=user_ext_sync_e2e \
 *   EXTERNAL_ASSISTANT_E2E_DATABASE_URL=postgresql://<user>:<pwd>@localhost:5432/ext_sync_e2e \
 *   bunx vitest run --project server apps/server/src/services/externalAssistant/externalAssistant.e2e.test.ts
 *
 * 目标库必须已经跑过 `scripts/migrateServerDB`（`agent_skills` 的 `owner_agent_id` /
 * `latest_version` / `agent_skill_versions` 是这个功能依赖的 schema），且库里存在
 * `EXTERNAL_ASSISTANT_E2E_USER` 这个用户。
 *
 * 对端用户默认取赵辉的 `30505607882985485e17`（实测 2 个助理 / 26 个技能）。
 */
const ENABLED = process.env.EXTERNAL_ASSISTANT_E2E === '1';
const EXTERNAL_USER_ID = process.env.EXTERNAL_ASSISTANT_E2E_EXTERNAL_USER ?? '30505607882985485e17';
const LOCAL_USER_ID = process.env.EXTERNAL_ASSISTANT_E2E_USER ?? '';
const DATABASE_URL = process.env.EXTERNAL_ASSISTANT_E2E_DATABASE_URL ?? '';

let pool: pg.Pool | undefined;
let db: LobeChatDatabase;
let service: ServiceModule;
let agentMirror: AgentMirrorModule;

describe.skipIf(!ENABLED || !LOCAL_USER_ID || !DATABASE_URL)(
  'external assistant sync — real gateway + real DB',
  () => {
    beforeAll(async () => {
      // env 必须在 import 任何读 `process.env.*` 的模块之前注入（`fileEnv` 是导入期求值）。
      const dotenv = await import('dotenv');
      const dotenvExpand = (await import('dotenv-expand')).default;
      dotenvExpand.expand(dotenv.config({ path: '/root/lobehub/.env' }));

      process.env.TELLHOW_GATEWAY_URL ||= 'http://192.168.63.22:9999';
      process.env.DATABASE_URL = DATABASE_URL;

      // `/root/lobehub/.env` 的 `S3_INTERNAL_ENDPOINT` 指向 docker 服务名 `rustfs`，
      // 在宿主机上不可解析；同一个桶在 `S3_ENDPOINT` 上是可达的。这里只在测试进程
      // 里把这个内部端点对齐到外部端点，不改仓库配置。
      if (process.env.S3_ENDPOINT) process.env.S3_INTERNAL_ENDPOINT = process.env.S3_ENDPOINT;

      agentMirror = await import('./agentMirror');
      service = await import('./index');
      const schemaModule = await import('@lobechat/database/schemas');

      pool = new pg.Pool({ connectionString: DATABASE_URL });
      db = drizzle(pool, { schema: schemaModule }) as unknown as LobeChatDatabase;
    }, 60_000);

    afterAll(async () => {
      await pool?.end();
    });

    it('syncs the platform assistants and their skills, then is idempotent', async () => {
      // 先把本用户的镜像清空：用例验证的是「从零开始的一次完整同步」，不能依赖
      // 目标库里上一次运行留下的状态。
      for (const row of await agentMirror.listLocalExternalAgents(db, LOCAL_USER_ID)) {
        await agentMirror.deleteExternalAgent(db, LOCAL_USER_ID, row.id);
      }
      expect(await agentMirror.listLocalExternalAgents(db, LOCAL_USER_ID)).toHaveLength(0);

      const first = await service.syncExternalAssistants(
        { externalUserId: EXTERNAL_USER_ID, userId: LOCAL_USER_ID },
        { db },
      );

      // 诊断输出：每个助理做了什么、失败原因是什么，验收时直接贴这段。
      console.log('[e2e] first sync:', JSON.stringify(first, null, 2));

      expect(first.status).toBe('synced');
      expect(first.error).toBeUndefined();
      expect(first.outcomes).toHaveLength(2);
      for (const outcome of first.outcomes) {
        expect(outcome.action).toBe('created');
        // 技能必须真的写成功（失败会挂在 reason 上）。
        expect(outcome.reason).toBeUndefined();
        expect(outcome.skills?.failed).toBe(0);
      }

      // 技能数：项目文档助理 10 个、代码开发助理 16 个（对端实测）。
      expect(first.outcomes[0].skills?.created).toBe(10);
      expect(first.outcomes[1].skills?.created).toBe(16);

      // 每个助理都应带上「外部来源 + 助理 id + 技能指纹」。
      const locals = await agentMirror.listLocalExternalAgents(db, LOCAL_USER_ID);
      expect(locals).toHaveLength(2);

      for (const row of locals) {
        expect(row.metadata?.externalSource).toBe('tellhow');
        expect(typeof row.metadata?.externalAssistantId).toBe('string');
        expect(typeof row.metadata?.skillsFingerprint).toBe('string');
        expect(row.metadata?.skillsFingerprint).not.toBe('');
      }

      // 技能是 agent 自有技能：ownerAgentId 指向该 agent，名字取 manifest.name。
      const { AgentSkillRegistryModel } = await import('@/database/models/agentSkillRegistry');
      const registry = new AgentSkillRegistryModel(db, LOCAL_USER_ID);
      const skillCounts: Record<string, number> = {};
      for (const row of locals) {
        const owned = await registry.listOwned(row.id);
        expect(owned.length).toBeGreaterThan(0);
        for (const skill of owned) {
          expect(skill.ownerAgentId).toBe(row.id);
          // 幂等键是 manifest.name：行名与 manifest 名一致。
          expect(skill.name).toBe(skill.manifest.name);
          // 目录名与 name 不一致的对端技能，库里存的是 name（不是目录名）。
          expect(skill.name).not.toBe('architecture-diagram');
          expect(skill.name).not.toBe('tfs-create-task');
          expect(skill.name).not.toBe('generate-ppt');
        }
        skillCounts[row.externalAssistantId] = owned.length;
      }
      expect(Object.values(skillCounts).sort((a, b) => a - b)).toEqual([10, 16]);

      // 中文名技能确实以中文名落库（architecture-diagram → 架构图生成器）。
      const architecture = await registry.findOwned(
        locals.find((row) => row.externalAssistantId === 'bfda13713d20461aa76cf0a0b1224267')!.id,
        { name: '架构图生成器' },
      );
      expect(architecture).toBeDefined();

      // 第二次同步：不新建任何 agent / 技能，且不重新解析技能包（指纹命中）。
      const second = await service.syncExternalAssistants(
        { externalUserId: EXTERNAL_USER_ID, userId: LOCAL_USER_ID },
        { db },
      );

      console.log('[e2e] second sync:', JSON.stringify(second, null, 2));

      expect(second.status).toBe('synced');
      expect(second.created).toBe(0);
      expect(second.deleted).toBe(0);
      expect(second.updated).toBe(2);

      const afterSecond = await agentMirror.listLocalExternalAgents(db, LOCAL_USER_ID);
      expect(afterSecond).toHaveLength(2);

      const skillCountsAfter: Record<string, number> = {};
      for (const row of afterSecond) {
        skillCountsAfter[row.externalAssistantId] = (await registry.listOwned(row.id)).length;
      }
      expect(skillCountsAfter).toEqual(skillCounts);
    }, 240_000);

    it('a failing platform lookup never deletes the local mirror (§3.4)', async () => {
      const before = await agentMirror.listLocalExternalAgents(db, LOCAL_USER_ID);
      // 依赖上一个用例写入的镜像；单独跑本用例时先同步一次。
      if (before.length === 0) {
        await service.syncExternalAssistants(
          { externalUserId: EXTERNAL_USER_ID, userId: LOCAL_USER_ID },
          { db },
        );
      }
      const baseline = await agentMirror.listLocalExternalAgents(db, LOCAL_USER_ID);
      expect(baseline.length).toBeGreaterThan(0);

      // 指向一个不可达网关：模拟对端 404 / 超时。重试 3 次后仍然失败。
      const summary = await service.syncExternalAssistants(
        { externalUserId: EXTERNAL_USER_ID, userId: LOCAL_USER_ID },
        {
          db,
          fetchList: (externalUserId) =>
            service.fetchUserAssistants(externalUserId, {
              baseUrl: 'http://127.0.0.1:1',
              retries: 0,
              timeoutMs: 500,
            }),
        },
      );

      console.log('[e2e] failing sync:', JSON.stringify(summary, null, 2));

      expect(summary.status).toBe('failed');
      expect(summary.deleted).toBe(0);
      expect(summary.outcomes).toHaveLength(0);

      // 本地 agent 与技能一条都没动。
      const after = await agentMirror.listLocalExternalAgents(db, LOCAL_USER_ID);
      expect(after.map((row) => row.id).sort()).toEqual(baseline.map((row) => row.id).sort());

      const { AgentSkillRegistryModel } = await import('@/database/models/agentSkillRegistry');
      const registry = new AgentSkillRegistryModel(db, LOCAL_USER_ID);
      for (const row of after) {
        expect((await registry.listOwned(row.id)).length).toBeGreaterThan(0);
      }
    }, 120_000);

    it('the platform returns an empty list for an unknown user — that is a real empty, not an error', async () => {
      // 记录对端真实契约：未知用户返回 `data: []` 而不是 404。这种情况按「对端为空」
      // 处理（会删本地），与「对端不可用」（不删）是两条不同的路径。
      const result = await service.fetchUserAssistants('this-user-does-not-exist-on-platform');

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.assistants).toEqual([]);
    }, 60_000);
  },
);
