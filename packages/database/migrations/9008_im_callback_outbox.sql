-- CUST-037：御风 Hub → 御风 IM 回调事件持久化 outbox（会话终态回调）。
-- 协议要求「Hub 必须持久保存待投递事件、至少一次投递」；重试只更新时间戳并重签，body 字节不变。
CREATE TABLE IF NOT EXISTS "im_callback_outbox" (
	"event_id" text PRIMARY KEY NOT NULL,
	"operation_id" text NOT NULL,
	"user_id" text NOT NULL,
	"agent_id" text NOT NULL,
	"topic_id" text NOT NULL,
	"external_user_id" text NOT NULL,
	"client_message_id" text NOT NULL,
	"user_message_id" text NOT NULL,
	"assistant_message_id" text,
	"event_status" text,
	"state" text DEFAULT 'awaiting' NOT NULL,
	"body" text,
	"occurred_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"last_attempt_at" timestamp with time zone,
	"last_http_status" integer,
	"last_duplicate" boolean,
	"last_error_code" text,
	"last_duration_ms" integer,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "im_callback_outbox_operation_id_unique" UNIQUE("operation_id"),
	CONSTRAINT "im_callback_outbox_event_status_check" CHECK ("im_callback_outbox"."event_status" IN ('completed', 'failed', 'cancelled')),
	CONSTRAINT "im_callback_outbox_state_check" CHECK ("im_callback_outbox"."state" IN ('awaiting', 'pending', 'delivered', 'stopped', 'exhausted'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "im_callback_outbox_due_idx" ON "im_callback_outbox" USING btree ("state","next_attempt_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "im_callback_outbox_state_created_idx" ON "im_callback_outbox" USING btree ("state","created_at");
