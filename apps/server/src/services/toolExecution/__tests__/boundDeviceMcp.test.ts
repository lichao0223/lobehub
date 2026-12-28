// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { deviceGateway } from '@/server/services/deviceGateway';
import { getScopedOnlineDevices } from '@/server/services/deviceGateway/scopedDevices';

import { ToolExecutionService } from '../index';

vi.mock('@/server/services/deviceGateway', () => ({
  deviceGateway: {
    executeMcpCall: vi.fn(),
    isConfigured: true,
    queryDeviceList: vi.fn().mockResolvedValue([]),
    readDeviceSystemInfo: vi.fn().mockResolvedValue({ ok: true, systemInfo: {} }),
  },
}));
vi.mock('@/server/services/mcp/featureGate', () => ({
  isMcpAppsEnabled: vi.fn().mockResolvedValue(false),
}));
/**
 * These cases drive a BOUND server, whose device pool the binding already
 * names, so the principal lookup must never be consulted here — a lookup would
 * mean the bound path had started re-deriving a pool it was handed (T-360).
 */
vi.mock('@/server/services/deviceGateway/deviceChannels', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  resolveDevicePool: vi.fn(async (params: any) => ({
    resolved: true,
    workspaceId: params.workspaceId,
  })),
}));
vi.mock('@/server/services/deviceGateway/dispatchAuthorization', () => ({
  resolveDeviceDispatchAuthorizationFailure: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/server/services/deviceGateway/scopedDevices', () => ({
  getScopedOnlineDevices: vi.fn().mockResolvedValue([]),
}));
vi.mock('@/libs/trpc/utils/internalJwt', () => ({
  signMcpDeviceGrant: vi.fn(async () => 'device-grant'),
}));
vi.mock('@/database/models/message', () => ({
  MessageModel: class {
    findToolMessageIdByToolCallId = vi.fn().mockResolvedValue(undefined);
  },
}));
vi.mock('@/server/services/mcp/elicitation/McpElicitationService', () => ({
  McpElicitationService: class {
    messages = { updatePluginState: vi.fn().mockResolvedValue(undefined) };
    ensureToolMessage = vi.fn().mockResolvedValue('tool-msg-1');
  },
}));

/** A device-only MCP server bound to one device runs there and nowhere else. */
describe('ToolExecutionService — MCP bound to a device', () => {
  const makeService = () =>
    new ToolExecutionService({
      builtinToolsExecutor: { execute: vi.fn() } as any,
      mcpService: { callTool: vi.fn() } as any,
    });

  const mcpPayload = {
    apiName: 'do_thing',
    arguments: '{}',
    id: 'tool-call-1',
    identifier: 'my-mcp',
    type: 'mcp',
  } as any;

  const contextWith = (mcpParams: Record<string, unknown>, over: Record<string, unknown> = {}) =>
    ({
      serverDB: {},
      toolManifestMap: { 'my-mcp': { mcpParams } },
      userId: 'user-1',
      ...over,
    }) as any;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(deviceGateway.executeMcpCall).mockResolvedValue({
      content: 'ok',
      success: true,
    } as any);
  });

  const stdio = { args: [], command: 'npx', name: 'my-mcp', type: 'stdio' };

  it("tunnels to the bound device, not the run's device or a newer one", async () => {
    vi.mocked(getScopedOnlineDevices).mockResolvedValue([
      { channels: [{ channel: 'desktop' }], deviceId: 'newest', online: true },
      { channels: [{ channel: 'desktop' }], deviceId: 'nas-box', online: true },
    ] as any);
    const service = makeService();

    const result = await service.executeTool(
      mcpPayload,
      contextWith(
        { ...stdio, boundDevice: { deviceId: 'nas-box' } },
        { activeDeviceId: 'run-device' },
      ),
    );

    expect(result.success).toBe(true);
    expect(deviceGateway.executeMcpCall).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'nas-box', workspaceId: undefined }),
      undefined,
    );
  });

  // A personal connector may be bound to a machine shared into a workspace the
  // caller can see: the device answers under that workspace's pool, which the
  // dispatch must address even though the binding names no workspace.
  it('addresses a shared workspace device bound to a personal connector through its workspace pool', async () => {
    vi.mocked(getScopedOnlineDevices).mockResolvedValue([
      {
        channels: [{ channel: 'desktop' }],
        deviceId: 'shared-nas',
        online: true,
        workspaceId: 'ws-1',
      },
    ] as any);
    const service = makeService();

    const result = await service.executeTool(
      mcpPayload,
      contextWith({ ...stdio, boundDevice: { deviceId: 'shared-nas' } }, { workspaceId: 'ws-1' }),
    );

    expect(result.success).toBe(true);
    expect(getScopedOnlineDevices).toHaveBeenCalledWith({}, 'user-1', undefined);
    expect(deviceGateway.executeMcpCall).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'shared-nas', workspaceId: 'ws-1' }),
      undefined,
    );
  });

  it("addresses the bound workspace device under the connector's workspace in a run with no device", async () => {
    vi.mocked(getScopedOnlineDevices).mockResolvedValue([
      { channels: [{ channel: 'desktop' }], deviceId: 'ws-nas', online: true },
    ] as any);
    const service = makeService();

    const result = await service.executeTool(
      mcpPayload,
      contextWith(
        { ...stdio, boundDevice: { deviceId: 'ws-nas', workspaceId: 'ws-1' } },
        { workspaceId: 'ws-1' },
      ),
    );

    expect(result.success).toBe(true);
    expect(getScopedOnlineDevices).toHaveBeenCalledWith({}, 'user-1', 'ws-1');
    expect(deviceGateway.executeMcpCall).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'ws-nas', workspaceId: 'ws-1' }),
      undefined,
    );
  });

  // Elicitation callbacks are authenticated in the invocation's own scope;
  // the device answers them in its workspace pool. A personal run reaching a
  // shared workspace device must therefore run the call plainly instead of
  // failing every tool on an identity check it can never pass.
  it('omits elicitation when a personal run reaches a shared workspace device', async () => {
    vi.mocked(getScopedOnlineDevices).mockResolvedValue([
      {
        channels: [{ channel: 'desktop' }],
        deviceId: 'shared-nas',
        online: true,
        workspaceId: 'ws-1',
      },
    ] as any);
    const service = makeService();

    const result = await service.executeTool(
      mcpPayload,
      contextWith(
        { ...stdio, boundDevice: { deviceId: 'shared-nas' } },
        { assistantMessageId: 'asst-1', operationId: 'op-1' },
      ),
    );

    expect(result.success).toBe(true);
    const call = vi.mocked(deviceGateway.executeMcpCall).mock.calls[0][0];
    expect(call.workspaceId).toBe('ws-1');
    expect(call.params).not.toHaveProperty('elicitation');
  });

  it("relays elicitation in the device's workspace when the run is in that workspace", async () => {
    vi.mocked(getScopedOnlineDevices).mockResolvedValue([
      {
        channels: [{ channel: 'desktop' }],
        deviceId: 'shared-nas',
        online: true,
        workspaceId: 'ws-1',
      },
    ] as any);
    const service = makeService();

    await service.executeTool(
      mcpPayload,
      contextWith(
        { ...stdio, boundDevice: { deviceId: 'shared-nas' } },
        { assistantMessageId: 'asst-1', operationId: 'op-1', workspaceId: 'ws-1' },
      ),
    );

    const call = vi.mocked(deviceGateway.executeMcpCall).mock.calls[0][0];
    expect((call.params as any).elicitation).toMatchObject({
      delegation: 'device-grant',
      workspaceId: 'ws-1',
    });
  });

  it('fails with the reason instead of falling back when the bound device is offline', async () => {
    vi.mocked(getScopedOnlineDevices).mockResolvedValue([
      { channels: [{ channel: 'desktop' }], deviceId: 'laptop', online: true },
      { deviceId: 'nas-box', friendlyName: 'Office NAS', online: false },
    ] as any);
    const service = makeService();

    const result = await service.executeTool(
      mcpPayload,
      contextWith({ ...stdio, boundDevice: { deviceId: 'nas-box' } }, { activeDeviceId: 'laptop' }),
    );

    expect(deviceGateway.executeMcpCall).not.toHaveBeenCalled();
    expect(result.success).toBe(false);
    expect((result.error as any)?.code).toBe('MCP_BOUND_DEVICE_UNAVAILABLE');
    expect(result.content).toContain('"Office NAS", which is offline');
  });

  // An MCP server is the owner's own process on the machine: no fence holds it.
  it('refuses the call for a visitor behind a fence, device grant or not', async () => {
    const result = await makeService().executeTool(
      mcpPayload,
      contextWith(
        { ...stdio, boundDevice: { deviceId: 'nas-box' } },
        {
          agentShareVisitor: {
            agentId: 'agent-1',
            canUseDevice: true,
            shareId: 'share-1',
            visitorFence: { deviceId: 'nas-box', sharedPaths: [] },
            visitorUserId: 'visitor',
          },
        },
      ),
    );

    expect((result.error as any)?.code).toBe('SHARE_GATE_BLOCKED');
    expect(deviceGateway.executeMcpCall).not.toHaveBeenCalled();
  });
});
