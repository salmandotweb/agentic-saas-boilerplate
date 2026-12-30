-- The security floor (ADR-005, architecture 02 § Invariants). Owner-only DDL:
-- the API and the worker log in as acme_runtime, which owns no table and
-- cannot bypass row-level security, and the API refuses to boot as anything
-- stronger (`assertRuntimeRole`). The owner (DATABASE_MIGRATION_URL) runs
-- migrations and nothing else. `pnpm init:project` renames `acme_runtime`
-- and `acme_private` here and everywhere else.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'acme_runtime') THEN
    CREATE ROLE acme_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'acme_runtime'
    AND (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole)) THEN
    RAISE EXCEPTION 'acme_runtime must have no elevated privileges';
  END IF;
END $$;
--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS acme_private;
REVOKE ALL ON SCHEMA acme_private FROM PUBLIC;
GRANT USAGE ON SCHEMA acme_private TO acme_runtime;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO acme_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO acme_runtime;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO acme_runtime;
-- Tables and sequences a later migration creates get the same grants. A new
-- private function gets none: its migration revokes PUBLIC and grants the
-- runtime role explicitly, as the end of this one does.
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO acme_runtime;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO acme_runtime;
--> statement-breakpoint
-- Row-level security for a tenant table: the runtime role sees and writes
-- only the rows of the Workspace its transaction names (`app.workspace_id`,
-- set by `withTenant`). No setting is a closed policy. A later migration that
-- adds a tenant table calls this once for it, beside its CREATE TABLE:
--   SELECT acme_private.enable_tenant_rls('public.notes');
-- `test/row-level-security.int-spec.ts` fails on a table with a
-- `workspace_id` and no policy.
CREATE FUNCTION acme_private.enable_tenant_rls(tenant_table regclass)
RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tenant_table);
  EXECUTE format(
    'CREATE POLICY workspace_isolation ON %s TO acme_runtime'
    ' USING (workspace_id = nullif(current_setting(''app.workspace_id'', true), '''')::uuid)'
    ' WITH CHECK (workspace_id = nullif(current_setting(''app.workspace_id'', true), '''')::uuid)',
    tenant_table
  );
END $$;
--> statement-breakpoint
DO $$ DECLARE tenant_table record; BEGIN
  FOR tenant_table IN
    SELECT c.table_name FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.column_name = 'workspace_id'
  LOOP
    PERFORM acme_private.enable_tenant_rls(format('public.%I', tenant_table.table_name)::regclass);
  END LOOP;
END $$;
ALTER TABLE public.workspaces ENABLE ROW LEVEL SECURITY;
CREATE POLICY workspace_isolation ON public.workspaces TO acme_runtime
  USING (id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (id = nullif(current_setting('app.workspace_id', true), '')::uuid);
--> statement-breakpoint
-- The audit log is append-only (ADR-009): the runtime role may insert and
-- read, and a trigger refuses an update or a delete from anyone, with one
-- exception — a Workspace being deleted takes its log with it, which the
-- workspaces repository announces with `app.deleting_workspace_id` inside
-- the deleting transaction. SQLSTATE 23001 is answered as 409 conflict.
REVOKE UPDATE, DELETE ON public.audit_events FROM acme_runtime;
CREATE FUNCTION acme_private.audit_events_block_mutation() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
BEGIN
  IF tg_op = 'DELETE'
     AND current_setting('app.deleting_workspace_id', true) = old.workspace_id::text THEN
    RETURN old;
  END IF;
  RAISE EXCEPTION 'audit_events is append-only (attempted %)', tg_op
    USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER audit_events_no_update_delete
  BEFORE UPDATE OR DELETE ON public.audit_events
  FOR EACH ROW EXECUTE FUNCTION acme_private.audit_events_block_mutation();
--> statement-breakpoint
-- The only cross-workspace reads allowed before a tenant scope exists. Each
-- has a fixed query and return shape, an owner-controlled search_path, no
-- dynamic SQL, and no PUBLIC execution privilege.

-- The Workspace, and Project, an item a flat route names by id alone (ADR-006):
-- `AccessGuard`'s lookup. A new item kind is a branch here and a row in
-- `ItemKind` (workspaces.repository.ts), in the same change.
CREATE FUNCTION acme_private.item_scope(item_kind text, item_id uuid)
RETURNS TABLE(workspace_id uuid, project_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p.workspace_id, p.id FROM public.projects p
  WHERE item_kind = 'project' AND p.id = item_id;
$$;
--> statement-breakpoint
CREATE FUNCTION acme_private.membership_for(workspace uuid, account uuid)
RETURNS SETOF public.members LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT m.* FROM public.members m WHERE m.workspace_id = workspace AND m.user_id = account;
$$;
--> statement-breakpoint
-- Every column of `workspaces`, then the caller's role. A migration that adds
-- a column to `workspaces` re-creates this function with it; the
-- row-level-security spec fails until it does.
CREATE FUNCTION acme_private.memberships_for(account uuid)
RETURNS TABLE(id uuid, name text, slug text, plan text, owner_id uuid, created_at timestamptz, updated_at timestamptz, role public.member_role)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT w.id, w.name, w.slug, w.plan, w.owner_id, w.created_at, w.updated_at, m.role
  FROM public.workspaces w JOIN public.members m ON m.workspace_id = w.id
  WHERE m.user_id = account;
$$;
--> statement-breakpoint
CREATE FUNCTION acme_private.owned_workspaces(account uuid)
RETURNS SETOF public.workspaces LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT w.* FROM public.workspaces w WHERE w.owner_id = account;
$$;
--> statement-breakpoint
CREATE FUNCTION acme_private.lock_memberships(account uuid)
RETURNS SETOF public.members LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT m.* FROM public.members m WHERE m.user_id = account ORDER BY m.workspace_id FOR UPDATE;
$$;
--> statement-breakpoint
CREATE FUNCTION acme_private.taken_slugs(prefix text)
RETURNS TABLE(slug text) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT w.slug FROM public.workspaces w WHERE starts_with(w.slug, prefix);
$$;
--> statement-breakpoint
CREATE FUNCTION acme_private.invitation_by_hash(hash text)
RETURNS TABLE(id uuid, workspace_id uuid, email text, role public.member_role, token_hash text, invited_by uuid, expires_at timestamptz, accepted_at timestamptz, accepted_by uuid, revoked_at timestamptz, created_at timestamptz, updated_at timestamptz, workspace_name text, workspace_slug text, invited_by_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT i.id, i.workspace_id, i.email, i.role, i.token_hash, i.invited_by, i.expires_at, i.accepted_at, i.accepted_by, i.revoked_at, i.created_at, i.updated_at, w.name, w.slug, u.name
  FROM public.invitations i JOIN public.workspaces w ON w.id = i.workspace_id
  LEFT JOIN public.users u ON u.id = i.invited_by WHERE i.token_hash = hash;
$$;
--> statement-breakpoint
-- The lookups above, and only those, to the runtime role; the helpers stay
-- the owner's.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA acme_private FROM PUBLIC;
GRANT EXECUTE ON FUNCTION
  acme_private.item_scope(text, uuid),
  acme_private.membership_for(uuid, uuid),
  acme_private.memberships_for(uuid),
  acme_private.owned_workspaces(uuid),
  acme_private.lock_memberships(uuid),
  acme_private.taken_slugs(text),
  acme_private.invitation_by_hash(text)
TO acme_runtime;
