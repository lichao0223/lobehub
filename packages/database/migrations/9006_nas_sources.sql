CREATE TABLE IF NOT EXISTS "nas_sources" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"host" text NOT NULL,
	"port" integer DEFAULT 445 NOT NULL,
	"share" text NOT NULL,
	"base_path" text DEFAULT '' NOT NULL,
	"username" text NOT NULL,
	"password_cipher" text NOT NULL,
	"protocol" text DEFAULT 'auto' NOT NULL,
	"status" text DEFAULT 'untested' NOT NULL,
	"last_error" text,
	"last_checked_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "nas_sources" DROP CONSTRAINT IF EXISTS "nas_sources_created_by_users_id_fk";--> statement-breakpoint
ALTER TABLE "nas_sources" ADD CONSTRAINT "nas_sources_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "nas_sync_bindings" (
	"id" text PRIMARY KEY NOT NULL,
	"source_id" text NOT NULL,
	"knowledge_base_id" text NOT NULL,
	"user_id" text NOT NULL,
	"workspace_id" text,
	"path" text DEFAULT '' NOT NULL,
	"frequency_minutes" integer DEFAULT 30 NOT NULL,
	"include_subfolders" boolean DEFAULT true NOT NULL,
	"file_types" jsonb DEFAULT '["documents","pdf","spreadsheets","presentations"]'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"last_error" text,
	"last_sync_at" timestamp with time zone,
	"next_sync_at" timestamp with time zone,
	"stats" jsonb,
	"progress" jsonb,
	"file_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "nas_sync_bindings" DROP CONSTRAINT IF EXISTS "nas_sync_bindings_source_id_nas_sources_id_fk";--> statement-breakpoint
ALTER TABLE "nas_sync_bindings" ADD CONSTRAINT "nas_sync_bindings_source_id_nas_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."nas_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nas_sync_bindings" DROP CONSTRAINT IF EXISTS "nas_sync_bindings_knowledge_base_id_knowledge_bases_id_fk";--> statement-breakpoint
ALTER TABLE "nas_sync_bindings" ADD CONSTRAINT "nas_sync_bindings_knowledge_base_id_knowledge_bases_id_fk" FOREIGN KEY ("knowledge_base_id") REFERENCES "public"."knowledge_bases"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nas_sync_bindings" DROP CONSTRAINT IF EXISTS "nas_sync_bindings_user_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "nas_sync_bindings" ADD CONSTRAINT "nas_sync_bindings_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nas_sync_bindings" DROP CONSTRAINT IF EXISTS "nas_sync_bindings_workspace_id_workspaces_id_fk";--> statement-breakpoint
ALTER TABLE "nas_sync_bindings" ADD CONSTRAINT "nas_sync_bindings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "nas_sync_bindings_kb_idx" ON "nas_sync_bindings" USING btree ("knowledge_base_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "nas_sync_bindings_source_idx" ON "nas_sync_bindings" USING btree ("source_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "nas_sync_bindings_due_idx" ON "nas_sync_bindings" USING btree ("status","next_sync_at");--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "nas_file_links" (
	"id" text PRIMARY KEY NOT NULL,
	"binding_id" text NOT NULL,
	"source_id" text NOT NULL,
	"file_id" text,
	"relative_path" text NOT NULL,
	"nas_mtime" timestamp with time zone,
	"nas_size" integer,
	"file_hash" varchar(64),
	"status" text DEFAULT 'synced' NOT NULL,
	"skip_reason" text,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "nas_file_links" DROP CONSTRAINT IF EXISTS "nas_file_links_binding_id_nas_sync_bindings_id_fk";--> statement-breakpoint
ALTER TABLE "nas_file_links" ADD CONSTRAINT "nas_file_links_binding_id_nas_sync_bindings_id_fk" FOREIGN KEY ("binding_id") REFERENCES "public"."nas_sync_bindings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "nas_file_links" DROP CONSTRAINT IF EXISTS "nas_file_links_file_id_files_id_fk";--> statement-breakpoint
ALTER TABLE "nas_file_links" ADD CONSTRAINT "nas_file_links_file_id_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "nas_file_links_binding_path_unique" ON "nas_file_links" USING btree ("binding_id","relative_path");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "nas_file_links_file_id_idx" ON "nas_file_links" USING btree ("file_id");--> statement-breakpoint
