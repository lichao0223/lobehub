import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const callerSpy = vi.fn();

vi.mock('@/database/core/db-adaptor', () => ({ getServerDB: vi.fn(async () => ({})) }));
vi.mock('../services/im.service', () => ({
  ImRestService: class {
    constructor(...args: unknown[]) {
      callerSpy(...args);
    }
    send = async () => ({
      accepted: true,
      operationId: 'op_1',
      topicId: 'tpc_1',
      userMessage: {
        agentId: null,
        content: 'hi',
        createdAt: '2026-12-31T00:00:00.000Z',
        error: false,
        id: 'msg_controller01',
        role: 'user',
      },
    });
  },
}));

const { ImController } = await import('./im.controller');
const { ImSendRequestSchema } = await import('../types/im.type');
const { zValidator } = await import('../common/validator');

const app = new Hono();
app.use('*', async (c, next) => {
  // What `userAuthMiddleware` leaves in the context for each credential kind.
  const authType = c.req.header('x-test-auth-type') ?? 'apikey';
  c.set('userId' as never, 'local-user-1' as never);
  c.set('authType' as never, authType as never);
  c.set('authData' as never, (authType === 'apikey' ? { apiKeyId: 'key_1' } : undefined) as never);
  await next();
});
app.post('/messages', zValidator('json', ImSendRequestSchema), (c) => new ImController().send(c));

const EXTERNAL = '7477730880005034e17';

const send = (
  headers: Record<string, string> = {},
  body: unknown = { agentId: 'agt_1', clientMessageId: 'msg_controller01', content: 'hi' },
) =>
  app.request('/messages', {
    body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', ...headers },
    method: 'POST',
  });

beforeEach(() => {
  callerSpy.mockReset();
});

describe('ImController — X-External-User-Id', () => {
  it('forwards X-External-User-Id only on an im_service credential', async () => {
    const res = await send({ 'X-External-User-Id': EXTERNAL, 'x-test-auth-type': 'im_service' });

    expect(res.status).toBe(200);
    expect(callerSpy).toHaveBeenCalledWith(
      expect.anything(),
      'local-user-1',
      undefined,
      expect.objectContaining({ externalUserId: EXTERNAL }),
    );
  });

  it('drops the header on an ordinary credential', async () => {
    await send({ 'X-External-User-Id': EXTERNAL });

    expect(callerSpy).toHaveBeenCalledWith(
      expect.anything(),
      'local-user-1',
      undefined,
      expect.objectContaining({ apiKeyId: 'key_1', externalUserId: undefined }),
    );
  });

  it('rejects a send without clientMessageId at the route boundary', async () => {
    const res = await send(
      { 'X-External-User-Id': EXTERNAL, 'x-test-auth-type': 'im_service' },
      { agentId: 'agt_1', content: 'hi' },
    );

    expect(res.status).toBe(400);
    expect(callerSpy).not.toHaveBeenCalled();
    await expect(res.json()).resolves.toMatchObject({ code: 'validation_error', success: false });
  });
});
