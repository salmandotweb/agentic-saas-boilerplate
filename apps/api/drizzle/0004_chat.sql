CREATE TYPE "public"."message_role" AS ENUM('user', 'assistant');--> statement-breakpoint
CREATE TYPE "public"."message_state" AS ENUM('queued', 'streaming', 'completed', 'failed', 'cancelled');--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"title" text,
	"model" text NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"conversation_id" uuid,
	"role" "message_role" NOT NULL,
	"state" "message_state" NOT NULL,
	"parts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"model" text,
	"failure" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"reply_to" uuid,
	"created_by" uuid,
	"cancel_requested_at" timestamp with time zone,
	"superseded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "message_chunks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"message_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"kind" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "message_chunks_kind_check" CHECK ("message_chunks"."kind" in ('text', 'tool_call', 'tool_result', 'reset'))
);
--> statement-breakpoint
-- Moved above the foreign keys by hand: a composite key that points at
-- (workspace_id, id) needs that pair's unique index to exist first, and
-- drizzle-kit writes every index after every constraint.
CREATE UNIQUE INDEX "conversations_workspace_id_id_key" ON "conversations" USING btree ("workspace_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_workspace_id_id_key" ON "messages" USING btree ("workspace_id","id");--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_conversation_id_fkey" FOREIGN KEY ("workspace_id","conversation_id") REFERENCES "public"."conversations"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_reply_to_fkey" FOREIGN KEY ("workspace_id","reply_to") REFERENCES "public"."messages"("workspace_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_chunks" ADD CONSTRAINT "message_chunks_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_chunks" ADD CONSTRAINT "message_chunks_message_id_fkey" FOREIGN KEY ("workspace_id","message_id") REFERENCES "public"."messages"("workspace_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversations_workspace_id_updated_at_idx" ON "conversations" USING btree ("workspace_id","updated_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "messages_workspace_id_conversation_id_created_at_idx" ON "messages" USING btree ("workspace_id","conversation_id","created_at","id");--> statement-breakpoint
CREATE INDEX "messages_workspace_id_role_created_at_idx" ON "messages" USING btree ("workspace_id","role","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_workspace_id_conversation_id_in_flight_key" ON "messages" USING btree ("workspace_id","conversation_id") WHERE "messages"."state" in ('queued', 'streaming');--> statement-breakpoint
CREATE UNIQUE INDEX "message_chunks_workspace_id_message_id_seq_key" ON "message_chunks" USING btree ("workspace_id","message_id","seq");--> statement-breakpoint
-- Conversations, messages and a reply's stream chunks are tenant rows
-- (ADR-005): the runtime role sees and writes only its Workspace's.
SELECT acme_private.enable_tenant_rls('public.conversations');
--> statement-breakpoint
SELECT acme_private.enable_tenant_rls('public.messages');
--> statement-breakpoint
SELECT acme_private.enable_tenant_rls('public.message_chunks');
--> statement-breakpoint
-- A conversation and a message are items a flat route names by id alone
-- (`/conversations/:conversationId`, `/messages/:messageId`, ADR-006):
-- `item_scope` gains their branches, and `ItemKind` in
-- workspaces.repository.ts their rows. The signature and the return shape are
-- unchanged, so the runtime role keeps its grant.
CREATE OR REPLACE FUNCTION acme_private.item_scope(item_kind text, item_id uuid)
RETURNS TABLE(workspace_id uuid, project_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p.workspace_id, p.id FROM public.projects p
  WHERE item_kind = 'project' AND p.id = item_id
  UNION ALL
  SELECT g.workspace_id, NULL::uuid FROM public.ai_generations g
  WHERE item_kind = 'ai_generation' AND g.id = item_id
  UNION ALL
  SELECT t.workspace_id, NULL::uuid FROM public.conversations t
  WHERE item_kind = 'conversation' AND t.id = item_id
  UNION ALL
  SELECT t.workspace_id, NULL::uuid FROM public.messages t
  WHERE item_kind = 'message' AND t.id = item_id;
$$;
