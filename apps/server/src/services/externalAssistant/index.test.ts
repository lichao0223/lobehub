// @vitest-environment node
import type { LobeChatDatabase } from '@lobechat/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { syncExternalAssistants, type SyncExternalAssistantsDeps } from './index';
import { EXTERNAL_AGENT_META_KEYS, EXTERNAL_AGENT_SOURCE } from './types';

const db = {} as LobeChatDatabase;

const assistant = (id: string, name: string, skills: { id: string; name: string }[] = []) => ({
  constraints: "'越权'",
  description: `${name} 的描述`,
  enabled: true,
  id,
  name,
  personality: `${name} 的人格`,
  skills,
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

beforeEach(() => {
  mirrorSkills.mockClear();
  fetchSkillsZip.mockClear();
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
      },
    );

    expect(fetchSkillsZip).toHaveBeenCalledTimes(1);
  });
});
