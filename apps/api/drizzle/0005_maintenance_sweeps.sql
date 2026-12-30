CREATE INDEX "idempotency_keys_workspace_id_expires_at_idx" ON "idempotency_keys" USING btree ("workspace_id","expires_at");--> statement-breakpoint
-- The worker's scheduled clean-ups (architecture 06 § Scheduled work) work in
-- one Workspace's scope at a time, and no scope can say which Workspaces have
-- anything to clean up. These two lookups do, and say nothing else: Workspace
-- ids, a page of at most 500 in id order, `after_id` the last id of the page
-- before. A null or negative page size returns nothing. Neither answers a
-- wider question than its clean-up asks: the first never looks at a reply
-- younger than a minute, the second never at an answer that has not expired.
--
-- The Workspaces holding a reply that has been `queued` or `streaming` for
-- longer than `stale_ms` (a minute at least), on this server's clock: the
-- rows of the in-flight index are all it reads.
CREATE FUNCTION acme_private.workspaces_with_stale_replies(stale_ms integer, after_id uuid, page_size integer)
RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT m.workspace_id FROM public.messages m
  WHERE m.state IN ('queued', 'streaming')
    AND m.created_at <= now() - greatest(stale_ms, 60000) * interval '1 millisecond'
    AND (after_id IS NULL OR m.workspace_id > after_id)
  ORDER BY m.workspace_id
  LIMIT least(greatest(page_size, 0), 500);
$$;
REVOKE ALL ON FUNCTION acme_private.workspaces_with_stale_replies(integer, uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acme_private.workspaces_with_stale_replies(integer, uuid, integer) TO acme_runtime;
--> statement-breakpoint
-- The Workspaces holding a stored `Idempotency-Key` answer that expired by
-- `expired_by` — the caller's clock, the one its prune then deletes by — and
-- by this server's clock too, so a later time names no Workspace early.
CREATE FUNCTION acme_private.workspaces_with_expired_keys(expired_by timestamptz, after_id uuid, page_size integer)
RETURNS TABLE(id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT DISTINCT k.workspace_id FROM public.idempotency_keys k
  WHERE k.expires_at <= least(expired_by, now())
    AND (after_id IS NULL OR k.workspace_id > after_id)
  ORDER BY k.workspace_id
  LIMIT least(greatest(page_size, 0), 500);
$$;
REVOKE ALL ON FUNCTION acme_private.workspaces_with_expired_keys(timestamptz, uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION acme_private.workspaces_with_expired_keys(timestamptz, uuid, integer) TO acme_runtime;
