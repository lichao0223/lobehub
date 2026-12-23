// @vitest-environment node
import type { LobeChatDatabase } from '@lobechat/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { mirrorAssistantConnectors } from './connectorMirror';
import { syncExternalAssistants, type SyncExternalAssistantsDeps } from './index';
import { EXTERNAL_AGENT_META_KEYS, EXTERNAL_AGENT_SOURCE } from './types';

const db = {} as LobeChatDatabase;

const assistant = (
  id: string,
  name: string,
  skills: { id: string; name: string }[] = [],
  tools: {
    allowedTools: string[];
    endpoint: string;
    id: string;
    name: string;
    requestHeaders?: Record<string, string>;
  }[] = [],
) => ({
  constraints: "'越权'",
  description: `${name} 的描述`,
  enabled: true,
  id,
  name,
  personality: `${name} 的人格`,
  skills,
  // 归一化后的 tool 一定带 requestHeaders（缺省 `{}`）
  tools: tools.map((tool) => ({ requestHeaders: {}, ...tool })),
});

/**
 * agent 侧的桩：把「本地已有哪些外部行」放在内存 Map 里，记录每次写与删。
 *
 * 这样断言的正是失败安全的核心语义——对端异常时 `delete` / `update` 一次都不该被调用。
 */
const createAgentStore = (initial: { externalAssistantId: string; id: string }[] = []) => {
  const rows = new Map(
    initial.map((row) => [row.id, { ...row, metadata: {} as Record<string, unknown> }]),
  );

  return {
    create: vi.fn(async (_db: LobeChatDatabase, _userId: string, remote: { id: string }) => {
      const id = `local-${remote.id}`;
      rows.set(id, { externalAssistantId: remote.id, id, metadata: {} });

      return id;
    }),
    delete: vi.fn(async (_db: LobeChatDatabase, _userId: string, agentId: string) => {
      rows.delete(agentId);
    }),
    list: vi.fn(async () =>
      [...rows.values()].map((row) => ({
        externalAssistantId: row.externalAssistantId,
        id: row.id,
        metadata: row.metadata,
      })),
    ),
    readMetadata: vi.fn(async (_db: LobeChatDatabase, _userId: string, agentId: string) => {
      const row = rows.get(agentId);
      if (!row) return undefined;

      return row.metadata;
    }),
    rows,
    update: vi.fn(async (_db: LobeChatDatabase, _userId: string, agentId: string) => {
      if (!rows.has(agentId)) throw new Error(`missing agent ${agentId}`);
    }),
    writeMetadata: vi.fn(
      async (
        _db: LobeChatDatabase,
        _userId: string,
        agentId: string,
        patch: Record<string, unknown>,
      ) => {
        const row = rows.get(agentId);
        if (row) row.metadata = { ...row.metadata, ...patch };
      },
    ),
  };
};

const mirrorSkills = vi.fn(async () => ({ created: 2, failed: 0, updated: 0 }));
const fetchSkillsZip = vi.fn(async () => ({ buffer: Buffer.from('zip'), ok: true as const }));
const mirrorConnectors = vi.fn<typeof mirrorAssistantConnectors>(async () => ({
  created: 0,
  deleted: 0,
  updated: 0,
}));

beforeEach(() => {
  mirrorSkills.mockClear();
  fetchSkillsZip.mockClear();
  // 恢复默认实现：单个用例的 mockImplementation / mockResolvedValueOnce 不外泄。
  mirrorConnectors.mockReset();
  mirrorConnectors.mockResolvedValue({ created: 0, deleted: 0, updated: 0 });
});

describe('syncExternalAssistants — 失败安全（§3.4）', () => {
  const local = createAgentStore([
    { externalAssistantId: 'remote-a', id: 'local-a' },
    { externalAssistantId: 'remote-b', id: 'local-b' },
  ]);

  it('对端 404 → 本地不删、不改，摘要标记 failed', async () => {
    const agents = createAgentStore([...local.rows.values()]);
    const summary = await syncExternalAssistants(
      { externalUserId: 'u1', userId: 'user-1' },
      {
        agents,
        db,
        fetchList: async () => ({ ok: false, reason: 'HTTP 404 on ...' }),
        fetchSkillsZip,
        mirrorSkills,
        mirrorConnectors,
      },
    );

    expect(summary.status).toBe('failed');
    expect(summary.error).toContain('404');
    expect(summary.deleted).toBe(0);

    // 关键断言：一行都不许动。
    expect(agents.delete).not.toHaveBeenCalled();
    expect(agents.update).not.toHaveBeenCalled();
    expect(agents.create).not.toHaveBeenCalled();
    expect(agents.rows.size).toBe(2);
    expect(fetchSkillsZip).not.toHaveBeenCalled();
    expect(mirrorSkills).not.toHaveBeenCalled();
    // 失败安全：connector 镜像一次都没调用（零写零删）。
    expect(mirrorConnectors).not.toHaveBeenCalled();
  });

  it('对端超时 → 本地不删、不改', async () => {
    const agents = createAgentStore([...local.rows.values()]);
    const summary = await syncExternalAssistants(
      { externalUserId: 'u1', userId: 'user-1' },
      {
        agents,
        db,
        fetchList: async () => ({ ok: false, reason: 'timeout: aborted' }),
        fetchSkillsZip,
        mirrorSkills,
        mirrorConnectors,
      },
    );

    expect(summary.status).toBe('failed');
    expect(agents.delete).not.toHaveBeenCalled();
    expect(agents.rows.size).toBe(2);
  });

  it('对端 code !== 0 → 本地不删、不改', async () => {
    const agents = createAgentStore([...local.rows.values()]);
    const summary = await syncExternalAssistants(
      { externalUserId: 'u1', userId: 'user-1' },
      {
        agents,
        db,
        fetchList: async () => ({ ok: false, reason: 'unexpected code: 500' }),
        fetchSkillsZip,
        mirrorSkills,
        mirrorConnectors,
      },
    );

    expect(summary.status).toBe('failed');
    expect(agents.delete).not.toHaveBeenCalled();
  });

  it('技能 ZIP 下载失败时 agent 照常覆盖，技能只跳过该助理', async () => {
    const agents = createAgentStore([...local.rows.values()]);
    const summary = await syncExternalAssistants(
      { externalUserId: 'u1', userId: 'user-1' },
      {
        agents,
        db,
        fetchList: async () => ({
          assistants: [assistant('remote-a', '项目文档助理', [{ id: 's', name: 'x' }])],
          ok: true,
        }),
        fetchSkillsZip: async () => ({ ok: false, reason: 'HTTP 500' }),
        mirrorSkills,
        mirrorConnectors,
      },
    );

    expect(summary.status).toBe('synced');
    expect(summary.updated).toBe(1);
    expect(agents.update).toHaveBeenCalledTimes(1);
    expect(mirrorSkills).not.toHaveBeenCalled();
    // 技能失败不能连带删除这个助理。
    expect(agents.delete).not.toHaveBeenCalledWith(db, 'user-1', 'local-a', undefined);
    expect(summary.outcomes[0].reason).toContain('skills skipped');
  });
});

describe('syncExternalAssistants — 覆盖三态（§3.3）', () => {
  it('200 + code 0 → 建 / 覆盖 / 删三态都执行', async () => {
    const agents = createAgentStore([
      { externalAssistantId: 'remote-a', id: 'local-a' },
      { externalAssistantId: 'gone', id: 'local-gone' },
    ]);

    const summary = await syncExternalAssistants(
      { externalUserId: 'u1', userId: 'user-1' },
      {
        agents,
        db,
        fetchList: async () => ({
          assistants: [
            assistant('remote-a', '项目文档助理', [{ id: 's1', name: 'a' }]),
            assistant('remote-new', '代码开发助理', [{ id: 's2', name: 'b' }]),
          ],
          ok: true,
        }),
        fetchSkillsZip,
        mirrorSkills,
        mirrorConnectors,
      },
    );

    expect(summary.status).toBe('synced');
    expect(summary.updated).toBe(1);
    expect(summary.created).toBe(1);
    expect(summary.deleted).toBe(1);

    // 覆盖的是同一个本地行，不是新建。
    expect(agents.update).toHaveBeenCalledWith(
      db,
      'user-1',
      'local-a',
      expect.objectContaining({ id: 'remote-a' }),
      expect.any(String),
      undefined,
    );
    expect(agents.delete).toHaveBeenCalledTimes(1);
    expect(agents.delete).toHaveBeenCalledWith(db, 'user-1', 'local-gone', undefined);
    expect(agents.rows.has('local-gone')).toBe(false);
    expect(agents.rows.has('local-a')).toBe(true);
  });

  it('对端返回空数组时删掉全部外部助理（这是真实的对端为空）', async () => {
    const agents = createAgentStore([{ externalAssistantId: 'remote-a', id: 'local-a' }]);

    const summary = await syncExternalAssistants(
      { externalUserId: 'u1', userId: 'user-1' },
      {
        agents,
        db,
        fetchList: async () => ({ assistants: [], ok: true }),
        fetchSkillsZip,
        mirrorSkills,
        mirrorConnectors,
      },
    );

    expect(summary.status).toBe('synced');
    expect(summary.deleted).toBe(1);
    expect(agents.rows.size).toBe(0);
  });

  it('写进 agent 的 metadata 带外部来源与助理 id', async () => {
    const agents = createAgentStore();
    const remote = assistant('remote-a', '项目文档助理');

    await syncExternalAssistants(
      { externalUserId: 'u1', userId: 'user-1' },
      {
        agents,
        db,
        fetchList: async () => ({ assistants: [remote], ok: true }),
        fetchSkillsZip,
        mirrorSkills,
        mirrorConnectors,
      },
    );

    // createExternalAgent 是真实实现（未被注入覆盖），所以这里只校验传参形状：
    // 注入的 create 收到的 remote 助理带 id / name / personality。
    expect(agents.create).toHaveBeenCalledWith(
      db,
      'user-1',
      expect.objectContaining({ id: 'remote-a', name: '项目文档助理' }),
      expect.any(String),
      undefined,
    );
    expect(EXTERNAL_AGENT_SOURCE).toBe('tellhow');
  });
});

describe('syncExternalAssistants — 技能指纹（§5.2）', () => {
  it('首次同步下载 ZIP 并记下指纹', async () => {
    const agents = createAgentStore();
    const remote = assistant('remote-a', '项目文档助理', [{ id: 's1', name: 'a' }]);

    await syncExternalAssistants(
      { externalUserId: 'u1', userId: 'user-1' },
      {
        agents,
        db,
        fetchList: async () => ({ assistants: [remote], ok: true }),
        fetchSkillsZip,
        mirrorSkills,
        mirrorConnectors,
      },
    );

    expect(fetchSkillsZip).toHaveBeenCalledWith('remote-a');
    expect(mirrorSkills).toHaveBeenCalledTimes(1);
    expect(agents.writeMetadata).toHaveBeenCalledWith(
      db,
      'user-1',
      'local-remote-a',
      { [EXTERNAL_AGENT_META_KEYS.skillsFingerprint]: 's1:a' },
      undefined,
    );
  });

  it('指纹没变时不重新下载 ZIP', async () => {
    const agents = createAgentStore();
    const remote = assistant('remote-a', '项目文档助理', [{ id: 's1', name: 'a' }]);
    const deps: SyncExternalAssistantsDeps = {
      agents,
      db,
      fetchList: async () => ({ assistants: [remote], ok: true }),
      fetchSkillsZip,
      mirrorSkills,
      mirrorConnectors,
    };

    await syncExternalAssistants({ externalUserId: 'u1', userId: 'user-1' }, deps);
    expect(fetchSkillsZip).toHaveBeenCalledTimes(1);

    fetchSkillsZip.mockClear();
    mirrorSkills.mockClear();

    // 第二次：同名同 id 的技能集 → 指纹一致 → 跳过下载。
    await syncExternalAssistants({ externalUserId: 'u1', userId: 'user-1' }, deps);
    expect(fetchSkillsZip).not.toHaveBeenCalled();
    expect(mirrorSkills).not.toHaveBeenCalled();
  });

  it('技能集变化（改名）时重新下载', async () => {
    const agents = createAgentStore();
    const first = assistant('remote-a', '项目文档助理', [{ id: 's1', name: 'a' }]);

    await syncExternalAssistants(
      { externalUserId: 'u1', userId: 'user-1' },
      {
        agents,
        db,
        fetchList: async () => ({ assistants: [first], ok: true }),
        fetchSkillsZip,
        mirrorSkills,
        mirrorConnectors,
      },
    );

    fetchSkillsZip.mockClear();

    const renamed = assistant('remote-a', '项目文档助理', [{ id: 's1', name: 'a-renamed' }]);
    await syncExternalAssistants(
      { externalUserId: 'u1', userId: 'user-1' },
      {
        agents,
        db,
        fetchList: async () => ({ assistants: [renamed], ok: true }),
        fetchSkillsZip,
        mirrorSkills,
        mirrorConnectors,
      },
    );

    expect(fetchSkillsZip).toHaveBeenCalledTimes(1);
  });
});

describe('syncExternalAssistants — MCP 镜像（§5.1）', () => {
  it('mirrorAssistantConnectors 的计数写进 outcome.connectors', async () => {
    const agents = createAgentStore();
    const remote = assistant(
      'remote-a',
      '项目文档助理',
      [],
      [
        {
          allowedTools: ['list_events'],
          endpoint: 'https://example.com/mcp',
          id: 'tool-1',
          name: '历史上的今天',
        },
      ],
    );
    mirrorConnectors.mockResolvedValueOnce({ created: 1, deleted: 0, updated: 0 });

    const summary = await syncExternalAssistants(
      { externalUserId: 'u1', userId: 'user-1' },
      {
        agents,
        db,
        fetchList: async () => ({ assistants: [remote], ok: true }),
        fetchSkillsZip,
        mirrorConnectors,
        mirrorSkills,
      },
    );

    expect(summary.status).toBe('synced');
    expect(mirrorConnectors).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: 'local-remote-a',
        externalAssistantId: 'remote-a',
        userId: 'user-1',
      }),
      undefined,
    );
    expect(summary.outcomes[0].connectors).toEqual({ created: 1, deleted: 0, updated: 0 });
    expect(summary.outcomes[0].reason).toBeUndefined();
  });

  it('单个助理 connector 抛错 → 该助理 agent 仍 created/updated 且带 reason，其它助理照常', async () => {
    const agents = createAgentStore();
    const remoteA = assistant('remote-a', '项目文档助理');
    const remoteB = assistant('remote-b', '代码开发助理');
    mirrorConnectors.mockImplementation(async ({ externalAssistantId }) => {
      if (externalAssistantId === 'remote-a') throw new Error('gateway down');

      return { created: 1, deleted: 0, updated: 0 };
    });

    const summary = await syncExternalAssistants(
      { externalUserId: 'u1', userId: 'user-1' },
      {
        agents,
        db,
        fetchList: async () => ({ assistants: [remoteA, remoteB], ok: true }),
        fetchSkillsZip,
        mirrorConnectors,
        mirrorSkills,
      },
    );

    expect(summary.status).toBe('synced');
    expect(summary.created).toBe(2);
    // remote-a 抛错不升级成 failed，也不回滚 agent 行
    expect(summary.outcomes).toHaveLength(2);
    const outcomeA = summary.outcomes.find(
      (outcome) => outcome.externalAssistantId === 'remote-a',
    )!;
    expect(outcomeA.action).toBe('created');
    expect(outcomeA.agentId).toBe('local-remote-a');
    expect(outcomeA.connectors).toBeUndefined();
    expect(outcomeA.reason).toContain('connectors failed');
    expect(outcomeA.reason).toContain('gateway down');
    // remote-b 照常同步
    const outcomeB = summary.outcomes.find(
      (outcome) => outcome.externalAssistantId === 'remote-b',
    )!;
    expect(outcomeB.connectors).toEqual({ created: 1, deleted: 0, updated: 0 });
    expect(outcomeB.reason).toBeUndefined();
    expect(agents.rows.size).toBe(2);
  });

  it('workspaceId 透传给 mirrorConnectors（workspace 维度与 agent 同步保持一致）', async () => {
    const agents = createAgentStore();
    const remote = assistant('remote-a', '项目文档助理');

    await syncExternalAssistants(
      { externalUserId: 'u1', userId: 'user-1' },
      {
        agents,
        db,
        fetchList: async () => ({ assistants: [remote], ok: true }),
        fetchSkillsZip,
        mirrorConnectors,
        mirrorSkills,
        workspaceId: 'ws-1',
      },
    );

    expect(mirrorConnectors).toHaveBeenCalledWith(
      expect.objectContaining({ agentId: 'local-remote-a', workspaceId: 'ws-1' }),
      undefined,
    );
  });

  it('externalUserId 透传给 mirrorConnectors（供运行期替换 $[yf-userId]）', async () => {
    const agents = createAgentStore();
    const remote = assistant(
      'remote-a',
      '项目文档助理',
      [],
      [
        {
          allowedTools: ['get_design'],
          endpoint: 'http://192.168.63.31:7456/mcp',
          id: 'cb84a3f646184b1d871b79996406720f',
          name: 'open-design',
          requestHeaders: { 'X-OD-Actor-User-Id': '$[yf-userId]' },
        },
      ],
    );

    await syncExternalAssistants(
      { externalUserId: '30505607882985485e17', userId: 'user-1' },
      {
        agents,
        db,
        fetchList: async () => ({ assistants: [remote], ok: true }),
        fetchSkillsZip,
        mirrorConnectors,
        mirrorSkills,
      },
    );

    expect(mirrorConnectors).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: 'local-remote-a',
        externalAssistantId: 'remote-a',
        externalUserId: '30505607882985485e17',
        tools: [
          expect.objectContaining({
            id: 'cb84a3f646184b1d871b79996406720f',
            requestHeaders: { 'X-OD-Actor-User-Id': '$[yf-userId]' },
          }),
        ],
        userId: 'user-1',
      }),
      undefined,
    );
  });
});
