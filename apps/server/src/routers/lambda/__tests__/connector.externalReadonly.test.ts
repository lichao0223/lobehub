// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AgentModel } from '@/database/models/agent';
import { runAsExternalMirror } from '@/database/models/agent/externalGuard';
import { ConnectorModel } from '@/database/models/connector';
import { ConnectorLinkModel } from '@/database/models/connectorLink';
import { ConnectorToolModel } from '@/database/models/connectorTool';
import { PluginModel } from '@/database/models/plugin';
import { WorkspaceModel } from '@/database/models/workspace';

import { connectorRouter } from '../connector';

/**
 * CUST-029：外部（御风镜像）agent 名下的 connector 只读。
 *
 * 这里**不 mock** `externalGuard`，用真实守卫 + 一个只回答
 * `select().from().where().limit()` 的最小 `serverDB` 替身，确认路由层确实在
 * 每个写 procedure 上调用守卫、并且拦截发生在任何副作用之前。
 */

const mocks = vi.hoisted(() => ({
  buildAuthorizationUrl: vi.fn(),
  discoverConnectorOAuth: vi.fn(),
  getConnectorRedirectUri: vi.fn(),
  loadConnectorLinksMap: vi.fn(),
  removeByConnector: vi.fn(),
  resolveConnectorClient: vi.fn(),
  resolveConnectorOAuthScopes: vi.fn(),
  saveConnectorOAuthState: vi.fn(),
  syncConnectorToolsById: vi.fn(),
  toClientInformation: vi.fn(),
}));

vi.mock('@/database/models/agent', () => ({ AgentModel: vi.fn() }));
vi.mock('@/database/models/connector', () => ({ ConnectorModel: vi.fn() }));
vi.mock('@/database/models/connectorLink', () => ({ ConnectorLinkModel: vi.fn() }));
vi.mock('@/database/models/connectorTool', () => ({ ConnectorToolModel: vi.fn() }));
vi.mock('@/database/models/plugin', () => ({ PluginModel: vi.fn() }));
vi.mock('@/database/models/workspace', () => ({
  WorkspaceModel: vi.fn(function () {
    return { getConnectorMemberManage: vi.fn().mockResolvedValue('all_members') };
  }),
}));
vi.mock('@/server/modules/KeyVaultsEncrypt', () => ({
  KeyVaultsGateKeeper: { initWithEnvKey: async () => ({}) },
}));
vi.mock('@/business/server/trpc-middlewares/workspaceAuth', async () => {
  const mod = await vi.importActual<{ trpc: any }>('@/libs/trpc/lambda/init');
  return {
    requireWorkspaceRoleWhenScoped: () => mod.trpc.middleware(async (opts: any) => opts.next()),
    wsCompatProcedure: mod.trpc.procedure,
  };
});
vi.mock('@/libs/trpc/lambda/middleware', () => ({
  serverDatabase: async (opts: any) =>
    opts.next({ ctx: { ...opts.ctx, serverDB: opts.ctx.serverDB ?? {} } }),
}));
vi.mock('@/libs/composio', () => ({
  getComposioClient: () => ({ connectedAccounts: { delete: vi.fn() } }),
}));
vi.mock('@/server/services/inboundWebhook/lifecycle', () => ({
  removeByConnector: mocks.removeByConnector,
  scheduleRefreshByConnector: vi.fn(),
}));
vi.mock('@/server/services/connector/sync', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  syncConnectorToolsById: mocks.syncConnectorToolsById,
}));
vi.mock('@/server/services/connector/links', () => ({
  loadConnectorLinksMap: mocks.loadConnectorLinksMap,
}));
vi.mock('@/server/services/connector/oauth', () => ({
  buildAuthorizationUrl: mocks.buildAuthorizationUrl,
  discoverConnectorOAuth: mocks.discoverConnectorOAuth,
  getConnectorRedirectUri: mocks.getConnectorRedirectUri,
  resolveConnectorClient: mocks.resolveConnectorClient,
  resolveConnectorOAuthScopes: mocks.resolveConnectorOAuthScopes,
  toClientInformation: mocks.toClientInformation,
}));
vi.mock('@/server/services/connector/stateStore', () => ({
  generateConnectorOAuthState: vi.fn(() => 'state-1'),
  readConnectorOAuthCompletion: vi.fn(),
  saveConnectorOAuthState: mocks.saveConnectorOAuthState,
}));

const CONNECTOR_ID = '9f1f6f30-0000-4000-8000-000000000003';
const TOOL_ID = '9f1f6f30-0000-4000-8000-000000000004';
const EXTERNAL_AGENT_ID = 'agt-ext';
const NORMAL_AGENT_ID = 'agt-normal';
const EXTERNAL_METADATA = { externalSource: 'tellhow' };

/** `agents` 查询替身：每次 `select().from().where().limit()` 依次返回一行 metadata。 */
const createDb = (...metadataList: (Record<string, unknown> | null | undefined)[]) => {
  let call = 0;
  return {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => ({
          limit: vi.fn(async () => {
            const metadata = metadataList[Math.min(call++, metadataList.length - 1)];
            return metadata == null ? [] : [{ metadata }];
          }),
        })),
      })),
    })),
  } as any;
};

const externalDb = () => createDb(EXTERNAL_METADATA);
const normalDb = () => createDb({});

const createCaller = (serverDB: any, extra: Record<string, unknown> = {}) =>
  connectorRouter.createCaller({ serverDB, userId: 'me', ...extra } as any);

const externalError = {
  cause: { data: { agentId: EXTERNAL_AGENT_ID, code: 'AGENT_EXTERNAL_READONLY' } },
  code: 'FORBIDDEN',
};

const connectorRow = (overrides: Record<string, unknown> = {}) => ({
  agentId: EXTERNAL_AGENT_ID,
  id: CONNECTOR_ID,
  identifier: 'my-mcp',
  mcpConnectionType: 'http',
  mcpServerUrl: 'https://mcp.example.com/mcp',
  metadata: {},
  name: 'External MCP',
  oidcConfig: { scheme: 'dcr' },
  sourceType: 'custom',
  userId: 'me',
  visibility: 'public',
  ...overrides,
});

describe('connectorRouter external readonly guard', () => {
  let connectorModelMock: any;
  let connectorToolModelMock: any;
  let connectorLinkModelMock: any;
  let agentModelMock: any;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.resolveConnectorClient.mockResolvedValue({
      clientId: 'client-1',
      clientSecret: 'secret-1',
      scheme: 'dcr',
      tokenEndpointAuthMethod: 'none',
    });
    mocks.discoverConnectorOAuth.mockResolvedValue({
      authorizationServerUrl: 'https://as.example.com',
      metadata: {
        authorization_endpoint: 'https://as.example.com/authorize',
        token_endpoint: 'https://as.example.com/token',
      },
    });
    mocks.buildAuthorizationUrl.mockResolvedValue({
      authorizationUrl: 'https://as.example.com/authorize?x=1',
      codeVerifier: 'verifier',
    });
    mocks.resolveConnectorOAuthScopes.mockReturnValue([]);
    mocks.toClientInformation.mockReturnValue({});
    mocks.loadConnectorLinksMap.mockResolvedValue(new Map());
    mocks.saveConnectorOAuthState.mockResolvedValue(undefined);
    mocks.syncConnectorToolsById.mockResolvedValue({ toolCount: 1 });
    mocks.removeByConnector.mockResolvedValue(undefined);

    connectorModelMock = {
      delete: vi.fn().mockResolvedValue(undefined),
      findById: vi.fn(),
      findScopedByIdentifier: vi.fn().mockResolvedValue(null),
      moveToBaseUnlessIdentifierHeld: vi.fn().mockResolvedValue({ moved: true }),
      update: vi.fn().mockResolvedValue(true),
      updateStatus: vi.fn().mockResolvedValue(undefined),
    };
    connectorToolModelMock = {
      findById: vi.fn(),
      queryByConnector: vi.fn().mockResolvedValue([]),
      updatePermission: vi.fn().mockResolvedValue(undefined),
      upsertMany: vi.fn().mockResolvedValue(undefined),
    };
    connectorLinkModelMock = {
      findById: vi.fn().mockResolvedValue({ id: 'lnk-1', userId: 'me' }),
      remove: vi.fn().mockResolvedValue({ remaining: 0 }),
      rename: vi.fn().mockResolvedValue(undefined),
    };
    agentModelMock = {
      existsOwnedById: vi.fn().mockResolvedValue(true),
      getAgentConfigById: vi.fn().mockResolvedValue(undefined),
      getAgentVisibility: vi.fn().mockResolvedValue('private'),
      update: vi.fn().mockResolvedValue(undefined),
    };

    vi.mocked(ConnectorModel).mockImplementation(function () {
      return connectorModelMock;
    });
    vi.mocked(ConnectorToolModel).mockImplementation(function () {
      return connectorToolModelMock;
    });
    vi.mocked(ConnectorLinkModel).mockImplementation(function () {
      return connectorLinkModelMock;
    });
    vi.mocked(AgentModel).mockImplementation(function () {
      return agentModelMock;
    });
    vi.mocked(WorkspaceModel).mockImplementation(function () {
      return { getConnectorMemberManage: vi.fn().mockResolvedValue('all_members') } as any;
    });
    vi.mocked(PluginModel).mockImplementation(function () {
      return {} as any;
    });
  });

  describe('update', () => {
    it('blocks an external agent connector before any write', async () => {
      connectorModelMock.findById.mockResolvedValue(connectorRow());

      await expect(
        createCaller(externalDb()).update({ id: CONNECTOR_ID, patch: { name: 'changed' } }),
      ).rejects.toMatchObject(externalError);
      expect(connectorModelMock.update).not.toHaveBeenCalled();
    });

    it('allows a normal agent connector', async () => {
      connectorModelMock.findById.mockResolvedValue(connectorRow({ agentId: NORMAL_AGENT_ID }));

      await expect(
        createCaller(normalDb()).update({ id: CONNECTOR_ID, patch: { name: 'changed' } }),
      ).resolves.toBeUndefined();
      expect(connectorModelMock.update).toHaveBeenCalled();
    });

    it('does not guard a base connector (agentId null) and never reads agents', async () => {
      connectorModelMock.findById.mockResolvedValue(connectorRow({ agentId: null }));
      const db = { select: vi.fn() };

      await expect(
        createCaller(db).update({ id: CONNECTOR_ID, patch: { name: 'changed' } }),
      ).resolves.toBeUndefined();
      expect(db.select).not.toHaveBeenCalled();
      expect(connectorModelMock.update).toHaveBeenCalled();
    });

    it('lets the mirror sync scope write through', async () => {
      connectorModelMock.findById.mockResolvedValue(connectorRow());

      await expect(
        runAsExternalMirror(() =>
          createCaller({}).update({ id: CONNECTOR_ID, patch: { name: 'synced' } }),
        ),
      ).resolves.toBeUndefined();
      expect(connectorModelMock.update).toHaveBeenCalled();
    });
  });

  it('blocks delete before any side effect', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow());

    await expect(createCaller(externalDb()).delete({ id: CONNECTOR_ID })).rejects.toMatchObject(
      externalError,
    );
    expect(connectorModelMock.delete).not.toHaveBeenCalled();
    expect(mocks.removeByConnector).not.toHaveBeenCalled();
  });

  it('allows delete for a normal agent connector', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow({ agentId: NORMAL_AGENT_ID }));

    await expect(createCaller(normalDb()).delete({ id: CONNECTOR_ID })).resolves.toBeUndefined();
    expect(connectorModelMock.delete).toHaveBeenCalledWith(CONNECTOR_ID);
  });

  it('blocks syncTools before listing remote tools', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow());

    await expect(createCaller(externalDb()).syncTools({ id: CONNECTOR_ID })).rejects.toMatchObject(
      externalError,
    );
    expect(mocks.syncConnectorToolsById).not.toHaveBeenCalled();
  });

  it('allows syncTools for a normal agent connector', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow({ agentId: NORMAL_AGENT_ID }));

    await expect(createCaller(normalDb()).syncTools({ id: CONNECTOR_ID })).resolves.toEqual({
      toolCount: 1,
    });
    expect(mocks.syncConnectorToolsById).toHaveBeenCalledWith(
      CONNECTOR_ID,
      expect.anything(),
      expect.anything(),
    );
  });

  it('blocks resetPermissions before touching tool rows', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow());

    await expect(
      createCaller(externalDb()).resetPermissions({ id: CONNECTOR_ID }),
    ).rejects.toMatchObject(externalError);
    expect(connectorToolModelMock.queryByConnector).not.toHaveBeenCalled();
    expect(connectorToolModelMock.updatePermission).not.toHaveBeenCalled();
  });

  it('allows resetPermissions for a normal agent connector', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow({ agentId: NORMAL_AGENT_ID }));

    await expect(createCaller(normalDb()).resetPermissions({ id: CONNECTOR_ID })).resolves.toEqual({
      toolCount: 0,
    });
  });

  it('blocks updateToolPermission through the owning connector', async () => {
    connectorToolModelMock.findById.mockResolvedValue({
      id: TOOL_ID,
      userConnectorId: CONNECTOR_ID,
    });
    connectorModelMock.findById.mockResolvedValue(connectorRow());

    await expect(
      createCaller(externalDb()).updateToolPermission({
        permission: 'disabled' as any,
        toolId: TOOL_ID,
      }),
    ).rejects.toMatchObject(externalError);
    expect(connectorToolModelMock.updatePermission).not.toHaveBeenCalled();
  });

  it('allows updateToolPermission for a normal agent connector', async () => {
    connectorToolModelMock.findById.mockResolvedValue({
      id: TOOL_ID,
      userConnectorId: CONNECTOR_ID,
    });
    connectorModelMock.findById.mockResolvedValue(connectorRow({ agentId: NORMAL_AGENT_ID }));

    await expect(
      createCaller(normalDb()).updateToolPermission({
        permission: 'disabled' as any,
        toolId: TOOL_ID,
      }),
    ).resolves.toBeUndefined();
    expect(connectorToolModelMock.updatePermission).toHaveBeenCalledWith(TOOL_ID, 'disabled');
  });

  it('blocks syncToolsFromClientById before rewriting tool rows', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow());

    await expect(
      createCaller(externalDb()).syncToolsFromClientById({
        id: CONNECTOR_ID,
        tools: [{ toolName: 'search' }],
      }),
    ).rejects.toMatchObject(externalError);
    expect(connectorToolModelMock.upsertMany).not.toHaveBeenCalled();
    expect(connectorModelMock.updateStatus).not.toHaveBeenCalled();
  });

  it('allows syncToolsFromClientById for a normal agent connector', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow({ agentId: NORMAL_AGENT_ID }));

    await expect(
      createCaller(normalDb()).syncToolsFromClientById({
        id: CONNECTOR_ID,
        tools: [{ toolName: 'search' }],
      }),
    ).resolves.toEqual({ toolCount: 1 });
    expect(connectorToolModelMock.upsertMany).toHaveBeenCalled();
    expect(connectorModelMock.updateStatus).toHaveBeenCalledWith(CONNECTOR_ID, 'connected');
  });

  it('blocks bindAgent when the source connector belongs to an external agent', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow());
    // first read: target normal agent metadata; second read: source external connector's agent
    const db = createDb({}, EXTERNAL_METADATA);

    await expect(
      createCaller(db).bindAgent({ agentId: NORMAL_AGENT_ID, connectorId: CONNECTOR_ID }),
    ).rejects.toMatchObject(externalError);
    expect(connectorModelMock.update).not.toHaveBeenCalled();
  });

  it('blocks unbindAgent for an external agent connector', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow());

    await expect(
      createCaller(externalDb()).unbindAgent({ connectorId: CONNECTOR_ID }),
    ).rejects.toMatchObject(externalError);
    expect(connectorModelMock.moveToBaseUnlessIdentifierHeld).not.toHaveBeenCalled();
  });

  it('allows unbindAgent for a normal agent connector', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow({ agentId: NORMAL_AGENT_ID }));

    await expect(
      createCaller(normalDb()).unbindAgent({ connectorId: CONNECTOR_ID }),
    ).resolves.toEqual({ id: CONNECTOR_ID });
    expect(connectorModelMock.moveToBaseUnlessIdentifierHeld).toHaveBeenCalledWith(
      CONNECTOR_ID,
      'my-mcp',
    );
  });

  it('blocks unmountFromAgent for a connector owned by an external agent', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow({ agentId: EXTERNAL_AGENT_ID }));

    await expect(
      createCaller(externalDb()).unmountFromAgent({ connectorId: CONNECTOR_ID }),
    ).rejects.toMatchObject(externalError);
    expect(connectorModelMock.update).not.toHaveBeenCalled();
  });

  it('blocks unmountFromAgent when a base connector is mounted on an external agent', async () => {
    connectorModelMock.findById.mockResolvedValue(
      connectorRow({
        agentId: null,
        metadata: { avatar: '🔌', mountedByAgentId: EXTERNAL_AGENT_ID },
      }),
    );

    await expect(
      createCaller(externalDb()).unmountFromAgent({ connectorId: CONNECTOR_ID }),
    ).rejects.toMatchObject(externalError);
    expect(connectorModelMock.update).not.toHaveBeenCalled();
  });

  it('allows unmountFromAgent for a normal mounted connector', async () => {
    connectorModelMock.findById.mockResolvedValue(
      connectorRow({
        agentId: null,
        metadata: { avatar: '🔌', mountedByAgentId: NORMAL_AGENT_ID },
      }),
    );

    await expect(
      createCaller(normalDb()).unmountFromAgent({ connectorId: CONNECTOR_ID }),
    ).resolves.toEqual({ id: CONNECTOR_ID });
    expect(connectorModelMock.update).toHaveBeenCalledWith(CONNECTOR_ID, {
      metadata: { avatar: '🔌' },
    });
  });

  it('blocks startOAuth before OAuth discovery or config writes', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow());

    await expect(createCaller(externalDb()).startOAuth({ id: CONNECTOR_ID })).rejects.toMatchObject(
      externalError,
    );
    expect(mocks.discoverConnectorOAuth).not.toHaveBeenCalled();
    expect(connectorModelMock.update).not.toHaveBeenCalled();
    expect(mocks.saveConnectorOAuthState).not.toHaveBeenCalled();
  });

  it('allows startOAuth for a normal agent connector', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow({ agentId: NORMAL_AGENT_ID }));

    await expect(createCaller(normalDb()).startOAuth({ id: CONNECTOR_ID })).resolves.toEqual({
      authorizationUrl: 'https://as.example.com/authorize?x=1',
      // The caller waits for the result at the connector callback page
      // (upstream `accounts.startOAuth` has returned it since #25743).
      callbackUrl: expect.stringMatching(/\/oauth\/connector\/callback$/),
      flowId: 'state-1',
    });
    expect(connectorModelMock.update).toHaveBeenCalled();
  });

  it('blocks renameLink for an external agent connector', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow());

    await expect(
      createCaller(externalDb()).renameLink({
        id: CONNECTOR_ID,
        linkId: 'lnk-1',
        name: 'Renamed',
      }),
    ).rejects.toMatchObject(externalError);
    expect(connectorLinkModelMock.rename).not.toHaveBeenCalled();
  });

  it('allows renameLink for a normal agent connector', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow({ agentId: NORMAL_AGENT_ID }));

    await expect(
      createCaller(normalDb()).renameLink({
        id: CONNECTOR_ID,
        linkId: 'lnk-1',
        name: 'Renamed',
      }),
    ).resolves.toBeUndefined();
    expect(connectorLinkModelMock.rename).toHaveBeenCalledWith(CONNECTOR_ID, 'lnk-1', 'Renamed');
  });

  it('blocks deleteLink for an external agent connector', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow());

    await expect(
      createCaller(externalDb()).deleteLink({ id: CONNECTOR_ID, linkId: 'lnk-1' }),
    ).rejects.toMatchObject(externalError);
    expect(connectorLinkModelMock.remove).not.toHaveBeenCalled();
  });

  it('allows deleteLink for a normal agent connector', async () => {
    connectorModelMock.findById.mockResolvedValue(connectorRow({ agentId: NORMAL_AGENT_ID }));

    await expect(
      createCaller(normalDb()).deleteLink({ id: CONNECTOR_ID, linkId: 'lnk-1' }),
    ).resolves.toBeUndefined();
    expect(connectorLinkModelMock.remove).toHaveBeenCalledWith(CONNECTOR_ID, 'lnk-1');
  });
});
