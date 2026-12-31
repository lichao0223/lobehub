import { LOADING_FLAT } from '@lobechat/const';
import type { ImCallbackEventStatus } from '@lobechat/types';
import { and, asc, desc, eq, getTableColumns, inArray, lte, sql } from 'drizzle-orm';

import type { ImCallbackConfig } from '@/business/server/adminConsole/imGateway';
import { resolveImCallbackConfig } from '@/business/server/adminConsole/imGateway';
import { agentOperations, imCallbackOutbox, messages, messagesFiles } from '@/database/schemas';
import type { ImCallbackOutboxItem } from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';

import {
  buildImCallbackBody,
  classifyImCallbackError,
  classifyImCallbackResponse,
  IM_CALLBACK_TIMEOUT_MS,
  imCallbackHeaders,
  parseImCallbackJson,
  planImCallbackRetry,
  type ImCallbackDeliveryOutcome,
} from './protocol';

/**
 * The outbox worker: turns `awaiting` rows into signed callback events and
 * posts `pending` events that are due.
 *
 * One row is one run's terminal event. `awaiting` rows wait for the run to
 * settle and for its assistant reply to become readable; once the body is
 * serialized (`pending`) it is never rebuilt — a retry only re-signs the same
 * bytes with a fresh timestamp. `stopped` (a 3xx/4xx the receiver rejected)
 * and `exhausted` (the 8 retries are used) keep the event for a manual replay.
 */

export const IM_CALLBACK_POLL_INTERVAL_MS = 5_000;
/** Rows handled per tick and direction; a backlog drains over several ticks. */
const TICK_BATCH = 20;
const ASSISTANT_COLUMNS = {
  content: messages.content,
  error: messages.error,
  hasFiles: sql<boolean>`exists (select 1 from ${messagesFiles} where ${messagesFiles.messageId} = ${messages.id})`,
  id: messages.id,
};

type AssistantRow = {
  content: string | null;
  error: unknown;
  hasFiles: boolean;
  id: string;
};

/** The terminal operation status each callback `status` reports. */
const EVENT_STATUS_BY_OPERATION: Partial<Record<string, ImCallbackEventStatus>> = {
  abandoned: 'failed',
  done: 'completed',
  error: 'failed',
  interrupted: 'cancelled',
};

/** A reply bubble the IM sync endpoint would also show: says something, or carries files. */
const hasReadableReply = (assistant: AssistantRow) => {
  if (assistant.hasFiles) return true;
  const content = (assistant.content ?? '').trim();

  return content !== '' && content !== LOADING_FLAT;
};

/** The run's assistant row: the id the send recorded, else the placeholder it created. */
const findAssistantMessage = async (
  db: LobeChatDatabase,
  row: ImCallbackOutboxItem,
): Promise<AssistantRow | undefined> => {
  const [assistant] = await db
    .select(ASSISTANT_COLUMNS)
    .from(messages)
    .where(
      and(
        eq(messages.role, 'assistant'),
        eq(messages.topicId, row.topicId),
        row.assistantMessageId
          ? eq(messages.id, row.assistantMessageId)
          : eq(messages.parentId, row.userMessageId),
      ),
    )
    .orderBy(desc(messages.createdAt))
    .limit(1);

  return assistant;
};

/**
 * `awaiting` → `pending`: once the operation settled and the reply (completed /
 * failed) is readable, build the event once. A row whose run is still going or
 * whose reply is not committed yet simply stays `awaiting` for the next tick.
 */
const resolveAwaiting = async (db: LobeChatDatabase, at: Date) => {
  const rows = await db
    .select({
      ...getTableColumns(imCallbackOutbox),
      operationCompletedAt: agentOperations.completedAt,
      operationStatus: agentOperations.status,
      operationUpdatedAt: agentOperations.updatedAt,
    })
    .from(imCallbackOutbox)
    .innerJoin(agentOperations, eq(agentOperations.id, imCallbackOutbox.operationId))
    .where(
      and(
        eq(imCallbackOutbox.state, 'awaiting'),
        inArray(agentOperations.status, ['done', 'error', 'abandoned', 'interrupted']),
      ),
    )
    .orderBy(asc(imCallbackOutbox.createdAt))
    .limit(TICK_BATCH);

  for (const row of rows) {
    const eventStatus = EVENT_STATUS_BY_OPERATION[row.operationStatus];
    if (!eventStatus) continue;

    let assistantMessageId: string | undefined;
    if (eventStatus !== 'cancelled') {
      const assistant = await findAssistantMessage(db, row);
      if (!assistant) continue;

      // `failed` is reported only once the error reply is committed; `completed`
      // only once the final reply is readable.
      if (eventStatus === 'failed') {
        if (assistant.error === null) continue;
      } else if (assistant.error !== null || !hasReadableReply(assistant)) {
        continue;
      }
      assistantMessageId = assistant.id;
    }

    const occurredAt = row.operationCompletedAt ?? row.operationUpdatedAt ?? at;
    const body = buildImCallbackBody({
      agentId: row.agentId,
      ...(assistantMessageId ? { assistantMessageId } : {}),
      clientMessageId: row.clientMessageId,
      eventId: row.eventId,
      externalUserId: row.externalUserId,
      occurredAt: occurredAt.toISOString(),
      operationId: row.operationId,
      status: eventStatus,
      topicId: row.topicId,
      userMessageId: row.userMessageId,
    });

    await db
      .update(imCallbackOutbox)
      .set({
        assistantMessageId: assistantMessageId ?? null,
        body,
        eventStatus,
        nextAttemptAt: at,
        occurredAt,
        state: 'pending',
      })
      .where(
        and(eq(imCallbackOutbox.eventId, row.eventId), eq(imCallbackOutbox.state, 'awaiting')),
      );
  }
};

/** One signed POST. Everything a delivery does on the wire lives here. */
const postImCallback = async (
  row: ImCallbackOutboxItem & { body: string },
  config: ImCallbackConfig,
  fetchImpl: typeof fetch,
  timestamp: number,
): Promise<ImCallbackDeliveryOutcome> => {
  const startedAt = Date.now();

  try {
    const response = await fetchImpl(config.url, {
      body: row.body,
      headers: imCallbackHeaders({
        body: row.body,
        keyId: config.keyId,
        secret: config.secret,
        timestamp,
      }),
      method: 'POST',
      // The callback URL is fixed operator config: a redirect is a misconfiguration.
      redirect: 'error',
      signal: AbortSignal.timeout(IM_CALLBACK_TIMEOUT_MS),
    });
    const text = await response.text().catch(() => '');

    return classifyImCallbackResponse({
      body: parseImCallbackJson(text),
      durationMs: Date.now() - startedAt,
      eventId: row.eventId,
      retryAfter: response.headers.get('retry-after'),
      status: response.status,
    });
  } catch (error) {
    return classifyImCallbackError(error, Date.now() - startedAt);
  }
};

/** Land one attempt on the outbox row: delivered, still pending, stopped or exhausted. */
const applyOutcome = async (
  db: LobeChatDatabase,
  row: ImCallbackOutboxItem,
  outcome: ImCallbackDeliveryOutcome,
  at: Date,
) => {
  const attempt = {
    lastAttemptAt: at,
    lastDurationMs: outcome.durationMs,
    lastHttpStatus: outcome.httpStatus,
  };
  const where = and(
    eq(imCallbackOutbox.eventId, row.eventId),
    eq(imCallbackOutbox.state, 'pending'),
  );

  if (outcome.kind === 'delivered') {
    await db
      .update(imCallbackOutbox)
      .set({
        ...attempt,
        attempts: row.attempts + 1,
        deliveredAt: at,
        lastDuplicate: outcome.duplicate,
        lastErrorCode: null,
        nextAttemptAt: null,
        state: 'delivered',
      })
      .where(where);
    return;
  }

  if (outcome.kind === 'stop') {
    await db
      .update(imCallbackOutbox)
      .set({
        ...attempt,
        attempts: row.attempts + 1,
        lastErrorCode: outcome.errorCode,
        nextAttemptAt: null,
        state: 'stopped',
      })
      .where(where);
    console.error(
      `[im-callback] stopped event=${row.eventId} operation=${row.operationId} http=${outcome.httpStatus} code=${outcome.errorCode} attempts=${row.attempts + 1} durationMs=${outcome.durationMs}`,
    );
    return;
  }

  const plan = planImCallbackRetry({
    attempts: row.attempts,
    now: at,
    retryAfterMs: outcome.retryAfterMs,
  });

  if (plan.exhausted) {
    await db
      .update(imCallbackOutbox)
      .set({
        ...attempt,
        attempts: plan.attempts,
        lastErrorCode: outcome.errorCode,
        nextAttemptAt: null,
        state: 'exhausted',
      })
      .where(where);
    console.error(
      `[im-callback] retries exhausted event=${row.eventId} operation=${row.operationId} http=${outcome.httpStatus} code=${outcome.errorCode} attempts=${plan.attempts} durationMs=${outcome.durationMs}`,
    );
    return;
  }

  await db
    .update(imCallbackOutbox)
    .set({
      ...attempt,
      attempts: plan.attempts,
      lastErrorCode: outcome.errorCode,
      nextAttemptAt: plan.nextAttemptAt,
    })
    .where(where);
};

/** Post every `pending` event whose `next_attempt_at` has come. */
const deliverDue = async (db: LobeChatDatabase, at: Date, fetchImpl: typeof fetch) => {
  const due = await db
    .select()
    .from(imCallbackOutbox)
    .where(and(eq(imCallbackOutbox.state, 'pending'), lte(imCallbackOutbox.nextAttemptAt, at)))
    .orderBy(asc(imCallbackOutbox.nextAttemptAt))
    .limit(TICK_BATCH);

  if (due.length === 0) return;

  const config = await resolveImCallbackConfig(db);
  // No callback target configured (yet): the events stay queued for when it is saved.
  if (!config) return;

  const timestamp = Math.floor(at.getTime() / 1000);

  for (const row of due) {
    if (!row.body) continue;
    const outcome = await postImCallback({ ...row, body: row.body }, config, fetchImpl, timestamp);
    await applyOutcome(db, row, outcome, at);
  }
};

export interface ImCallbackTickOptions {
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

/** One worker pass: resolve settled runs, then deliver the events that are due. */
export const runImCallbackTick = async (
  db: LobeChatDatabase,
  { fetchImpl = fetch, now = () => new Date() }: ImCallbackTickOptions = {},
): Promise<void> => {
  const at = now();
  await resolveAwaiting(db, at);
  await deliverDue(db, at, fetchImpl);
};

export interface StartImCallbackWorkerOptions extends ImCallbackTickOptions {
  intervalMs?: number;
}

/**
 * In-process poller started with the server (`bootstrapServer`). One tick at a
 * time: an interval that fires while a tick is still in flight is a no-op.
 */
export const startImCallbackWorker = (
  db: LobeChatDatabase,
  { intervalMs = IM_CALLBACK_POLL_INTERVAL_MS, ...options }: StartImCallbackWorkerOptions = {},
): (() => void) => {
  let inFlight = false;

  const tick = async () => {
    if (inFlight) return;
    inFlight = true;
    try {
      await runImCallbackTick(db, options);
    } catch (error) {
      console.error('[im-callback] worker tick failed', error);
    } finally {
      inFlight = false;
    }
  };

  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
  void tick();

  return () => clearInterval(timer);
};
