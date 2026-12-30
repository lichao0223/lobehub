import { API_KEY_PREFIX } from '@lobechat/utils/apiKey';
import { PgDialect } from 'drizzle-orm/pg-core';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { account } from '@/database/schemas/betterAuth';
import { SSO_TICKET_PROVIDER_ID } from '@/libs/better-auth/plugins/sso-ticket/types';
import { TokenKeysUnavailableError } from '@/libs/oidc-provider/tokenKeysError';

import { requireAuth, userAuthMiddleware } from './auth';
import { IM_SERVICE_EXTERNAL_USER_HEADER } from './im-service-auth';
import { requireAnyPermission } from './permission-check';

interface TestHonoEnv {
  Variables: {
    apiKeyScopes: string[] | null | undefined;
    apiKeyWorkspaceId: string | null | undefined;
    authData: unknown;
    authorizationHeader: string | null;
    authType: string | null;
    userId: string | null;
  };
}

const {
  mockApiKeyFindByKey,
  mockApiKeyUpdateLastUsed,
  mockAssertOIDCUserActive,
  mockAuthEnv,
  mockGetServerDB,
  mockExtractBearerToken,
  mockDebugLog,
  mockHasAnyPermission,
  mockResolveImGatewayToken,
  mockServerDB,
  mockValidateApiKeyFormat,
  mockValidateOIDCJWT,
} = vi.hoisted(() => ({
  mockApiKeyFindByKey: vi.fn(),
  mockApiKeyUpdateLastUsed: vi.fn(),
  mockAssertOIDCUserActive: vi.fn(),
  mockAuthEnv: { ENABLE_OIDC: true },
  mockExtractBearerToken: vi.fn(),
  mockGetServerDB: vi.fn(),
  mockDebugLog: vi.fn(),
  mockHasAnyPermission: vi.fn(),
  mockResolveImGatewayToken: vi.fn(),
  mockServerDB: {} as { select?: unknown },
  mockValidateApiKeyFormat: vi.fn(),
  mockValidateOIDCJWT: vi.fn(),
}));

vi.mock('debug', () => ({
  default: vi.fn(() => mockDebugLog),
}));

vi.mock('@/database/core/db-adaptor', () => ({
  getServerDB: mockGetServerDB,
}));

vi.mock('@/database/models/apiKey', () => ({
  ApiKeyModel: class {
    static findByKey = mockApiKeyFindByKey;
    updateLastUsed = mockApiKeyUpdateLastUsed;
  },
}));

vi.mock('@/envs/auth', () => ({
  authEnv: mockAuthEnv,
}));

vi.mock('@/libs/oidc-provider/access-control', () => ({
  assertOIDCUserActive: mockAssertOIDCUserActive,
  revocableIssuedAt: (tokenData: { iat?: unknown; purpose?: unknown }) =>
    tokenData.purpose || typeof tokenData.iat !== 'number' ? undefined : tokenData.iat,
}));

vi.mock('@/libs/oidc-provider/jwt', () => ({
  validateOIDCJWT: mockValidateOIDCJWT,
}));

vi.mock('@/utils/apiKey', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    validateApiKeyFormat: mockValidateApiKeyFormat,
  };
});

vi.mock('@/utils/server/auth', () => ({
  extractBearerToken: mockExtractBearerToken,
}));

vi.mock('@/business/server/adminConsole/imGateway', () => ({
  resolveImGatewayToken: mockResolveImGatewayToken,
}));

vi.mock('@/database/models/rbac', () => ({
  RbacModel: class {
    hasAnyPermission = mockHasAnyPermission;
  },
}));

/**
 * The IM service branch reads one row: the SSO account mapping. `dbQuery` stands
 * for the drizzle query builder and records the table and `where` condition it
 * was asked for, so the test checks the real lookup (which table, which
 * provider id, which account id) instead of mocking the branch under test.
 */
const dbQuery = vi.fn();
const createImServiceDB = () => ({
  select: () => ({
    from: (table: unknown) => ({
      where: (condition: unknown) => ({
        limit: () => dbQuery(table, condition),
      }),
    }),
  }),
});

/** The SQL a drizzle condition compiles to, e.g. `provider_id = $1 …`, with its params. */
const describeCondition = (condition: unknown) =>
  new PgDialect().sqlToQuery(condition as never) as { params: unknown[]; sql: string };

const createApp = () => {
  const app = new Hono<TestHonoEnv>();

  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();

    return c.text(error.message, 500);
  });

  app.use('*', userAuthMiddleware);
  app.get('/api/v1/agent/inbox/runs', requireAuth, (c) => c.json({ userId: c.get('userId') }));
  app.post('/mcp', requireAuth, (c) => c.json({ userId: c.get('userId') }));
  app.post('/mcpx', requireAuth, (c) => c.json({ userId: c.get('userId') }));
  app.get('/api/v1/anthropic/v1/models', (c) =>
    c.json({ authType: c.get('authType'), userId: c.get('userId') }),
  );
  app.get('/protected', requireAuth, (c) =>
    c.json({
      apiKeyWorkspaceId: c.get('apiKeyWorkspaceId') ?? null,
      authType: c.get('authType'),
      userId: c.get('userId'),
    }),
  );

  return app;
};

/**
 * The IM whitelist, mirrored from the real route files (agents, topics, messages,
 * im, runs) so the whitelist and the routes are checked against each other.
 * Each handler answers the user it was called with — proof the user resolved.
 */
const createImRoutesApp = () => {
  const app = new Hono<TestHonoEnv>();

  app.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();

    return c.text(error.message, 500);
  });

  app.use('*', userAuthMiddleware);

  const session = (c: any) =>
    c.json({
      apiKeyScopes: c.get('apiKeyScopes') ?? null,
      apiKeyWorkspaceId: c.get('apiKeyWorkspaceId') ?? null,
      authType: c.get('authType'),
      userId: c.get('userId'),
    });
  const agentRead = requireAnyPermission(['agent:read'], 'no agent read');

  app.get('/api/v1/agents', requireAuth, agentRead, session);
  app.get('/api/v1/agents/:id', requireAuth, agentRead, session);
  app.get('/api/v1/topics', requireAuth, session);
  // Registered before `/:id`, like `topics.route.ts`: Hono runs the first match,
  // so the literal never hides behind the parameter route.
  app.get('/api/v1/topics/search', requireAuth, session);
  app.get('/api/v1/topics/:id', requireAuth, session);
  app.delete('/api/v1/topics/:id', requireAuth, session);
  app.get('/api/v1/messages', requireAuth, session);
  app.post('/api/v1/im/messages', requireAuth, session);
  app.get('/api/v1/im/topics/:topicId/sync', requireAuth, session);
  app.post('/api/v1/im/topics/:topicId/read', requireAuth, session);
  app.get('/api/v1/runs/:id', requireAuth, session);

  // Well-known paths that must stay out of the IM service's reach.
  app.get('/api/v1/agents-foo', requireAuth, session);
  app.get('/api/v1/agents/:id/knowledge', requireAuth, session);
  app.post('/api/v1/topics', requireAuth, session);
  app.patch('/api/v1/topics/:id', requireAuth, session);
  app.get('/api/v1/runs/:id/events', requireAuth, session);
  app.post('/api/v1/agents', requireAuth, session);
  app.get('/api/v1/im/topics/:topicId/sync-foo', requireAuth, session);
  app.get('/api/v1/api-keys', requireAuth, session);

  return app;
};

describe('OpenAPI auth middleware', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthEnv.ENABLE_OIDC = true;
    mockExtractBearerToken.mockReturnValue('oidc-token');
    mockGetServerDB.mockResolvedValue(mockServerDB);
    mockApiKeyFindByKey.mockResolvedValue(null);
    mockApiKeyUpdateLastUsed.mockResolvedValue(undefined);
    mockValidateApiKeyFormat.mockReturnValue(false);
    mockValidateOIDCJWT.mockResolvedValue({
      tokenData: { sub: 'oidc-user' },
      userId: 'oidc-user',
    });
    mockAssertOIDCUserActive.mockResolvedValue(undefined);
    mockHasAnyPermission.mockResolvedValue(true);
    mockResolveImGatewayToken.mockResolvedValue(null);
    dbQuery.mockReset();
  });

  it('should authenticate an active OIDC bearer token', async () => {
    const app = createApp();

    const response = await app.request('/protected', {
      headers: { Authorization: 'Bearer oidc-token' },
    });

    await expect(response.json()).resolves.toEqual({
      apiKeyWorkspaceId: null,
      authType: 'oidc',
      userId: 'oidc-user',
    });
    expect(response.status).toBe(200);
    // The path goes along, so a token for a deployment's own resource stays on that resource.
    expect(mockValidateOIDCJWT).toHaveBeenCalledWith('oidc-token', {
      allowClientCredentials: false,
      allowScopedTokens: true,
      pathname: '/protected',
      verifier: 'openapi',
    });
    expect(mockAssertOIDCUserActive).toHaveBeenCalledWith(mockServerDB, 'oidc-user', {
      issuedAt: undefined,
    });
  });

  it('does not accept an operation token on ordinary OpenAPI routes', async () => {
    mockValidateOIDCJWT.mockResolvedValueOnce({
      tokenData: { purpose: 'hetero-operation', sub: 'oidc-user' },
      userId: 'oidc-user',
    });

    const response = await createApp().request('/protected', {
      headers: { Authorization: 'Bearer operation-token' },
    });

    expect(response.status).toBe(401);
    expect(mockAssertOIDCUserActive).not.toHaveBeenCalled();
  });

  it('does not call a token invalid that nobody could check', async () => {
    mockValidateOIDCJWT.mockRejectedValueOnce(new TokenKeysUnavailableError());

    const response = await createApp().request('/protected', {
      headers: { Authorization: 'Bearer oidc-token' },
    });

    expect(response.status).toBe(503);
  });

  it('should reject an inactive OIDC bearer token without authenticating the request', async () => {
    const app = createApp();
    const inactiveError = Object.assign(new Error('OIDC user is no longer active'), {
      code: 'UNAUTHORIZED',
    });
    mockValidateOIDCJWT.mockResolvedValueOnce({
      tokenData: { sub: 'banned-user' },
      userId: 'banned-user',
    });
    mockAssertOIDCUserActive.mockRejectedValueOnce(inactiveError);

    const response = await app.request('/protected', {
      headers: { Authorization: 'Bearer oidc-token' },
    });

    expect(response.status).toBe(401);
    expect(mockAssertOIDCUserActive).toHaveBeenCalledWith(mockServerDB, 'banned-user', {
      issuedAt: undefined,
    });
  });

  it('should expose the workspace scope of an API Key to downstream middleware', async () => {
    mockExtractBearerToken.mockReturnValueOnce(`${API_KEY_PREFIX}workspacekey01`);
    mockValidateApiKeyFormat.mockReturnValueOnce(true);
    mockApiKeyFindByKey.mockResolvedValueOnce({
      enabled: true,
      expiresAt: null,
      id: 'api-key-1',
      name: 'Workspace key',
      userId: 'user-1',
      workspaceId: 'workspace-1',
    });

    const response = await createApp().request('/protected', {
      headers: { Authorization: `Bearer ${API_KEY_PREFIX}workspacekey01` },
    });

    await expect(response.json()).resolves.toEqual({
      apiKeyWorkspaceId: 'workspace-1',
      authType: 'apikey',
      userId: 'user-1',
    });
    expect(response.status).toBe(200);
  });

  it('should expose a null workspace scope for a personal API Key', async () => {
    mockExtractBearerToken.mockReturnValueOnce(`${API_KEY_PREFIX}personalkey001`);
    mockValidateApiKeyFormat.mockReturnValueOnce(true);
    mockApiKeyFindByKey.mockResolvedValueOnce({
      enabled: true,
      expiresAt: null,
      id: 'api-key-2',
      name: 'Personal key',
      userId: 'user-1',
      workspaceId: null,
    });

    const response = await createApp().request('/protected', {
      headers: { Authorization: `Bearer ${API_KEY_PREFIX}personalkey001` },
    });

    await expect(response.json()).resolves.toEqual({
      apiKeyWorkspaceId: null,
      authType: 'apikey',
      userId: 'user-1',
    });
    expect(response.status).toBe(200);
  });

  describe('x-api-key on the Anthropic-compatible routes', () => {
    const apiKey = `${API_KEY_PREFIX}anthropickey001`;

    beforeEach(() => {
      mockExtractBearerToken.mockReturnValue(undefined);
      mockValidateApiKeyFormat.mockImplementation((key: string) => key.startsWith(API_KEY_PREFIX));
      mockApiKeyFindByKey.mockResolvedValue({
        enabled: true,
        expiresAt: null,
        id: 'api-key-3',
        name: 'Claude Code',
        userId: 'user-1',
        workspaceId: null,
      });
    });

    it('authenticates a LobeHub API key sent the way Anthropic SDKs send theirs', async () => {
      const response = await createApp().request('/api/v1/anthropic/v1/models', {
        headers: { 'x-api-key': apiKey },
      });

      await expect(response.json()).resolves.toEqual({ authType: 'apikey', userId: 'user-1' });
      expect(mockApiKeyFindByKey).toHaveBeenCalledWith(mockServerDB, apiKey);
    });

    it('ignores the header on every other route', async () => {
      const response = await createApp().request('/protected', {
        headers: { 'x-api-key': apiKey },
      });

      expect(response.status).toBe(401);
      expect(mockApiKeyFindByKey).not.toHaveBeenCalled();
    });

    it('leaves an operation token in the header to the relay', async () => {
      const response = await createApp().request('/api/v1/anthropic/v1/models', {
        headers: { 'x-api-key': 'eyJhbGciOiJIUzI1NiJ9.operation.token' },
      });

      await expect(response.json()).resolves.toEqual({ authType: null, userId: null });
      expect(mockApiKeyFindByKey).not.toHaveBeenCalled();
      expect(mockValidateOIDCJWT).not.toHaveBeenCalled();
    });
  });

  it('should re-read API Key authorization changes on every request', async () => {
    mockExtractBearerToken.mockReturnValue(`${API_KEY_PREFIX}workspacekey01`);
    mockValidateApiKeyFormat.mockReturnValue(true);
    mockApiKeyFindByKey
      .mockResolvedValueOnce({
        enabled: true,
        expiresAt: null,
        id: 'api-key-1',
        name: 'Workspace key',
        scopes: ['agent:read'],
        userId: 'user-1',
        workspaceId: 'workspace-1',
      })
      .mockResolvedValueOnce({
        enabled: false,
        expiresAt: null,
        id: 'api-key-1',
        name: 'Workspace key',
        scopes: ['agent:read'],
        userId: 'user-1',
        workspaceId: 'workspace-1',
      });
    const app = createApp();

    expect(
      (
        await app.request('/protected', {
          headers: { Authorization: `Bearer ${API_KEY_PREFIX}workspacekey01` },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.request('/protected', {
          headers: { Authorization: `Bearer ${API_KEY_PREFIX}workspacekey01` },
        })
      ).status,
    ).toBe(401);
    expect(mockApiKeyFindByKey).toHaveBeenCalledTimes(2);
  });

  it('accepts an agent inbox key on the agent inbox only', async () => {
    mockExtractBearerToken.mockReturnValue(`${API_KEY_PREFIX}inboxkey00001`);
    mockValidateApiKeyFormat.mockReturnValue(true);
    mockApiKeyFindByKey.mockResolvedValue({
      enabled: true,
      expiresAt: null,
      id: 'api-key-inbox',
      name: 'Dot inbox',
      scopes: ['agent-inbox:agt_dot'],
      userId: 'user-1',
      workspaceId: null,
    });
    const app = createApp();
    const headers = { Authorization: `Bearer ${API_KEY_PREFIX}inboxkey00001` };

    const inbox = await app.request('/api/v1/agent/inbox/runs', { headers });
    expect(inbox.status).toBe(200);
    expect(await inbox.json()).toEqual({ userId: 'user-1' });

    expect((await app.request('/protected', { headers })).status).toBe(401);
    expect((await app.request('/api/v1/agent/inboxes', { headers })).status).toBe(404);
  });

  it('accepts an agent inbox key on the MCP endpoint, which serves the same inbox', async () => {
    mockExtractBearerToken.mockReturnValue(`${API_KEY_PREFIX}inboxkey00001`);
    mockValidateApiKeyFormat.mockReturnValue(true);
    mockApiKeyFindByKey.mockResolvedValue({
      enabled: true,
      expiresAt: null,
      id: 'api-key-inbox',
      name: 'Dot inbox',
      scopes: ['agent-inbox:agt_dot'],
      userId: 'user-1',
      workspaceId: null,
    });
    const app = createApp();
    const headers = { Authorization: `Bearer ${API_KEY_PREFIX}inboxkey00001` };

    const mcp = await app.request('/mcp', { headers, method: 'POST' });
    expect(mcp.status).toBe(200);
    expect(await mcp.json()).toEqual({ userId: 'user-1' });
    // A path that merely starts with the same letters is not the endpoint.
    expect((await app.request('/mcpx', { headers, method: 'POST' })).status).toBe(401);
  });

  it('should not log API Key fragments', async () => {
    const rawApiKey = 'sk-lh-logregression1';
    mockExtractBearerToken.mockReturnValue(rawApiKey);
    mockValidateApiKeyFormat.mockReturnValue(true);
    mockApiKeyFindByKey.mockResolvedValueOnce({
      enabled: true,
      expiresAt: null,
      id: 'api-key-log',
      name: 'Log regression key',
      userId: 'user-log',
      workspaceId: null,
    });

    const response = await createApp().request('/protected', {
      headers: { Authorization: `Bearer ${rawApiKey}` },
    });

    expect(response.status).toBe(200);
    expect(mockDebugLog).toHaveBeenCalledWith('Bearer token received: present');

    const leakedPrefix = rawApiKey.slice(0, 10);
    for (const value of mockDebugLog.mock.calls.flat()) {
      if (typeof value === 'string') expect(value).not.toContain(leakedPrefix);
    }
  });
});

describe('OpenAPI auth middleware — Yufeng IM service credential', () => {
  const serviceToken = 'im-service-secret-0123456789abcdef';
  const externalUserId = '7477730880005034e17';

  const imHeaders = (token: string = serviceToken) => ({
    Authorization: `Bearer ${token}`,
    [IM_SERVICE_EXTERNAL_USER_HEADER]: externalUserId,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthEnv.ENABLE_OIDC = true;
    mockExtractBearerToken.mockImplementation((header: string | null) =>
      header?.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : null,
    );
    mockGetServerDB.mockResolvedValue(createImServiceDB());
    mockApiKeyFindByKey.mockResolvedValue(null);
    mockValidateApiKeyFormat.mockReturnValue(false);
    mockValidateOIDCJWT.mockResolvedValue({ tokenData: { sub: 'oidc-user' }, userId: 'oidc-user' });
    mockAssertOIDCUserActive.mockResolvedValue(undefined);
    mockHasAnyPermission.mockResolvedValue(true);
    mockResolveImGatewayToken.mockResolvedValue(serviceToken);
    dbQuery.mockReset();
    dbQuery.mockImplementation((table: unknown, condition: unknown) => {
      if (table === account) {
        const { params, sql } = describeCondition(condition);
        // Only the SSO provider's row for the requested account maps to a user.
        const matches =
          sql.includes('provider_id') &&
          sql.includes('account_id') &&
          params[0] === SSO_TICKET_PROVIDER_ID &&
          params[1] === externalUserId;
        return Promise.resolve(matches ? [{ userId: 'local-user-7' }] : []);
      }
      return Promise.resolve([]);
    });
  });

  it('authenticates a valid service token + mapped external user and exposes the local userId', async () => {
    const response = await createImRoutesApp().request('/api/v1/topics', {
      headers: imHeaders(),
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      // Not an API key (no scope narrowing) and no workspace binding, as required.
      apiKeyScopes: null,
      apiKeyWorkspaceId: null,
      authType: 'im_service',
      userId: 'local-user-7',
    });
    expect(mockResolveImGatewayToken).toHaveBeenCalled();
    // The lookup really asked for the tellhow-sso account of the IM user.
    const [table, condition] = dbQuery.mock.calls[0];
    expect(table).toBe(account);
    expect(describeCondition(condition)).toMatchObject({
      params: [SSO_TICKET_PROVIDER_ID, externalUserId],
    });
  });

  it('keeps apiKeyScopes undefined for the IM service credential (RBAC is not skipped by scopes)', async () => {
    const calls: (string[] | null | undefined)[] = [];
    const app = new Hono<TestHonoEnv>();
    app.use('*', userAuthMiddleware);
    app.get('/api/v1/topics', (c) => {
      calls.push(c.get('apiKeyScopes'));
      return c.json({ ok: true });
    });

    const response = await app.request('/api/v1/topics', { headers: imHeaders() });

    expect(response.status).toBe(200);
    expect(calls).toEqual([undefined]);
  });

  it('still runs RBAC against the mapped user (no permission → 403, not a bypass)', async () => {
    mockHasAnyPermission.mockResolvedValueOnce(false);

    const response = await createImRoutesApp().request('/api/v1/agents', {
      headers: imHeaders(),
    });

    expect(response.status).toBe(403);
    expect(mockHasAnyPermission).toHaveBeenCalledWith(['agent:read'], {
      userId: 'local-user-7',
      workspaceId: undefined,
    });
  });

  it('rejects a wrong service token with 401 in the existing ApiError envelope', async () => {
    const response = await createImRoutesApp().request('/api/v1/topics', {
      headers: imHeaders('not-the-service-token'),
    });

    expect(response.status).toBe(401);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      code: 'unauthorized',
      error: 'Invalid IM service token',
      message: 'Invalid IM service token',
      success: false,
    });
    expect(typeof body.timestamp).toBe('string');
    expect(dbQuery).not.toHaveBeenCalled();
  });

  it('rejects a service token of a different length with 401 (no throw from timingSafeEqual)', async () => {
    const response = await createImRoutesApp().request('/api/v1/topics', {
      headers: imHeaders(serviceToken.slice(0, -1)),
    });

    expect(response.status).toBe(401);
    expect(mockApiKeyFindByKey).not.toHaveBeenCalled();
    expect(mockValidateOIDCJWT).not.toHaveBeenCalled();
  });

  it('rejects a service token sent without a Bearer header as 401', async () => {
    const response = await createImRoutesApp().request('/api/v1/topics', {
      headers: { [IM_SERVICE_EXTERNAL_USER_HEADER]: externalUserId },
    });

    expect(response.status).toBe(401);
  });

  it('answers 404 external_user_not_found for an unmapped external user', async () => {
    const response = await createImRoutesApp().request('/api/v1/topics', {
      headers: {
        Authorization: `Bearer ${serviceToken}`,
        [IM_SERVICE_EXTERNAL_USER_HEADER]: 'nobody-signed-in-yet',
      },
    });

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: {
        code: 'external_user_not_found',
        message: 'No local user is linked to external user nobody-signed-in-yet',
      },
    });
  });

  it('refuses paths outside the IM whitelist with 403 forbidden', async () => {
    const app = createImRoutesApp();

    const refused: Array<[string, string]> = [
      ['GET', '/api/v1/agents-foo'],
      ['GET', '/api/v1/agents/agt_1/knowledge'],
      // A literal sibling of `/:id` — its own capability, not a topic id.
      ['GET', '/api/v1/topics/search'],
      ['POST', '/api/v1/agents'],
      ['POST', '/api/v1/topics'],
      ['PATCH', '/api/v1/topics/topic-1'],
      ['GET', '/api/v1/runs/run-1/events'],
      ['GET', '/api/v1/im/topics/topic-1/sync-foo'],
      ['GET', '/api/v1/api-keys'],
    ];

    for (const [method, path] of refused) {
      const response = await app.request(path, { headers: imHeaders(), method });
      expect(response.status, `${method} ${path}`).toBe(403);
      await expect(response.json(), `${method} ${path}`).resolves.toMatchObject({
        error: { code: 'forbidden' },
      });
    }
  });

  it('lets the IM credential reach every whitelisted method + path, and each handler sees the userId', async () => {
    const app = createImRoutesApp();

    const allowed: Array<[string, string]> = [
      ['GET', '/api/v1/agents'],
      ['GET', '/api/v1/agents/agt_1'],
      ['GET', '/api/v1/topics'],
      ['GET', '/api/v1/topics/topic-1'],
      ['DELETE', '/api/v1/topics/topic-1'],
      ['GET', '/api/v1/messages'],
      ['POST', '/api/v1/im/messages'],
      ['GET', '/api/v1/im/topics/topic-1/sync'],
      ['POST', '/api/v1/im/topics/topic-1/read'],
      ['GET', '/api/v1/runs/run-1'],
    ];

    for (const [method, path] of allowed) {
      const response = await app.request(path, { headers: imHeaders(), method });
      expect(response.status, `${method} ${path}`).toBe(200);
      await expect(response.json(), `${method} ${path}`).resolves.toMatchObject({
        authType: 'im_service',
        userId: 'local-user-7',
      });
    }
  });

  it('does not apply the IM whitelist to ordinary authentication', async () => {
    mockExtractBearerToken.mockReturnValue('oidc-token');

    const response = await createApp().request('/protected', {
      headers: { Authorization: 'Bearer oidc-token' },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      authType: 'oidc',
      userId: 'oidc-user',
    });
  });

  it('turns the branch off when no service token is configured in the admin console', async () => {
    mockResolveImGatewayToken.mockResolvedValue(null);
    // The service token is not a JWT either: the normal OIDC branch refuses it.
    mockValidateOIDCJWT.mockRejectedValue(new Error('invalid jwt'));

    const app = createImRoutesApp();
    const response = await app.request('/api/v1/topics', { headers: imHeaders() });

    expect(response.status).toBe(401);
    expect(dbQuery).not.toHaveBeenCalled();
    expect(mockValidateOIDCJWT).toHaveBeenCalledWith(
      serviceToken,
      expect.objectContaining({ pathname: '/api/v1/topics', verifier: 'openapi' }),
    );
  });

  it('does not enter the branch without X-External-User-Id', async () => {
    mockValidateOIDCJWT.mockRejectedValue(new Error('invalid jwt'));

    const response = await createImRoutesApp().request('/api/v1/topics', {
      headers: { Authorization: `Bearer ${serviceToken}` },
    });

    expect(response.status).toBe(401);
    expect(mockResolveImGatewayToken).not.toHaveBeenCalled();
    expect(dbQuery).not.toHaveBeenCalled();
  });
});
