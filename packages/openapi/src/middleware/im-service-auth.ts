import { timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { Context } from 'hono';

import { resolveImGatewayToken } from '@/business/server/adminConsole/imGateway';
import { getServerDB } from '@/database/core/db-adaptor';
import { account } from '@/database/schemas/betterAuth';
import type { LobeChatDatabase } from '@/database/type';
import { SSO_TICKET_PROVIDER_ID } from '@/libs/better-auth/plugins/sso-ticket/types';

import { renderApiError } from '../common/errors';

/**
 * Yufeng IM service credentials for the public API (T-505).
 *
 * The IM server holds one deployment-wide secret, set in the admin console
 * (`admin_console_settings.config.imGateway.token`), and sends it as
 * `Authorization: Bearer <token>` together with the IM user it acts for in
 * `X-External-User-Id`. That header is the SSO account id, so the request
 * becomes the mapped local user's own request: no browser, no session, no
 * workspace binding. RBAC still runs against that user's roles.
 *
 * Only the paths the IM integration needs are reachable with that secret — a
 * leaked service token must not become a full account.
 */

export const IM_SERVICE_AUTH_TYPE = 'im_service';

/** The IM user's SSO account id (`accounts.account_id`). */
export const IM_SERVICE_EXTERNAL_USER_HEADER = 'X-External-User-Id';

/**
 * The whole surface an IM service credential can reach, as `method` + path
 * pattern where `:param` matches exactly one path segment.
 *
 * Checked against `routes/*.route.ts` (agents mounted at `/agents` with `/` and
 * `/:id`, topics `/` and `/:id` for GET and DELETE, messages `/`, the three
 * `/im` endpoints, and the optional `runs/:id` detail).
 *
 * Matching is done against the route Hono will actually run, not the raw URL,
 * so a literal sibling at the same depth (`GET /topics/search`) stays out: it
 * is a different capability, not a topic id.
 */
export const IM_SERVICE_ALLOWED_ROUTES: ReadonlyArray<{ method: string; path: string }> = [
  { method: 'GET', path: '/api/v1/agents' },
  { method: 'GET', path: '/api/v1/agents/:id' },
  { method: 'GET', path: '/api/v1/topics' },
  { method: 'GET', path: '/api/v1/topics/:id' },
  { method: 'DELETE', path: '/api/v1/topics/:id' },
  { method: 'GET', path: '/api/v1/messages' },
  { method: 'POST', path: '/api/v1/im/messages' },
  { method: 'GET', path: '/api/v1/im/topics/:topicId/sync' },
  { method: 'POST', path: '/api/v1/im/topics/:topicId/read' },
  { method: 'GET', path: '/api/v1/runs/:id' },
];

export type ImServiceAuthOutcome =
  | { kind: 'not-im-service' }
  | { kind: 'user'; userId: string }
  | { kind: 'refused'; response: Response };

/** A parameter's name carries no meaning: `/topics/:id` and `/topics/:topicId` are one shape. */
const routeShape = (path: string) =>
  (path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path).replace(/:[^/]+/g, ':');

/**
 * The route Hono will actually run — the first match that is not a middleware
 * wildcard. A literal like `/topics/search` therefore never passes as
 * `/topics/:id`: it is a different capability, not a topic id.
 */
const resolvedRoute = (c: Context) =>
  c.req.matchedRoutes.find((route) => !route.path.includes('*') && route.method !== 'ALL');

/** Is the route this request will run on the IM service whitelist? */
export const isImServicePathAllowed = (c: Context): boolean => {
  const route = resolvedRoute(c);
  if (!route) return false;

  return IM_SERVICE_ALLOWED_ROUTES.some(
    (allowed) =>
      allowed.method === route.method && routeShape(allowed.path) === routeShape(route.path),
  );
};

/** Constant-time compare; a different length is a mismatch, never an exception. */
const tokensMatch = (given: string, expected: string): boolean => {
  const givenBytes = Buffer.from(given);
  const expectedBytes = Buffer.from(expected);

  return givenBytes.length === expectedBytes.length && timingSafeEqual(givenBytes, expectedBytes);
};

/**
 * The IM server branches on `error.code`, so refusals aimed at it carry the
 * nested envelope. 401s keep the API's own `ApiError` body: that is what every
 * other unauthenticated answer on this API looks like.
 */
const imServiceError = (c: Context, status: 403 | 404, code: string, message: string) =>
  c.json({ error: { code, message } }, status);

const unauthorized = (c: Context) =>
  renderApiError(c, { message: 'Invalid IM service token', status: 401 });

/** The local user behind an SSO account id; `undefined` when nobody signed in with it. */
const findLocalUserId = async (
  db: LobeChatDatabase,
  externalUserId: string,
): Promise<string | undefined> => {
  const [row] = await db
    .select({ userId: account.userId })
    .from(account)
    .where(
      and(eq(account.providerId, SSO_TICKET_PROVIDER_ID), eq(account.accountId, externalUserId)),
    )
    .limit(1);

  return row?.userId;
};

/**
 * Resolve an IM service call: the mapped local user, a refusal to answer with,
 * or `not-im-service` when this is an ordinary API key / OIDC request.
 *
 * Throws nothing — `userAuthMiddleware` answers refusals directly, because they
 * do not fit the `HTTPException` → `app.onError` body.
 */
export const resolveImServiceAuth = async (
  c: Context,
  bearerToken: string | null,
): Promise<ImServiceAuthOutcome> => {
  const externalUserId = c.req.header(IM_SERVICE_EXTERNAL_USER_HEADER)?.trim();
  if (!externalUserId) return { kind: 'not-im-service' };

  if (!bearerToken) {
    return { kind: 'refused', response: unauthorized(c) };
  }

  const db = await getServerDB();
  // Reads `admin_console_settings.config.imGateway.token` through
  // `AdminConsoleSettingsModel.getSettings()` (packages/database/src/models/adminConsole.ts)
  // — the same reader the admin console writes with, no cache, no new table.
  const serviceToken = await resolveImGatewayToken(db);
  // Never configured in the admin console: this credential does not exist.
  if (!serviceToken) return { kind: 'not-im-service' };

  if (!tokensMatch(bearerToken, serviceToken)) {
    return { kind: 'refused', response: unauthorized(c) };
  }

  const userId = await findLocalUserId(db, externalUserId);
  if (!userId) {
    return {
      kind: 'refused',
      response: imServiceError(
        c,
        404,
        'external_user_not_found',
        `No local user is linked to external user ${externalUserId}`,
      ),
    };
  }

  // A service credential reaches only the IM surface, whatever user it stands for.
  if (!isImServicePathAllowed(c)) {
    return {
      kind: 'refused',
      response: imServiceError(
        c,
        403,
        'forbidden',
        `IM service credentials cannot call ${c.req.method} ${c.req.path}`,
      ),
    };
  }

  return { kind: 'user', userId };
};
