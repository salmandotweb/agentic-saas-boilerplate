CREATE TYPE "public"."ai_generation_state" AS ENUM('queued', 'running', 'succeeded', 'failed');--> statement-breakpoint
CREATE TYPE "public"."billing_interval" AS ENUM('month', 'year');--> statement-breakpoint
CREATE TYPE "public"."billing_status" AS ENUM('none', 'pending', 'active', 'on_hold', 'cancelled', 'failed', 'expired');--> statement-breakpoint
CREATE TABLE "ai_generations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_by" uuid,
	"model" text NOT NULL,
	"prompt" text NOT NULL,
	"output" text,
	"state" "ai_generation_state" DEFAULT 'queued' NOT NULL,
	"failure" text,
	"input_tokens" integer,
	"output_tokens" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "billing_events" (
	"id" text PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"workspace_id" uuid,
	"payload" jsonb NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "billing_customer_id" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "billing_subscription_id" text;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "billing_status" "billing_status" DEFAULT 'none' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "billing_interval" "billing_interval";--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "current_period_end" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_generations" ADD CONSTRAINT "ai_generations_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_generations" ADD CONSTRAINT "ai_generations_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_events" ADD CONSTRAINT "billing_events_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_generations_workspace_id_created_at_idx" ON "ai_generations" USING btree ("workspace_id","created_at" DESC NULLS LAST,"id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "billing_events_received_at_idx" ON "billing_events" USING btree ("received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_billing_subscription_id_key" ON "workspaces" USING btree ("billing_subscription_id");--> statement-breakpoint
CREATE INDEX "workspaces_billing_customer_id_idx" ON "workspaces" USING btree ("billing_customer_id");--> statement-breakpoint
-- AI generations are tenant rows (ADR-005): the runtime role sees and writes
-- only its Workspace's.
SELECT acme_private.enable_tenant_rls('public.ai_generations');
--> statement-breakpoint
-- A generation is an item a flat route names by id alone
-- (`GET /ai-generations/:generationId`, ADR-006): `item_scope` gains its
-- branch, and `ItemKind` in workspaces.repository.ts its row. The signature
-- and the return shape are unchanged, so the runtime role keeps its grant.
CREATE OR REPLACE FUNCTION acme_private.item_scope(item_kind text, item_id uuid)
RETURNS TABLE(workspace_id uuid, project_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p.workspace_id, p.id FROM public.projects p
  WHERE item_kind = 'project' AND p.id = item_id
  UNION ALL
  SELECT g.workspace_id, NULL::uuid FROM public.ai_generations g
  WHERE item_kind = 'ai_generation' AND g.id = item_id;
$$;
--> statement-breakpoint
-- `workspaces` gained its billing columns, so `memberships_for` — every
-- column of `workspaces`, in table order, then the caller's role — is
-- re-created with them. Its return shape changes, so it is dropped first and
-- granted again.
DROP FUNCTION acme_private.memberships_for(uuid);
CREATE FUNCTION acme_private.memberships_for(account uuid)
RETURNS TABLE(id uuid, name text, slug text, plan text, owner_id uuid, created_at timestamptz, updated_at timestamptz, billing_customer_id text, billing_subscription_id text, billing_status public.billing_status, billing_interval public.billing_interval, current_period_end timestamptz, role public.member_role)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT w.id, w.name, w.slug, w.plan, w.owner_id, w.created_at, w.updated_at,
    w.billing_customer_id, w.billing_subscription_id, w.billing_status,
    w.billing_interval, w.current_period_end, m.role
  FROM public.workspaces w JOIN public.members m ON m.workspace_id = w.id
  WHERE m.user_id = account;
$$;
REVOKE ALL ON FUNCTION acme_private.memberships_for(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acme_private.memberships_for(uuid) TO acme_runtime;
--> statement-breakpoint
-- A billing webhook names its Workspace in the checkout's metadata — or, for
-- an event that carries none, only its subscription or its customer. This is
-- how the billing module finds the Workspace before any tenant scope exists
-- (architecture 11): the subscription first, then the customer.
CREATE FUNCTION acme_private.workspace_for_billing(subscription text, customer text)
RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT w.id FROM public.workspaces w
  WHERE (subscription IS NOT NULL AND w.billing_subscription_id = subscription)
     OR (customer IS NOT NULL AND w.billing_customer_id = customer)
  ORDER BY (w.billing_subscription_id IS NOT DISTINCT FROM subscription) DESC
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION acme_private.workspace_for_billing(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acme_private.workspace_for_billing(text, text) TO acme_runtime;
--> statement-breakpoint
-- `billing_events` is written by the webhook before any Workspace is known,
-- so it is not a tenant table and gets no `workspace_isolation` policy. It is
-- still no open door: the runtime role sees an event only while it is
-- unassigned — between the webhook storing it and the worker resolving it —
-- or from inside its own Workspace's scope, and can assign one only to the
-- Workspace its transaction names (architecture 11).
ALTER TABLE public.billing_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY billing_event_scope ON public.billing_events TO acme_runtime
  USING (workspace_id IS NULL
    OR workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id IS NULL
    OR workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid);
