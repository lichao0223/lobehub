// @vitest-environment node
import type { LobeChatDatabase } from '@lobechat/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { isExternalMirrorWrite } from '@/database/models/agent/externalGuard';

import type { ConnectorMirrorDeps } from './connectorMirror';
import { externalConnectorMetadata, mirrorAssistantConnectors } from './connectorMirror';
import type { NormalizedConnectorTool } from './types';

const db = {} as LobeChatDatabase;

/** 测试里「每写一次」都记录当时是否处在 `runAsExternalMirror` 作用域内。 */
let observedScopes: boolean[] = [];
const recordScope = () => observedScopes.push(isExternalMirrorWrite());

interface FakeConnectorRow {
  agentId: string | null;
  id: string;
  identifier: string;
  isEnabled: boolean;
  mcpConnectionType: string | null;
  mcpServerUrl: string | null;
  metadata: Record<string, unknown> | null;
  name: string;
  sourceType: string;
  status: string;
  userId: string;
  visibility: string;
  workspaceId: string | null;
}

/**
 * 内存版 `ConnectorModel`：模拟真实模型的 scoped 查询语义——
 * - `findScopedByIdentifier(identifier, agentId)` 只在 `agent_id = agentId` 内找；
 * - `queryByAgent(agentId)` 返回本 agent 名下行 + 挂载到它的 base 行
 *   （`metadata.mountedByAgentId = agentId`），与真实实现一致——所以删除侧必须再过滤。
 */
const createConnectorStore = (initial: FakeConnectorRow[] = []) => {
  const rows = new Map(initial.map((row) => [row.id, { ...row }]));
  let seq = 0;

  const findScopedByIdentifier = vi.fn(async (identifier: string, agentId?: string) => {
    const hit = [...rows.values()].find((row) =>
      agentId
        ? row.agentId === agentId && row.identifier === identifier
        : row.agentId === null && row.identifier === identifier,
    );

    return hit ? { ...hit } : null;
  });

  const create = vi.fn(async (params: Record<string, unknown>) => {
    recordScope();
    const id = `conn-${++seq}`;
    const row = {
      ...params,
      id,
      metadata: (params.metadata as Record<string, unknown> | null) ?? null,
      workspaceId: null,
    } as FakeConnectorRow;
    rows.set(id, row);

    return { ...row };
  });

  const update = vi.fn(async (id: string, patch: Record<string, unknown>) => {
    recordScope();
    const row = rows.get(id);
    if (!row) return false;
    rows.set(id, { ...row, ...patch } as FakeConnectorRow);

    return true;
  });

  const deleteRow = vi.fn(async (id: string) => {
    recordScope();
    rows.delete(id);
  });

  const queryByAgent = vi.fn(async (agentId: string) => {
    recordScope();

    return [...rows.values()]
      .filter((row) => row.agentId === agentId || row.metadata?.mountedByAgentId === agentId)
      .map((row) => ({ ...row }));
  });

  return { create, delete: deleteRow, findScopedByIdentifier, queryByAgent, rows, update };
};

/** 内存版 `ConnectorToolModel.upsertMany`：按 `(connectorId, toolName)` 幂等，保留已有 permission。 */
const createToolStore = (
  initial: { connectorId: string; permission: string; toolName: string }[] = [],
) => {
  const byConnector = new Map<string, Map<string, { permission: string; toolName: string }>>();
  for (const row of initial) {
    const set = byConnector.get(row.connectorId) ?? new Map();
    set.set(row.toolName, { permission: row.permission, toolName: row.toolName });
    byConnector.set(row.connectorId, set);
  }

  const upsertMany = vi.fn(
    async (
      connectorId: string,
      inputs: { crudType: string; defaultPermission?: string; toolName: string }[],
    ) => {
      recordScope();
      const set = byConnector.get(connectorId) ?? new Map();
      for (const input of inputs) {
        const prev = set.get(input.toolName);
        set.set(input.toolName, {
          crudType: input.crudType,
          permission: prev?.permission ?? input.defaultPermission ?? 'auto',
          toolName: input.toolName,
        } as never);
      }
      byConnector.set(connectorId, set);
    },
  );

  return { byConnector, upsertMany };
};

const asDeps = (
  connectors: ReturnType<typeof createConnectorStore>,
  tools: ReturnType<typeof createToolStore>,
) => ({ connectors, tools }) as unknown as ConnectorMirrorDeps;

const tool = (overrides: Partial<NormalizedConnectorTool> = {}): NormalizedConnectorTool => ({
  allowedTools: ['list_events'],
  endpoint: 'https://open.bigmodel.cn/api/mcp-broker/proxy/this-day-in-history/mcp',
  id: '571ea6bbd27148b8bbbafb7b10b7df8d',
  name: '历史上的今天',
  requestHeaders: {},
  ...overrides,
});

const runMirror = (
  connectors: ReturnType<typeof createConnectorStore>,
  tools: ReturnType<typeof createToolStore>,
  params: Partial<Parameters<typeof mirrorAssistantConnectors>[0]> & {
    tools: NormalizedConnectorTool[];
  },
) =>
  mirrorAssistantConnectors(
    {
      agentId: 'agent-1',
      db,
      externalAssistantId: 'assistant-1',
      userId: 'user-1',
      ...params,
    },
    asDeps(connectors, tools),
  );

beforeEach(() => {
  observedScopes = [];
});

describe('mirrorAssistantConnectors — 字段映射与幂等（先查后写）', () => {
  it('对端有、本地无 → 建 1 条 agent 维度 user_connectors 行，字段逐项映射', async () => {
    const connectors = createConnectorStore();
    const toolsStore = createToolStore();
    const endpoint =
      'https://open.bigmodel.cn/api/mcp-broker/proxy/ip-address/mcp?Authorization=sk%2Babc%3D';

    const result = await runMirror(connectors, toolsStore, {
      tools: [
        tool({
          allowedTools: ['get_ip_location'],
          endpoint,
          id: 'af9a28',
          name: '智谱MCP / IP定位查询',
        }),
      ],
    });

    expect(result).toEqual({ created: 1, deleted: 0, updated: 0 });
    expect(connectors.findScopedByIdentifier).toHaveBeenCalledWith('af9a28', 'agent-1');
    expect(connectors.create).toHaveBeenCalledTimes(1);
    expect(connectors.create).toHaveBeenCalledWith(
      expect.objectContaining({
        agentId: 'agent-1',
        identifier: 'af9a28',
        isEnabled: true,
        mcpConnectionType: 'http',
        // 含 ?Authorization=... 的 query 必须原样保留，不裁剪不改编码
        mcpServerUrl: endpoint,
        name: '智谱MCP / IP定位查询',
        sourceType: 'custom',
        status: 'connected',
        visibility: 'public',
      }),
    );

    const created = connectors.rows.get('conn-1');
    expect(created?.metadata).toEqual({
      allowedTools: ['get_ip_location'],
      customHeaders: {},
      externalAssistantId: 'assistant-1',
      externalSource: 'tellhow',
      externalToolId: 'af9a28',
      externalUserId: undefined,
    });
  });

  it('name 为空时回落到 id', async () => {
    const connectors = createConnectorStore();
    const toolsStore = createToolStore();

    await runMirror(connectors, toolsStore, { tools: [tool({ name: '' })] });

    expect(connectors.create).toHaveBeenCalledWith(expect.objectContaining({ name: tool().id }));
  });

  it('二次同步同一 tool → 走 update，不新增行；保留已有 metadata 键', async () => {
    const connectors = createConnectorStore();
    const toolsStore = createToolStore();
    const toolDefinition = tool();

    await runMirror(connectors, toolsStore, { tools: [toolDefinition] });
    expect(connectors.rows.size).toBe(1);

    // 模拟运行时写进 metadata 的其它键（如 capabilities），更新时不能被覆盖掉
    const row = connectors.rows.get('conn-1')!;
    row.metadata = { ...row.metadata, capabilities: { events: { supported: true } } };

    const renamed = tool({ name: '历史上的今天（新）' });
    const second = await runMirror(connectors, toolsStore, { tools: [renamed] });

    expect(second).toEqual({ created: 0, deleted: 0, updated: 1 });
    expect(connectors.create).toHaveBeenCalledTimes(1);
    expect(connectors.update).toHaveBeenCalledTimes(1);
    expect(connectors.update).toHaveBeenCalledWith(
      'conn-1',
      expect.objectContaining({ name: '历史上的今天（新）' }),
    );
    expect(connectors.rows.size).toBe(1);
    expect(connectors.rows.get('conn-1')?.metadata?.capabilities).toEqual({
      events: { supported: true },
    });
  });

  it('同一 MCP 被两个助理配置 → 各写一行（不同 agent_id），不合并', async () => {
    const connectors = createConnectorStore();
    const toolsStore = createToolStore();
    const shared = tool();

    const first = await mirrorAssistantConnectors(
      {
        agentId: 'agent-1',
        db,
        externalAssistantId: 'assistant-1',
        tools: [shared],
        userId: 'user-1',
      },
      asDeps(connectors, toolsStore),
    );
    const second = await mirrorAssistantConnectors(
      {
        agentId: 'agent-2',
        db,
        externalAssistantId: 'assistant-2',
        tools: [shared],
        userId: 'user-1',
      },
      asDeps(connectors, toolsStore),
    );

    expect(first.created).toBe(1);
    expect(second.created).toBe(1);
    expect(connectors.rows.size).toBe(2);
    expect([...connectors.rows.values()].map((row) => row.agentId).sort()).toEqual([
      'agent-1',
      'agent-2',
    ]);
  });
});

describe('mirrorAssistantConnectors — 删除范围', () => {
  const baseRow = (overrides: Partial<FakeConnectorRow>): FakeConnectorRow => ({
    agentId: 'agent-1',
    identifier: 'x',
    id: 'row-x',
    isEnabled: true,
    mcpConnectionType: 'http',
    mcpServerUrl: 'http://host/mcp',
    metadata: {},
    name: 'x',
    sourceType: 'custom',
    status: 'connected',
    userId: 'user-1',
    visibility: 'public',
    workspaceId: null,
    ...overrides,
  });

  it('对端移除的 externalSource 行被删；用户手工行、挂载 base 行、其它 agent 行不删', async () => {
    const connectors = createConnectorStore([
      baseRow({
        id: 'row-gone',
        identifier: 'gone-tool',
        metadata: { externalSource: 'tellhow', externalAssistantId: 'assistant-1' },
      }),
      baseRow({
        id: 'row-kept',
        identifier: 'kept-tool',
        metadata: { externalSource: 'tellhow', externalAssistantId: 'assistant-1' },
      }),
      // 用户手工建的 agent 行（metadata 无 externalSource）——绝不删
      baseRow({ id: 'row-manual', identifier: 'manual-tool', metadata: { description: 'mine' } }),
      // 挂载到本 agent 的 base 行（agentId IS NULL）——queryByAgent 会返回，但不属于本 agent
      baseRow({
        agentId: null,
        id: 'row-mounted-base',
        identifier: 'mounted-mcp',
        metadata: { mountedByAgentId: 'agent-1' },
      }),
      // 另一个 agent 名下的外部行
      baseRow({
        agentId: 'agent-2',
        id: 'row-other-agent',
        identifier: 'other-tool',
        metadata: { externalSource: 'tellhow' },
      }),
    ]);
    const toolsStore = createToolStore();

    const result = await runMirror(connectors, toolsStore, {
      tools: [tool({ id: 'kept-tool', name: '保留', allowedTools: [] })],
    });

    expect(result).toEqual({ created: 0, deleted: 1, updated: 1 });
    expect(connectors.queryByAgent).toHaveBeenCalledWith('agent-1');
    expect(connectors.delete).toHaveBeenCalledTimes(1);
    expect(connectors.delete).toHaveBeenCalledWith('row-gone');
    expect([...connectors.rows.keys()].sort()).toEqual([
      'row-kept',
      'row-manual',
      'row-mounted-base',
      'row-other-agent',
    ]);
  });

  it('本地 externalSource 行 identifier 不在对端 tools 里才删；空 tools 列表会清掉本 agent 全部外部行', async () => {
    const connectors = createConnectorStore([
      baseRow({
        id: 'row-a',
        identifier: 'a',
        metadata: { externalSource: 'tellhow' },
      }),
    ]);
    const toolsStore = createToolStore();

    const result = await runMirror(connectors, toolsStore, { tools: [] });

    expect(result).toEqual({ created: 0, deleted: 1, updated: 0 });
    expect(connectors.delete).toHaveBeenCalledWith('row-a');
  });
});

describe('mirrorAssistantConnectors — allowedTools 写入 user_connector_tools', () => {
  it('allowedTools 非空 → 写最小 tools 行，permission=auto，crudType 由名称推断', async () => {
    const connectors = createConnectorStore();
    const toolsStore = createToolStore();

    await runMirror(connectors, toolsStore, {
      tools: [
        tool({
          allowedTools: ['get_weather', 'delete_file', 'update_profile', 'create_note'],
        }),
      ],
    });

    expect(toolsStore.upsertMany).toHaveBeenCalledTimes(1);
    const [connectorId, inputs] = toolsStore.upsertMany.mock.calls[0];
    expect(connectorId).toBe('conn-1');
    expect(inputs).toEqual([
      { crudType: 'read', defaultPermission: 'auto', toolName: 'get_weather' },
      { crudType: 'delete', defaultPermission: 'auto', toolName: 'delete_file' },
      { crudType: 'update', defaultPermission: 'auto', toolName: 'update_profile' },
      { crudType: 'write', defaultPermission: 'auto', toolName: 'create_note' },
    ]);

    const stored = toolsStore.byConnector.get('conn-1')!;
    expect([...stored.values()].every((row) => row.permission === 'auto')).toBe(true);
  });

  it('allowedTools 为空 → 跳过 tools 写入，不清空已有 tools 行', async () => {
    const existingRow = {
      agentId: 'agent-1',
      identifier: tool().id,
      id: 'conn-1',
      isEnabled: true,
      mcpConnectionType: 'http',
      mcpServerUrl: tool().endpoint,
      metadata: { externalSource: 'tellhow' },
      name: tool().name,
      sourceType: 'custom',
      status: 'connected',
      userId: 'user-1',
      visibility: 'public',
      workspaceId: null,
    } satisfies FakeConnectorRow;
    const connectors = createConnectorStore([existingRow]);
    const toolsStore = createToolStore([
      { connectorId: 'conn-1', permission: 'needs_approval', toolName: 'get_weather' },
    ]);

    const result = await runMirror(connectors, toolsStore, {
      tools: [tool({ allowedTools: [] })],
    });

    expect(result.updated).toBe(1);
    expect(toolsStore.upsertMany).not.toHaveBeenCalled();
    // 用户「刷新工具」留下的行原样保留
    expect(toolsStore.byConnector.get('conn-1')?.get('get_weather')).toMatchObject({
      permission: 'needs_approval',
    });
  });
});

describe('mirrorAssistantConnectors — 镜像作用域', () => {
  it('建 / 改 / 删 / tools 写入都发生在 runAsExternalMirror 作用域内，返回后作用域不外泄', async () => {
    const connectors = createConnectorStore();
    const toolsStore = createToolStore();

    await runMirror(connectors, toolsStore, { tools: [tool()] });

    // 作用域内的写：create + upsertMany + queryByAgent（至少 3 次）
    expect(observedScopes.length).toBeGreaterThanOrEqual(3);
    expect(observedScopes.every(Boolean)).toBe(true);
    expect(isExternalMirrorWrite()).toBe(false);
  });

  it('externalConnectorMetadata 固定键名与值（externalSource: tellhow）', () => {
    expect(externalConnectorMetadata(tool(), 'assistant-1')).toEqual({
      allowedTools: ['list_events'],
      customHeaders: {},
      externalAssistantId: 'assistant-1',
      externalSource: 'tellhow',
      externalToolId: tool().id,
      externalUserId: undefined,
    });
  });

  it('externalConnectorMetadata 写入 requestHeaders 模板与 externalUserId（模板值原样保留）', () => {
    const metadata = externalConnectorMetadata(
      tool({
        requestHeaders: { 'X-OD-Actor-User-Id': '$[yf-userId]' },
      }),
      'assistant-1',
      '30505607882985485e17',
    );

    expect(metadata).toMatchObject({
      customHeaders: { 'X-OD-Actor-User-Id': '$[yf-userId]' },
      externalSource: 'tellhow',
      externalUserId: '30505607882985485e17',
    });
  });
});

describe('mirrorAssistantConnectors — customHeaders 与 externalUserId 落库', () => {
  it('requestHeaders 模板 + externalUserId 写进 metadata.customHeaders / metadata.externalUserId', async () => {
    const connectors = createConnectorStore();
    const toolsStore = createToolStore();

    await runMirror(connectors, toolsStore, {
      externalUserId: '30505607882985485e17',
      tools: [
        tool({
          id: 'cb84a3f646184b1d871b79996406720f',
          name: 'open-design',
          requestHeaders: { 'X-OD-Actor-User-Id': '$[yf-userId]' },
        }),
      ],
    });

    const metadata = connectors.rows.get('conn-1')?.metadata;
    expect(metadata?.customHeaders).toEqual({ 'X-OD-Actor-User-Id': '$[yf-userId]' });
    expect(metadata?.externalUserId).toBe('30505607882985485e17');
    // 旧键不回归
    expect(metadata).toMatchObject({
      allowedTools: ['list_events'],
      externalAssistantId: 'assistant-1',
      externalSource: 'tellhow',
      externalToolId: 'cb84a3f646184b1d871b79996406720f',
    });
  });

  it('对端 requestHeaders: [] 时 customHeaders 写 {} 覆盖旧值，其它运行时键保留', async () => {
    const connectors = createConnectorStore([
      {
        agentId: 'agent-1',
        id: 'conn-1',
        identifier: tool().id,
        isEnabled: true,
        mcpConnectionType: 'http',
        mcpServerUrl: tool().endpoint,
        metadata: {
          capabilities: { events: { supported: true } },
          customHeaders: { 'X-OD-Actor-User-Id': '$[yf-userId]' },
          externalSource: 'tellhow',
          externalUserId: 'old-external-user',
        },
        name: tool().name,
        sourceType: 'custom',
        status: 'connected',
        userId: 'user-1',
        visibility: 'public',
        workspaceId: null,
      },
    ]);
    const toolsStore = createToolStore();

    const result = await runMirror(connectors, toolsStore, {
      externalUserId: '30505607882985485e17',
      tools: [tool({ requestHeaders: {} })],
    });

    expect(result.updated).toBe(1);
    const metadata = connectors.rows.get('conn-1')?.metadata;
    expect(metadata?.customHeaders).toEqual({});
    expect(metadata?.externalUserId).toBe('30505607882985485e17');
    // 运行时键不被抹掉
    expect(metadata?.capabilities).toEqual({ events: { supported: true } });
  });
});
