// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createAgentModelContext } from '@/database/models/agent/context';
import {
  AgentExternalReadOnlyError,
  assertExternalAgentWritable,
  isExternalMirrorWrite,
  runAsExternalMirror,
} from '@/database/models/agent/externalGuard';

/**
 * CUST-029 跨分支集成回归：镜像同步的写入必须能穿过只读守卫。
 *
 * 背景：同步服务（`agentMirror.ts`，②）与只读守卫（`externalGuard.ts`，③）各自单测
 * 都是绿的，但守卫拦的正是同步要写的那批行（`metadata.externalSource` 非空）。两个
 * 分支分开测试时，同步跑在守卫还不存在的代码上；合到一起若不把这些写入包进
 * `runAsExternalMirror`，整轮同步会被自己的守卫 403 ——「建两个助理」会变成
 * 「两条 failed，created=0」。
 *
 * 这里断言两件事，缺一不可：
 * 1. `agentMirror` 的写入确实在镜像作用域内执行（否则同步会自锁）；
 * 2. 同一条写语句在作用域外仍然被拦（否则守卫形同虚设）。
 */

const updateSpy = vi.fn(async () => ({}));
const deleteSpy = vi.fn(async () => ({ releasedFiles: [] as { url: string }[] }));
const deleteFilesSpy = vi.fn(async () => {});

/** 只服务于这条用例的写入口桩；读路径用真实 `db.select` 形状替身。 */
vi.mock('@/database/models/agent', () => ({
  AgentModel: class {
    create = vi.fn(async () => ({ id: 'new-agent' }));
    delete = deleteSpy;
    update = updateSpy;
  },
}));

vi.mock('@/server/services/file', () => ({
  FileService: class {
    deleteFiles = deleteFilesSpy;
  },
}));

/** 读 metadata / 列外部行都走 `db.select()`，桩成「一行外部助理」。 */
const createDb = (metadata: Record<string, unknown>) =>
  ({
    select: () => ({
      from: () => ({
        where: () => ({ limit: async () => [{ metadata }] }),
      }),
    }),
  }) as never;

const EXTERNAL_METADATA = {
  externalAssistantId: 'bfda13713d20461aa76cf0a0b1224267',
  externalSource: 'tellhow',
};

const assistant = {
  description: '描述',
  enabled: true,
  id: 'bfda13713d20461aa76cf0a0b1224267',
  name: '项目文档助理',
  personality: '人格',
  skills: [],
  tools: [],
};

/** 记录每次写发生时是否处在镜像作用域内。 */
let observedScopes: boolean[] = [];

beforeEach(() => {
  observedScopes = [];
  updateSpy.mockClear();
  deleteSpy.mockClear();
  deleteFilesSpy.mockClear();
  updateSpy.mockImplementation(async () => {
    observedScopes.push(isExternalMirrorWrite());

    return {};
  });
  deleteSpy.mockImplementation(async () => {
    observedScopes.push(isExternalMirrorWrite());

    return { releasedFiles: [] };
  });
});

describe('agentMirror 的写入必须处在镜像作用域内（CUST-029 集成点）', () => {
  it('updateExternalAgent 在作用域内写，否则会被自己的守卫拦死', async () => {
    const { updateExternalAgent } = await import('./agentMirror');

    await updateExternalAgent(
      createDb(EXTERNAL_METADATA),
      'user-1',
      'agent-1',
      assistant,
      '2026-12-18T00:00:00.000Z',
    );

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(observedScopes).toEqual([true]);
  });

  it('mergeAgentMetadata（写技能指纹）在作用域内写', async () => {
    const { mergeAgentMetadata } = await import('./agentMirror');

    await mergeAgentMetadata(createDb(EXTERNAL_METADATA), 'user-1', 'agent-1', {
      skillsFingerprint: 'fp',
    });

    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(observedScopes).toEqual([true]);
  });

  it('deleteExternalAgent 在作用域内删（对端已无该助理）', async () => {
    const { deleteExternalAgent } = await import('./agentMirror');

    await deleteExternalAgent(createDb(EXTERNAL_METADATA), 'user-1', 'agent-1');

    expect(deleteSpy).toHaveBeenCalledTimes(1);
    expect(observedScopes).toEqual([true]);
  });

  it('作用域不外泄：同步返回后下一次写入回到普通调用方', async () => {
    const { mergeAgentMetadata } = await import('./agentMirror');

    await mergeAgentMetadata(createDb(EXTERNAL_METADATA), 'user-1', 'agent-1', { a: 1 });

    expect(isExternalMirrorWrite()).toBe(false);
  });
});

describe('守卫本身：同一行在作用域外仍然被拦', () => {
  it('作用域外写外部行 → FORBIDDEN + AGENT_EXTERNAL_READONLY', async () => {
    const ctx = createAgentModelContext({ db: createDb(EXTERNAL_METADATA), userId: 'user-1' });

    await expect(assertExternalAgentWritable(ctx, 'agent-1')).rejects.toThrow(
      AgentExternalReadOnlyError,
    );

    await expect(assertExternalAgentWritable(ctx, 'agent-1')).rejects.toMatchObject({
      code: 'FORBIDDEN',
      cause: { data: { code: 'AGENT_EXTERNAL_READONLY' } },
    });
  });

  it('作用域内写同一行 → 放行', async () => {
    const ctx = createAgentModelContext({ db: createDb(EXTERNAL_METADATA), userId: 'user-1' });

    await expect(
      runAsExternalMirror(() => assertExternalAgentWritable(ctx, 'agent-1')),
    ).resolves.toBeUndefined();
  });

  it('只含 pinned 的补丁放行（置顶是列表偏好，不是编辑）', async () => {
    const ctx = createAgentModelContext({ db: createDb(EXTERNAL_METADATA), userId: 'user-1' });

    await expect(
      assertExternalAgentWritable(ctx, 'agent-1', { pinned: true }),
    ).resolves.toBeUndefined();
  });

  it('含其它字段的补丁照常拦截', async () => {
    const ctx = createAgentModelContext({ db: createDb(EXTERNAL_METADATA), userId: 'user-1' });

    await expect(
      assertExternalAgentWritable(ctx, 'agent-1', { pinned: true, title: '改标题' }),
    ).rejects.toThrow(AgentExternalReadOnlyError);
  });

  it('用户自己的普通 agent 不被误拦', async () => {
    const ctx = createAgentModelContext({
      db: createDb({ someOtherKey: 'v' }),
      userId: 'user-1',
    });

    await expect(assertExternalAgentWritable(ctx, 'agent-2')).resolves.toBeUndefined();
  });
});
