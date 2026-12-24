// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { deviceGateway } from '@/server/services/deviceGateway';
import {
  resolveMcpClientKinds,
  resolveMcpDeviceFeatures,
} from '@/server/services/deviceGateway/deviceChannels';
import { findPersonalMcpDevice } from '@/server/services/mcp/deviceTunnel';
import { getMcpParamsFingerprint } from '@/server/services/mcp/deviceView';
import { isMcpAppsEnabled } from '@/server/services/mcp/featureGate';

import { ToolExecutionService } from '../index';

const row = vi.hoisted(() => ({ boundDeviceId: '', workspaceId: null as string | null }));
vi.mock('@/database/models/connector', () => ({
  ConnectorModel: vi.fn(function () {
    return {
      resolveToolSets: async () => [
        {
          id: 'c',
          identifier: 'apps',
          isEnabled: true,
          mcpConnectionType: 'stdio',
          metadata: { boundDeviceId: row.boundDeviceId },
          toolIdentifier: 'apps',
          workspaceId: row.workspaceId,
        },
      ],
    };
  }),
}));
vi.mock('@/server/modules/KeyVaultsEncrypt', () => ({
  KeyVaultsGateKeeper: { initWithEnvKey: async () => ({}) },
}));
vi.mock('@/server/services/mcp/featureGate', () => ({ isMcpAppsEnabled: vi.fn() }));
vi.mock('@/server/services/deviceGateway', () => ({
  deviceGateway: { executeMcpCall: vi.fn(), isConfigured: true },
}));
vi.mock('@/server/services/deviceGateway/deviceChannels', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  // These cases hand the run an active device; the pool it is ADDRESSED
  // through is the run's own scope unless resolved otherwise, which is what
  // the module does when no principal lookup is available.
  resolveDevicePool: vi.fn(async (params: any) => ({
    resolved: true,
    workspaceId: params.workspaceId,
  })),
  resolveMcpClientKinds: vi.fn(async () => ['cli']),
  resolveMcpDeviceFeatures: vi.fn(),
}));
vi.mock('@/server/services/deviceGateway/dispatchAuthorization', () => ({
  resolveDeviceDispatchAuthorizationFailure: async () => undefined,
}));
vi.mock('@/server/services/mcp/deviceTunnel', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  findPersonalMcpDevice: vi.fn(),
  resolveBoundMcpDevice: async ({ binding }: any) => ({
    clientKinds: ['cli'],
    deviceId: binding.deviceId,
    workspaceId: binding.workspaceId,
  }),
}));

/** A stdio MCP Apps server, run on the user's device through `lh connect`. */
const stdio = {
  args: ['server.mjs'],
  command: 'node',
  env: { A: '1' },
  name: 'apps',
  type: 'stdio',
};
const payload = {
  apiName: 'show',
  arguments: '{}',
  id: 'call',
  identifier: 'apps',
  type: 'mcp',
} as any;
const run = (
  manifest: Record<string, unknown>,
  workspaceId?: string,
  activeDeviceScope?: 'personal',
) =>
  new ToolExecutionService({
    builtinToolsExecutor: {} as never,
    mcpService: { callTool: vi.fn() } as never,
  }).executeTool(payload, {
    activeDeviceId: 'nas',
    activeDeviceScope,
    serverDB: {},
    toolManifestMap: { apps: manifest },
    userId: 'me',
    ...(workspaceId && { workspaceId }),
  } as any);
const connectorManifest = { connector: { id: 'c', identifier: 'apps' }, mcpParams: stdio };
const sentParams = () => vi.mocked(deviceGateway.executeMcpCall).mock.calls[0][0].params;

describe('ToolExecutionService — MCP Apps views of a tunneled call', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    row.boundDeviceId = '';
    row.workspaceId = null;
    vi.mocked(findPersonalMcpDevice).mockResolvedValue(undefined);
    vi.mocked(isMcpAppsEnabled).mockResolvedValue(true);
    vi.mocked(resolveMcpDeviceFeatures).mockResolvedValue(['apps']);
    vi.mocked(deviceGateway.executeMcpCall).mockResolvedValue({
      content: 'shown',
      state: {
        content: [{ text: 'shown', type: 'text' }],
        mcpApp: { resourceUri: 'ui://apps/view', server: 'fingerprint-of-what-the-device-spawned' },
      },
      success: true,
    });
  });

  it("keeps a connector's view, relayed through the device that ran it", async () => {
    const result = await run(connectorManifest, 'ws1', 'personal');

    expect(sentParams()).toMatchObject({ mcpCall: { mcpApps: true } });
    expect(resolveMcpDeviceFeatures).toHaveBeenCalledWith('me', {
      clientKinds: ['cli'],
      deviceId: 'nas',
      // `workspaceId` stays the RUN's scope; `pool` is the principal the device
      // is addressed through. They agree here because the run's active device
      // was not re-homed, and differ for a shared machine on a personal run.
      pool: { resolved: true, workspaceId: undefined },
      workspaceId: undefined,
    });
    expect(result.content).toBe('shown');
    expect((result.state as any).mcpApp).toEqual({
      relayDeviceId: 'nas',
      resourceUri: 'ui://apps/view',
      server: await getMcpParamsFingerprint(stdio as any),
    });
  });

  it("gives a plain result from a device client that can't serve views", async () => {
    vi.mocked(resolveMcpDeviceFeatures).mockResolvedValue([]);

    const result = await run(connectorManifest);

    expect(sentParams()).not.toHaveProperty('mcpCall');
    expect(result.state).not.toHaveProperty('mcpApp');
  });

  it('gives a plain result while MCP Apps are off, without asking the device', async () => {
    vi.mocked(isMcpAppsEnabled).mockResolvedValue(false);

    const result = await run(connectorManifest);

    expect(resolveMcpDeviceFeatures).not.toHaveBeenCalled();
    expect(sentParams()).not.toHaveProperty('mcpCall');
    expect(result.state).not.toHaveProperty('mcpApp');
  });

  it("drops a plugin's view: no server route reads it back from the device", async () => {
    const result = await run({ mcpParams: stdio });

    expect(sentParams()).not.toHaveProperty('mcpCall');
    expect(result.state).not.toHaveProperty('mcpApp');
  });

  // Only views the connector routes can relay back are kept (resolveConnectorDevice)
  it("drops the view of a shared connector that isn't bound to a device", async () => {
    row.workspaceId = 'ws1';

    const result = await run(connectorManifest, 'ws1');

    expect(deviceGateway.executeMcpCall).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'nas', workspaceId: 'ws1' }),
      undefined,
    );
    expect(sentParams()).not.toHaveProperty('mcpCall');
    expect(result.state).not.toHaveProperty('mcpApp');
  });

  it('does not tunnel an unbound workspace connector to the active personal device', async () => {
    row.workspaceId = 'ws1';

    const result = await run(connectorManifest, 'ws1', 'personal');

    expect(result.success).toBe(false);
    expect(result.content).toContain('Select a device in this workspace');
    expect(deviceGateway.executeMcpCall).not.toHaveBeenCalled();
  });

  it('asks for a new message when the connector device binding changes', async () => {
    row.workspaceId = 'ws1';
    row.boundDeviceId = 'new-device';
    const bound = { ...stdio, boundDevice: { deviceId: 'previous-device', workspaceId: 'ws1' } };

    const result = await run({ ...connectorManifest, mcpParams: bound }, 'ws1', 'personal');

    expect(result.success).toBe(false);
    expect(result.content).toBe(
      'The connector device binding changed. Ask the user to send a new message to retry.',
    );
    expect(deviceGateway.executeMcpCall).not.toHaveBeenCalled();
  });

  // A personal connector carries the caller's own credentials, so a workspace
  // conversation may run it on the workspace device the caller selected.
  it('runs an unbound personal connector on the active workspace device, in its pool', async () => {
    const result = await run(connectorManifest, 'ws1');

    expect(result.success).toBe(true);
    expect(resolveMcpClientKinds).toHaveBeenCalled();
    expect(deviceGateway.executeMcpCall).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'nas', workspaceId: 'ws1' }),
      undefined,
    );
  });

  it('falls back to the caller’s scoped device for a personal connector in a workspace run, addressed through its own pool', async () => {
    vi.mocked(findPersonalMcpDevice).mockResolvedValue({
      clientKinds: ['cli'],
      deviceId: 'shared-nas',
      pool: { resolved: true, workspaceId: 'ws2' },
    });

    const result = await new ToolExecutionService({
      builtinToolsExecutor: {} as never,
      mcpService: { callTool: vi.fn() } as never,
    }).executeTool(payload, {
      serverDB: {},
      toolManifestMap: { apps: connectorManifest },
      userId: 'me',
      workspaceId: 'ws1',
    } as any);

    expect(result.success).toBe(true);
    expect(findPersonalMcpDevice).toHaveBeenCalledWith({}, 'me');
    expect(deviceGateway.executeMcpCall).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'shared-nas', workspaceId: 'ws2' }),
      undefined,
    );
  });

  it('runs a bound personal connector on its device even in workspace device mode', async () => {
    row.boundDeviceId = 'my-laptop';
    const bound = { ...stdio, boundDevice: { deviceId: 'my-laptop' } };

    const result = await run({ ...connectorManifest, mcpParams: bound }, 'ws1');

    expect(result.success).toBe(true);
    expect(deviceGateway.executeMcpCall).toHaveBeenCalledWith(
      expect.objectContaining({ deviceId: 'my-laptop', workspaceId: undefined }),
      undefined,
    );
  });

  it("keeps the view of a shared connector bound to a device, in that device's pool", async () => {
    row.workspaceId = 'ws1';
    row.boundDeviceId = 'ws-nas';
    const bound = { ...stdio, boundDevice: { deviceId: 'ws-nas', workspaceId: 'ws1' } };

    const result = await run({ ...connectorManifest, mcpParams: bound }, 'ws1', 'personal');

    expect((result.state as any).mcpApp).toMatchObject({
      relayDeviceId: 'ws-nas',
      relayWorkspaceId: 'ws1',
    });
  });
});

describe('ToolExecutionService — MCP session owner of a server-side connector call', () => {
  const http = { name: 'apps', type: 'http', url: 'https://mcp.example.com' };

  beforeEach(() => {
    vi.clearAllMocks();
    row.boundDeviceId = '';
    row.workspaceId = null;
    vi.mocked(isMcpAppsEnabled).mockResolvedValue(false);
    (deviceGateway as { isConfigured: boolean }).isConfigured = false;
  });

  it.each([
    { connectorWorkspace: null, expected: undefined },
    { connectorWorkspace: 'ws1', expected: 'ws1' },
  ])(
    "keys the session by the connector's workspace ($connectorWorkspace), as its view calls are",
    async ({ connectorWorkspace, expected }) => {
      row.workspaceId = connectorWorkspace;
      const callTool = vi.fn().mockResolvedValue({ content: 'ok', success: true });

      await new ToolExecutionService({
        builtinToolsExecutor: {} as never,
        mcpService: { callTool } as never,
      }).executeTool(payload, {
        serverDB: {},
        toolManifestMap: { apps: { connector: { id: 'c', identifier: 'apps' }, mcpParams: http } },
        userId: 'me',
        workspaceId: 'ws1',
      } as any);

      expect(callTool).toHaveBeenCalledWith(
        expect.objectContaining({ owner: { userId: 'me', workspaceId: expected } }),
      );
    },
  );
});
