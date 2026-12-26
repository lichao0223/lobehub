// @vitest-environment node
import { eq } from 'drizzle-orm';
import type { PartialDeep } from 'type-fest';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { getTestDB } from '../../core/getTestDB';
import { type AgentItem, agents, users } from '../../schemas';
import type { LobeChatDatabase } from '../../type';
import { AgentModel } from '../agent';
import { createAgentModelContext } from '../agent/context';
import {
  AGENT_EXTERNAL_READONLY,
  AgentExternalReadOnlyError,
  assertExternalAgentsWritable,
  assertExternalAgentWritable,
  isExternalAgentMetadata,
  isModelOnlyPatch,
  isPinOnlyPatch,
  isRuntimeEnvOnlyPatch,
  runAsExternalMirror,
} from '../agent/externalGuard';

const serverDB: LobeChatDatabase = await getTestDB();

const userId = 'ext-readonly-user';
const otherUserId = 'ext-readonly-other';
const EXTERNAL_ID = 'ext-agent';
const NORMAL_ID = 'normal-agent';
const EXTERNAL_SOURCE = { externalSource: 'tellhow' };

const insertAgents = async () => {
  await serverDB.insert(agents).values([
    { id: EXTERNAL_ID, metadata: EXTERNAL_SOURCE, title: '外部助理', userId },
    { id: NORMAL_ID, title: '普通助理', userId },
  ]);
};

const readAgent = async (id: string) =>
  serverDB.query.agents.findFirst({ where: eq(agents.id, id) });

beforeEach(async () => {
  await serverDB.delete(users);
  await serverDB.insert(users).values([{ id: userId }, { id: otherUserId }]);
  await insertAgents();
});

afterEach(async () => {
  await serverDB.delete(agents);
  await serverDB.delete(users);
});

describe('isExternalAgentMetadata', () => {
  it('只有非空字符串 externalSource 算外部', () => {
    expect(isExternalAgentMetadata({ externalSource: 'tellhow' })).toBe(true);
    expect(isExternalAgentMetadata({ externalSource: '  ' })).toBe(false);
    expect(isExternalAgentMetadata({ externalSource: '' })).toBe(false);
    expect(isExternalAgentMetadata({})).toBe(false);
    expect(isExternalAgentMetadata(null)).toBe(false);
    expect(isExternalAgentMetadata([])).toBe(false);
    expect(isExternalAgentMetadata('tellhow')).toBe(false);
  });
});

describe('isPinOnlyPatch', () => {
  it('只含 pinned 的补丁放行', () => {
    expect(isPinOnlyPatch({ pinned: true })).toBe(true);
    expect(isPinOnlyPatch({ pinned: false, description: undefined })).toBe(true);
  });

  it('含其他字段的补丁不算置顶', () => {
    expect(isPinOnlyPatch({ pinned: true, title: 'x' })).toBe(false);
    expect(isPinOnlyPatch({ title: 'x' })).toBe(false);
    expect(isPinOnlyPatch(undefined)).toBe(false);
  });
});

describe('isRuntimeEnvOnlyPatch', () => {
  it('只含 executionTarget / boundDeviceId / workingDirByDevice 的补丁放行', () => {
    expect(isRuntimeEnvOnlyPatch({ agencyConfig: { executionTarget: 'device' } })).toBe(true);
    expect(
      isRuntimeEnvOnlyPatch({
        agencyConfig: { boundDeviceId: 'dev-1', executionTarget: 'device' },
      }),
    ).toBe(true);
    expect(isRuntimeEnvOnlyPatch({ agencyConfig: { boundDeviceId: 'dev-1' } })).toBe(true);
    expect(isRuntimeEnvOnlyPatch({ agencyConfig: { boundDeviceId: undefined } })).toBe(false);
    expect(
      isRuntimeEnvOnlyPatch({ agencyConfig: { workingDirByDevice: { 'dev-1': { path: '/w' } } } }),
    ).toBe(true);
  });

  it('带其他 agencyConfig 键或外层字段的补丁不算运行环境', () => {
    expect(
      isRuntimeEnvOnlyPatch({
        agencyConfig: { executionTarget: 'device', heterogeneousProvider: { type: 'codex' } },
      }),
    ).toBe(false);
    expect(
      isRuntimeEnvOnlyPatch({ agencyConfig: { heterogeneousProvider: { type: 'codex' } } }),
    ).toBe(false);
    expect(isRuntimeEnvOnlyPatch({ agencyConfig: { executionTarget: 'device', other: 'x' } })).toBe(
      false,
    );
    expect(isRuntimeEnvOnlyPatch({ title: 'x', agencyConfig: { boundDeviceId: 'dev-1' } })).toBe(
      false,
    );
    expect(isRuntimeEnvOnlyPatch({ agencyConfig: null })).toBe(false);
    expect(isRuntimeEnvOnlyPatch({ agencyConfig: {} })).toBe(false);
    expect(isRuntimeEnvOnlyPatch(undefined)).toBe(false);
  });
});

describe('isModelOnlyPatch', () => {
  it('只含 model / provider 的补丁放行', () => {
    expect(isModelOnlyPatch({ model: 'gpt-4o', provider: 'openai' })).toBe(true);
    expect(isModelOnlyPatch({ model: 'gpt-4o' })).toBe(true);
    expect(isModelOnlyPatch({ model: 'gpt-4o', provider: 'openai', title: undefined })).toBe(true);
  });

  it('带其它字段或空补丁不算只改模型', () => {
    expect(isModelOnlyPatch({ model: 'gpt-4o', title: 'x' })).toBe(false);
    expect(isModelOnlyPatch({ model: 'gpt-4o', chatConfig: { enableAgentMode: true } })).toBe(
      false,
    );
    expect(isModelOnlyPatch({})).toBe(false);
    expect(isModelOnlyPatch(undefined)).toBe(false);
  });
});

describe('assertExternalAgentWritable', () => {
  const guardCtx = () => createAgentModelContext({ db: serverDB, userId });

  it('外部助理抛 AGENT_EXTERNAL_READONLY', async () => {
    await expect(assertExternalAgentWritable(guardCtx(), EXTERNAL_ID)).rejects.toThrow(
      AgentExternalReadOnlyError,
    );

    // `toThrow(string)` matches the message, while the code travels in
    // `cause.data.code` — assert the code where the router actually reads it.
    const error = await assertExternalAgentWritable(guardCtx(), EXTERNAL_ID).catch((e) => e);
    expect((error.cause as { data: { code: string } }).data.code).toBe(AGENT_EXTERNAL_READONLY);
  });

  it('错误码走 cause.data.code，路由层可映射 FORBIDDEN', async () => {
    const error = await assertExternalAgentWritable(guardCtx(), EXTERNAL_ID).catch((e) => e);

    expect(error).toBeInstanceOf(AgentExternalReadOnlyError);
    expect(error.code).toBe('FORBIDDEN');
    expect((error.cause as { data: { code: string; agentId: string } }).data.code).toBe(
      AGENT_EXTERNAL_READONLY,
    );
    expect((error.cause as { data: { agentId: string } }).data.agentId).toBe(EXTERNAL_ID);
  });

  it('普通助理不拦', async () => {
    await expect(assertExternalAgentWritable(guardCtx(), NORMAL_ID)).resolves.toBeUndefined();
  });

  it('不存在的 id 不拦（交给真正的写语句去 miss）', async () => {
    await expect(assertExternalAgentWritable(guardCtx(), 'missing')).resolves.toBeUndefined();
  });

  it('只含 pinned 的补丁放行', async () => {
    await expect(
      assertExternalAgentWritable(guardCtx(), EXTERNAL_ID, { pinned: true }),
    ).resolves.toBeUndefined();
  });

  it('只含运行环境键的补丁放行', async () => {
    await expect(
      assertExternalAgentWritable(guardCtx(), EXTERNAL_ID, {
        agencyConfig: { boundDeviceId: 'dev-1', executionTarget: 'device' },
      }),
    ).resolves.toBeUndefined();
  });

  it('运行环境键混入其他字段仍拦', async () => {
    await expect(
      assertExternalAgentWritable(guardCtx(), EXTERNAL_ID, {
        agencyConfig: { boundDeviceId: 'dev-1' },
        title: '本地改名',
      }),
    ).rejects.toThrow(AgentExternalReadOnlyError);
  });

  it('镜像同步作用域内放行', async () => {
    await runAsExternalMirror(() => assertExternalAgentWritable(guardCtx(), EXTERNAL_ID));
  });

  it('批量：任一外部即整体拒绝，并指向该 id', async () => {
    const error = await assertExternalAgentsWritable(guardCtx(), [NORMAL_ID, EXTERNAL_ID]).catch(
      (e) => e,
    );

    expect(error).toBeInstanceOf(AgentExternalReadOnlyError);
    expect((error as AgentExternalReadOnlyError).agentId).toBe(EXTERNAL_ID);
  });
});

describe('外部助理的写路径被硬拦', () => {
  it('updateConfig 抛 AGENT_EXTERNAL_READONLY', async () => {
    const model = new AgentModel(serverDB, userId);
    const error = await model.updateConfig(EXTERNAL_ID, { title: '本地改名' }).catch((e) => e);

    expect(error).toBeInstanceOf(AgentExternalReadOnlyError);
    expect((await readAgent(EXTERNAL_ID))?.title).toBe('外部助理');
  });

  it('updateConfig 带运行环境键 + 镜像字段仍抛 AGENT_EXTERNAL_READONLY', async () => {
    const model = new AgentModel(serverDB, userId);
    const patches: PartialDeep<AgentItem>[] = [
      { agencyConfig: { boundDeviceId: 'dev-1' }, title: '本地改名' },
      { agencyConfig: { boundDeviceId: 'dev-1' }, description: '本地描述' },
      { agencyConfig: { boundDeviceId: 'dev-1' }, systemRole: '本地角色' },
      { agencyConfig: { boundDeviceId: 'dev-1' }, metadata: { externalSource: 'tellhow' } },
      { agencyConfig: { boundDeviceId: 'dev-1' }, avatar: 'avatar://x' },
      { agencyConfig: { boundDeviceId: 'dev-1' }, slug: 'renamed' },
      { agencyConfig: { heterogeneousProvider: { type: 'codex' } } },
      { agencyConfig: { executionTarget: 'device', heterogeneousProvider: { type: 'codex' } } },
    ];

    for (const patch of patches) {
      await expect(model.updateConfig(EXTERNAL_ID, patch)).rejects.toThrow(
        AgentExternalReadOnlyError,
      );
    }

    const row = await readAgent(EXTERNAL_ID);
    expect(row?.title).toBe('外部助理');
    expect(row?.agencyConfig).toBeFalsy();
  });

  it('update(title) 抛 AGENT_EXTERNAL_READONLY', async () => {
    const model = new AgentModel(serverDB, userId);
    await expect(model.update(EXTERNAL_ID, { title: '本地改名' })).rejects.toThrow(
      AgentExternalReadOnlyError,
    );
    expect((await readAgent(EXTERNAL_ID))?.title).toBe('外部助理');
  });

  it('updateSlug 抛 AGENT_EXTERNAL_READONLY', async () => {
    const model = new AgentModel(serverDB, userId);
    await expect(model.updateSlug(EXTERNAL_ID, 'renamed')).rejects.toThrow(
      AgentExternalReadOnlyError,
    );
  });

  it('setVisibility 抛 AGENT_EXTERNAL_READONLY', async () => {
    const model = new AgentModel(serverDB, userId);
    await expect(model.setVisibility(EXTERNAL_ID, 'public')).rejects.toThrow(
      AgentExternalReadOnlyError,
    );
  });

  it('delete 抛 AGENT_EXTERNAL_READONLY 且行还在', async () => {
    const model = new AgentModel(serverDB, userId);
    await expect(model.delete(EXTERNAL_ID)).rejects.toThrow(AgentExternalReadOnlyError);
    expect(await readAgent(EXTERNAL_ID)).toBeTruthy();
  });

  it('softDelete（回收站）抛 AGENT_EXTERNAL_READONLY 且行还在', async () => {
    const model = new AgentModel(serverDB, userId);
    await expect(model.softDelete([EXTERNAL_ID], { deletedAt: new Date() })).rejects.toThrow(
      AgentExternalReadOnlyError,
    );
    expect((await readAgent(EXTERNAL_ID))?.isDeleted).toBeFalsy();
  });

  it('知识库写入抛 AGENT_EXTERNAL_READONLY', async () => {
    const model = new AgentModel(serverDB, userId);
    await expect(model.toggleKnowledgeBase(EXTERNAL_ID, 'kb-1', true)).rejects.toThrow(
      AgentExternalReadOnlyError,
    );
    await expect(model.createAgentFiles(EXTERNAL_ID, ['file-1'])).rejects.toThrow(
      AgentExternalReadOnlyError,
    );
  });
});

describe('§7.4 必须放行的例外', () => {
  it('update(pinned) 允许', async () => {
    const model = new AgentModel(serverDB, userId);
    await model.update(EXTERNAL_ID, { pinned: true });

    expect((await readAgent(EXTERNAL_ID))?.pinned).toBe(true);
  });

  it('取消置顶同样允许', async () => {
    const model = new AgentModel(serverDB, userId);
    await model.update(EXTERNAL_ID, { pinned: true });
    await model.update(EXTERNAL_ID, { pinned: false });

    expect((await readAgent(EXTERNAL_ID))?.pinned).toBe(false);
  });

  it('置顶放行不影响其他字段仍被拦', async () => {
    const model = new AgentModel(serverDB, userId);
    await expect(model.update(EXTERNAL_ID, { pinned: true, title: '改名' })).rejects.toThrow(
      AgentExternalReadOnlyError,
    );
  });

  it('updateConfig 只改运行环境键（执行目标 + 设备绑定）允许', async () => {
    const model = new AgentModel(serverDB, userId);
    await model.updateConfig(EXTERNAL_ID, {
      agencyConfig: { executionTarget: 'device', boundDeviceId: 'dev-1' },
    });

    const row = await readAgent(EXTERNAL_ID);
    expect(row?.agencyConfig?.executionTarget).toBe('device');
    expect(row?.agencyConfig?.boundDeviceId).toBe('dev-1');
    // 镜像字段没有被这次写入带偏
    expect(row?.title).toBe('外部助理');
    expect(row?.metadata).toEqual(EXTERNAL_SOURCE);
  });

  it('updateConfig 只改工作目录（workingDirByDevice）允许', async () => {
    const model = new AgentModel(serverDB, userId);
    await model.updateConfig(
      EXTERNAL_ID,
      { agencyConfig: { workingDirByDevice: { 'dev-1': { path: '/home/user/proj' } } } },
      ['dev-1'],
    );

    const row = await readAgent(EXTERNAL_ID);
    expect(row?.agencyConfig?.workingDirByDevice?.['dev-1']).toEqual({ path: '/home/user/proj' });
    // 镜像字段没有被这次写入带偏
    expect(row?.title).toBe('外部助理');
    expect(row?.metadata).toEqual(EXTERNAL_SOURCE);
  });

  it('updateConfig 只切模型（model + provider）允许', async () => {
    const model = new AgentModel(serverDB, userId);
    await model.updateConfig(EXTERNAL_ID, { model: 'gpt-4o', provider: 'openai' });

    const row = await readAgent(EXTERNAL_ID);
    expect(row?.model).toBe('gpt-4o');
    expect(row?.provider).toBe('openai');
    // 镜像字段没有被这次写入带偏
    expect(row?.title).toBe('外部助理');
    expect(row?.metadata).toEqual(EXTERNAL_SOURCE);
  });

  it('updateConfig 改模型又夹带标题仍然拦', async () => {
    const model = new AgentModel(serverDB, userId);
    await expect(
      model.updateConfig(EXTERNAL_ID, { model: 'gpt-4o', title: '改个名' }),
    ).rejects.toThrow(AgentExternalReadOnlyError);

    const row = await readAgent(EXTERNAL_ID);
    expect(row?.model).not.toBe('gpt-4o');
    expect(row?.title).toBe('外部助理');
  });

  it('之后再改运行设备只带 agencyConfig 运行环境键照样允许', async () => {
    const model = new AgentModel(serverDB, userId);
    await model.updateConfig(EXTERNAL_ID, {
      agencyConfig: { executionTarget: 'device', boundDeviceId: 'dev-1' },
    });
    await model.updateConfig(EXTERNAL_ID, {
      agencyConfig: { executionTarget: 'device', boundDeviceId: 'dev-2' },
    });

    const row = await readAgent(EXTERNAL_ID);
    expect(row?.agencyConfig?.boundDeviceId).toBe('dev-2');
  });

  it('duplicate 出来的副本不带 externalSource', async () => {
    const model = new AgentModel(serverDB, userId);
    const result = await model.duplicate(EXTERNAL_ID);

    expect(result?.agentId).toBeTruthy();
    const copy = await readAgent(result!.agentId);
    expect(copy?.metadata ?? null).toBeNull();
    expect(isExternalAgentMetadata(copy?.metadata)).toBe(false);
  });

  it('副本可正常编辑（是普通 agent）', async () => {
    const model = new AgentModel(serverDB, userId);
    const result = await model.duplicate(EXTERNAL_ID);

    await model.updateConfig(result!.agentId, { title: '副本改名' });
    expect((await readAgent(result!.agentId))?.title).toBe('副本改名');
  });
});

describe('普通 agent 不受影响', () => {
  it('update / updateConfig / setVisibility / updateSlug 全部正常', async () => {
    const model = new AgentModel(serverDB, userId);

    await model.update(NORMAL_ID, { title: '改名' });
    await model.updateConfig(NORMAL_ID, { description: '描述' });
    await model.setVisibility(NORMAL_ID, 'public');
    const slug = await model.updateSlug(NORMAL_ID, 'normal-slug');

    const row = await readAgent(NORMAL_ID);
    expect(row?.title).toBe('改名');
    expect(row?.description).toBe('描述');
    expect(row?.visibility).toBe('public');
    expect(slug.success).toBe(true);
  });

  it('delete 正常', async () => {
    const model = new AgentModel(serverDB, userId);
    await model.delete(NORMAL_ID);

    expect(await readAgent(NORMAL_ID)).toBeFalsy();
  });
});

describe('镜像同步服务（唯一的合法外部写入方）', () => {
  it('runAsExternalMirror 内可以更新外部行', async () => {
    const model = new AgentModel(serverDB, userId);
    await runAsExternalMirror(() => model.updateConfig(EXTERNAL_ID, { title: '对端标题' }));

    expect((await readAgent(EXTERNAL_ID))?.title).toBe('对端标题');
  });

  it('作用域结束后重新只读', async () => {
    const model = new AgentModel(serverDB, userId);
    await runAsExternalMirror(() => model.updateConfig(EXTERNAL_ID, { title: '对端标题' }));

    await expect(model.updateConfig(EXTERNAL_ID, { title: '本地改名' })).rejects.toThrow(
      AgentExternalReadOnlyError,
    );
    expect((await readAgent(EXTERNAL_ID))?.title).toBe('对端标题');
  });

  it('作用域随 await 传播，不需要一路传开关', async () => {
    const model = new AgentModel(serverDB, userId);
    await runAsExternalMirror(async () => {
      await Promise.resolve();
      await model.updateConfig(EXTERNAL_ID, { description: '对端描述' });
    });

    expect((await readAgent(EXTERNAL_ID))?.description).toBe('对端描述');
  });
});
