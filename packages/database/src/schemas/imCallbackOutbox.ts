import type { ImCallbackEventStatus, ImCallbackState } from '@lobechat/types';
import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, text } from 'drizzle-orm/pg-core';

import { createdAt, timestamptz, updatedAt } from './_helpers';

/**
 * Outbox of Yufeng IM hub callback events (CUST-037).
 *
 * One row per run started by `POST /api/v1/im/messages` for a personal agent.
 * Rows are written at acceptance (`state = 'awaiting'`) and resolved by the
 * in-process worker once the run reaches a terminal state: the event body is
 * serialized once (`body`), then posted until acknowledged or stopped. The
 * outbox is the durable record the protocol requires — an event survives a
 * restart, and a retry re-signs the same bytes rather than re-running anything.
 */
export const imCallbackOutbox = pgTable(
  'im_callback_outbox',
  {
    /** The protocol's `eventId` (`evt_…`), minted once and unchanged by retries. */
    eventId: text('event_id').primaryKey().notNull(),
    /** The run this event reports; at most one event per run. */
    operationId: text('operation_id').notNull().unique(),

    userId: text('user_id').notNull(),
    agentId: text('agent_id').notNull(),
    topicId: text('topic_id').notNull(),
    /** `X-External-User-Id` the IM server sent; echoed back on the event. */
    externalUserId: text('external_user_id').notNull(),
    clientMessageId: text('client_message_id').notNull(),
    userMessageId: text('user_message_id').notNull(),
    /** The run's final assistant message; null until resolved (always absent for cancelled). */
    assistantMessageId: text('assistant_message_id'),

    /** Terminal state reported for the run: completed | failed | cancelled. */
    eventStatus: text('event_status').$type<ImCallbackEventStatus>(),
    state: text('state').$type<ImCallbackState>().notNull().default('awaiting'),
    /** Exact JSON bytes posted — serialized once, re-signed on every retry. */
    body: text('body'),
    /** When the run settled; part of the body and unchanged by retries. */
    occurredAt: timestamptz('occurred_at'),

    /** Deliveries already tried; the first attempt happens at `attempts = 0`. */
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamptz('next_attempt_at'),
    lastAttemptAt: timestamptz('last_attempt_at'),
    lastHttpStatus: integer('last_http_status'),
    /** `duplicate` of a valid HTTP 200 ack; null while unacknowledged. */
    lastDuplicate: boolean('last_duplicate'),
    /** `invalid_signature`, `task_pending`, `network_error`, … (null after success). */
    lastErrorCode: text('last_error_code'),
    lastDurationMs: integer('last_duration_ms'),
    deliveredAt: timestamptz('delivered_at'),

    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index('im_callback_outbox_due_idx').on(t.state, t.nextAttemptAt),
    index('im_callback_outbox_state_created_idx').on(t.state, t.createdAt),
    check(
      'im_callback_outbox_event_status_check',
      sql`${t.eventStatus} IN ('completed', 'failed', 'cancelled')`,
    ),
    check(
      'im_callback_outbox_state_check',
      sql`${t.state} IN ('awaiting', 'pending', 'delivered', 'stopped', 'exhausted')`,
    ),
  ],
);

export type ImCallbackOutboxItem = typeof imCallbackOutbox.$inferSelect;
export type NewImCallbackOutboxItem = typeof imCallbackOutbox.$inferInsert;
