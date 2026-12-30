# 03 · Data and storage

**Scope refs:** 02, 03, 04, 10 · **Decisions:** ADR-002, ADR-004, ADR-005,
ADR-009

How the data is modelled in Drizzle, how the schema changes, and the few
tables with rules of their own: the audit log, idempotency keys and
rate-limit buckets. The tenant rules every table obeys are architecture 02;
the names are [00](00-registry.md).

## Drizzle conventions

One PostgreSQL database, one Drizzle schema. Tables are declared in
`apps/api/src/database/schema/<aggregate>.ts`, one file per aggregate, and
re-exported from `schema/index.ts`, which `drizzle.config.ts` reads. Only
`*.repository.ts` files import a table; other files may import a `<Name>Row`
type or an enumeration from `database/schema/`, never a table, so a column
rename has one blast radius.

### The house rules

| Rule          | As written                                                                                                                                         | Why                                                                                                       |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Column names  | camelCase properties, no explicit names; `casing: "snake_case"` in `database.providers.ts` **and** `drizzle.config.ts`                             | one mapping for the runtime and drizzle-kit; set in one place only, migrations and queries would disagree |
| Primary keys  | `id: uuid().primaryKey().$defaultFn(newUuid)`                                                                                                      | UUIDv7 from `@acme/shared/types/ids` (ADR-004); no `gen_random_uuid()` default to disagree with it        |
| Tenant tables | `workspaceId: uuid().notNull()`, a cascading foreign key to `workspaces`, and every index leading on `workspace_id`                                | the predicate every query carries, the index that serves it, the column RLS reads (architecture 02)       |
| Foreign keys  | a named `foreignKey({ name: "<table>_<column>_fkey", … })` in the table's extra config, never inline `.references()`                               | readable migrations, stable constraint names `pgErrorOf(error)?.constraint` can match                     |
| Indexes       | named Postgres-style: `<table>_<columns>_idx`, unique `<table>_<columns>_key`; the list's sort order spelled out (`createdAt.desc()`, `id.desc()`) | the keyset order a list reads is the index order                                                          |
| Timestamps    | `timestamp({ withTimezone: true })`; `createdAt` and, where the row changes, `updatedAt`, both `defaultNow()`                                      | `timestamptz` everywhere; the wire is RFC 3339 with an offset                                             |
| Row types     | every file exports `<Name>Row` and `New<Name>Row` (`$inferSelect`, `$inferInsert`)                                                                 | repositories and services share one row type                                                              |
| Enumerations  | a `pgEnum` built from the tuple in `@acme/shared/constants/enums`; values appended, never reordered or removed                                     | the web, the API and the database read one list; `ALTER TYPE … ADD VALUE` is its own migration            |
| Open sets     | `text`, validated by the app: `workspaces.plan`, `audit_events.event`                                                                              | a plan or an audit verb a release adds needs no `ALTER TYPE`                                              |
| Derived state | read back from the timestamps that decide it, never stored: `archived_at` → `PROJECT_STATE`, an invitation's three → `INVITATION_STATE`            | no status column to drift out of step with its timestamp (`@acme/shared/constants/derived-state`)         |
| Stored state  | an enumeration, where a worker moves the row: `ai_generations.state`, `messages.state`, `workspaces.billing_status`                                | no timestamp decides it; a settlement guarded by the state it leaves keeps it true (below)                |
| Money         | an integer count of cents (`costCentsSchema`)                                                                                                      | exact addition; formatted at the edge (`formatCents`)                                                     |
| Payloads      | `jsonb`, typed with `.$type<…>()`                                                                                                                  | queryable; the one exception is `idempotency_keys.response_body` (below)                                  |

The two state rows are one rule: a state is stored only when nothing else
in the row decides it. A Project is archived because `archived_at` is set, so
a status column could only disagree with it; `projectState` and
`invitationState` read the state back out of the timestamps instead. Whether
a generation succeeded, a reply is still streaming or a subscription is on
hold is the worker's word, or the billing provider's, and no timestamp says
it — so it is a `pgEnum` column, and these keep it from drifting:

- **A row settles once.** The `UPDATE` that ends a generation or a reply is
  guarded by the state the row leaves — `settle` from `running` or
  `streaming`, `failUnstarted` and `settleQueued` from `queued` — so a second
  delivery, a stop and the scheduled sweep cannot each end it. A claim is
  looser on purpose: it takes a row from `queued` or from the in-flight state
  an earlier delivery of the same job left behind.
- **The state is written with what goes with it** — `completed_at`,
  `failure`, the token counts — in that one statement, so they cannot
  disagree.
- **What a finished model call amounts to is decided in one place**:
  `outcomeOf` for a generation, `replyOutcome` for a reply, each a pure
  function with its own spec. The endings no finished call decides — a
  generation's provider error (`providerFailure`), a job that never reached
  the queue, a reply whose worker died (the scheduled sweep, architecture 10
  § Stop and retry) — are a fixed sentence written by the same guarded
  statement.
- **Billing has one writer.** The plan and `billing_status` change only when
  the worker applies a stored webhook event (ADR-011): `decideBilling`
  decides the columns, the Workspace's row is locked for the apply, and an
  event is claimed once, so two events apply one after the other and none
  twice.

`pnpm db:studio` opens Drizzle Studio. The `bullmq` schema belongs to BullMQ
and is never modelled in Drizzle (ADR-003); `acme_private` holds the security
functions (architecture 02) and no tables.

### Repositories

A repository is the only place a query is written. A tenant repository reads
the scope's transaction with `tenantDb()` from `common/tenant` — never an
injected handle — and filters on `workspace_id` explicitly even though
row-level security would too: the predicate is what the index serves and what
a reviewer reads, and the policy is the floor under the one someone forgot.
It does not open a transaction (the one savepoint is
`WorkspacesRepository.insertWithOwner`, which lets sign-up retry a slug another
sign-up took first) and takes no transaction as a parameter, except the
methods `common/tenant/repositories.spec.ts` names with their reasons —
`AuditRepository.insert`, which writes on the change's own transaction, and the
root-pool exceptions' methods (architecture 02 § Invariants).

PostgreSQL errors arrive wrapped by Drizzle: read them with `pgErrorOf`,
`isUniqueViolation` and `isForeignKeyViolation` from `database/pg-errors.ts`,
never `error.code`. `ProblemDetailsFilter` maps an unhandled unique or
foreign-key violation to `409 conflict`, the audit trigger's `23001` to `409`,
and a cancelled statement or a lost connection to `503 upstream_unavailable`.

## Tables

| Table                | Owner module | Tenant | RLS | Notes                                                                                                                                                                                                                           |
| -------------------- | ------------ | ------ | --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `users`              | auth         | —      | —   | unique on `lower(email)`; soft-deleted and scrubbed, never removed                                                                                                                                                              |
| `sessions`           | auth         | —      | —   | the secret's SHA-256, unique; sliding `expires_at`                                                                                                                                                                              |
| `user_identities`    | auth         | —      | —   | unique `(provider, provider_user_id)`                                                                                                                                                                                           |
| `auth_tokens`        | auth         | —      | —   | hashed, single use; `verify_email` or `password_reset`                                                                                                                                                                          |
| `login_attempts`     | auth         | —      | —   | one row per failed sign-in per address; no `user_id`, so it cannot say who has an account                                                                                                                                       |
| `oauth_states`       | auth         | —      | —   | hashed state and verifier binding, ten minutes, single use; expired rows deleted on each insert                                                                                                                                 |
| `user_preferences`   | auth         | —      | —   | one optional row per User; defaults when absent                                                                                                                                                                                 |
| `workspaces`         | workspaces   | root   | yes | globally unique `slug`; `plan` as text; billing columns (architecture 11)                                                                                                                                                       |
| `members`            | workspaces   | yes    | yes | primary key `(workspace_id, user_id)`; no id                                                                                                                                                                                    |
| `invitations`        | workspaces   | yes    | yes | one live invitation per address (a partial unique index); the token hashed and unique                                                                                                                                           |
| `projects`           | projects     | yes    | yes | unique `(workspace_id, slug)`; `archived_at` decides the state                                                                                                                                                                  |
| `audit_events`       | audit        | yes    | yes | append-only (below)                                                                                                                                                                                                             |
| `service_tokens`     | auth         | yes    | yes | unique `(workspace_id, secret_hash)`; `scopes` as a `jsonb` array                                                                                                                                                               |
| `idempotency_keys`   | common       | yes    | yes | unique `(workspace_id, key)` (below)                                                                                                                                                                                            |
| `rate_limit_buckets` | common       | —      | —   | global counters (below)                                                                                                                                                                                                         |
| `ai_generations`     | ai           | yes    | yes | a prompt, its model binding, state, output, failure and token usage (architecture 10)                                                                                                                                           |
| `conversations`      | chat         | yes    | yes | a chat's title and model binding (scope 11)                                                                                                                                                                                     |
| `messages`           | chat         | yes    | yes | a Member's message or a model's reply: role, state, parts as `jsonb`, token usage; at most one reply in flight per conversation (a partial unique index); a deleted conversation's replies stay, stripped, as the month's count |
| `message_chunks`     | chat         | yes    | yes | a reply's stream while it is written, `(message_id, seq)` unique; deleted when the reply settles (ADR-014)                                                                                                                      |
| `billing_events`     | billing      | —      | own | a webhook's type and the ids it names, never the customer's details, keyed by its id; `billing_event_scope` admits it while unassigned or from its Workspace (architecture 11)                                                  |

## Migrations

The database is never changed by hand, and `db:push` is only for a throwaway
prototype. The order is always **schema → generate → review → migrate →
commit**:

1. Change `src/database/schema/<name>.ts` and re-export it from `index.ts`.
2. `pnpm --filter api db:generate --name <what_changed>`: drizzle-kit diffs the
   schema against the last snapshot and writes `drizzle/<n>_<name>.sql`, a
   snapshot and a journal entry.
3. **Read the SQL.** Drizzle cannot tell a rename from a drop and a create.
   Add what drizzle-kit cannot express —
   `SELECT acme_private.enable_tenant_rls('public.<table>')` for a new tenant table, a
   branch of `acme_private.item_scope`, a grant — by hand in the same file; a
   change with no schema diff is a custom migration
   (`db:generate --custom --name <name>`), as `0001_security.sql` and
   `0002_default_function_privileges.sql` are.
4. `pnpm db:migrate` applies it locally (`pnpm db:up` first).
5. Commit the schema change together with everything new under `drizzle/`:
   the `.sql`, the snapshot and the journal. A schema change without its
   migration, or the reverse, is a broken commit. An applied migration is
   never edited; a correction is the next migration.

`node dist/database/migrate.js` applies migrations everywhere — no drizzle-kit
in the image — as the table owner (`DATABASE_MIGRATION_URL`). It takes a
PostgreSQL advisory lock on the session Drizzle migrates on, so two rollouts
overlapping is safe, applies Drizzle's migrations, then BullMQ's schema
(`migrateQueues`), granting the runtime role the queue tables and nothing more:
the runtime connection has data privileges only and never runs DDL.
`pnpm db:runtime` (`provision-runtime.js`) sets the runtime role's password
from `DATABASE_URL`, once per environment.

A deploy runs the migrations before the new code starts, while the old code is
still serving, so a migration must be safe for the code already running: add
a column nullable or with a default, backfill, and only drop what no running
code reads, in a later release.

## Identifiers

Every id is a UUIDv7 in a `uuid` column, minted in the application by
`newUuid()` — time-ordered, so a table's inserts append to its primary-key
index and a list ordered by id is ordered by age. On the wire it is a prefix
and 26 Crockford base32 characters, `proj_01j9xk3m4np6q7r8s9t0v1w2x3`
(ADR-004); conversion happens only at the edge: `wireId()` in response
mappers, `ParseIdPipe` and `uuidOfWireId()` for path ids, `idToUuid()` in DTO
mappers for body ids. `idTimestamp()` reads the creation time back out of an
id. A Member has no id; `billing_events` is keyed by the provider's webhook id.

## Keyset pagination in SQL

Every list is keyset paged, never offset: rows are written while a list is
read, and an offset skips or repeats them. A repository orders by the list's
sort columns with the id last, so the order is total, and reads the rows
strictly after the last one's values — `(created_at, id) < ($1, $2)` newest
first — which the matching index serves:

```ts
const order = [projects.createdAt, projects.id]
return tenantDb()
  .select({
    ...getTableColumns(projects),
    cursorAt: keysetTimestamp(projects.createdAt),
  })
  .from(projects)
  .where(
    and(
      eq(projects.workspaceId, workspaceId),
      keysetAfter(order, page.after, "desc")
    )
  )
  .orderBy(...keysetOrder(order, "desc"))
  .limit(page.take)
```

`keysetOrder`, `keysetAfter` and `keysetTimestamp` are `database/keyset.ts`.
`keysetTimestamp` reads a `timestamptz` as text with its microseconds, because
a JavaScript `Date` keeps milliseconds and two rows a millisecond apart in one
transaction would otherwise be skipped or repeated. `take` is one more than
the page, so a following page is known without a count. The cursor that
carries the position — signed, opaque, bound to its query — is architecture
04 § Pagination.

## The audit log

`audit_events` is one of the two guarantees (ADR-009):

| Column         | Type          | Notes                                                                                     |
| -------------- | ------------- | ----------------------------------------------------------------------------------------- |
| `id`           | `uuid`        | `evt_` on the wire                                                                        |
| `workspace_id` | `uuid`        | cascading foreign key: a deleted Workspace takes its log with it                          |
| `actor_type`   | `actor_type`  | `user`, `service_token` or `system`                                                       |
| `actor_id`     | `uuid`, null  | the User or the token; null for `system`. **No foreign key**: the log outlives either row |
| `event`        | `text`        | one of `AUDIT_EVENT`: `member.invited`, `project.created`, …                              |
| `payload`      | `jsonb`       | ids, roles, a Project's name — never a secret, never an email address                     |
| `created_at`   | `timestamptz` | no `updated_at`, because there is no update                                               |

Append-only is enforced in three places, each catching what the others miss:

1. **One writer.** `AuditService.record(tx, entry)` inserts, and nothing in the
   code base updates or deletes an event. It takes the change's own
   transaction and refuses anything that is not one — the root pool would
   commit the event with no change beside it — and it refuses an entry whose
   event is not in `AUDIT_EVENT`, whose actor does not match its type, or
   whose payload holds an email address (`auditEntryProblem`). A refusal is
   `AuditRefusedError`: a `500`, and the whole change rolls back.
2. **Privileges.** The runtime role has `SELECT` and `INSERT` on
   `audit_events` and no `UPDATE` or `DELETE`.
3. **A trigger.** `audit_events_no_update_delete` raises SQLSTATE `23001`
   (`restrict_violation`) on any `UPDATE` or `DELETE`, from any role, the owner
   included. The one exception is the cascade of a Workspace's own deletion:
   `WorkspacesRepository.delete` sets `app.deleting_workspace_id` for its
   transaction, and the trigger lets rows of that Workspace go. A request that
   would change an event otherwise is `409 conflict`. The trigger ships in
   `0001_security.sql`, not with the table.

The actor's display name is read when the log is listed, not stored: a User's
current name (a deleted account keeps its name), "Deleted token" for a token
that no longer exists, "System" for the system. The log is
listed newest first (`audit_events_workspace_id_created_at_idx`, which ends in
the id for the keyset) and filtered by event, actor and a `[from, to)` window
(`audit_events_workspace_id_event_created_at_idx` serves the event filter).
`test/audit-append-only.int-spec.ts` holds the trigger;
`test/row-level-security.int-spec.ts` the privileges.

## Idempotency keys

`idempotency_keys` stores the answer to each `POST` sent with an
`Idempotency-Key`, one row per `(workspace_id, key)`, written by
`IdempotencyInterceptor` in the request's own transaction — so a request that
rolls back stores nothing and its retry runs again. `request_hash` is the
SHA-256 of the caller, the method, the path and the canonical body;
`response_status` and `response_body` are the first answer. `response_body` is
`json`, not the house `jsonb`, because `jsonb` reorders object keys and a
replay must be the first answer byte for byte. A row lives 24 hours; after
that it counts as absent and the next request with its key takes it over. The
protocol is architecture 04 § Idempotency.

An expired row nobody asks for again is deleted by the worker: every hour the
`prune-idempotency-keys` job (architecture 06 § Scheduled work) asks
`acme_private.workspaces_with_expired_keys` which Workspaces hold one and
calls `IdempotencyRepository.pruneExpired` in each of those Workspaces' own
scope, a batch a transaction (`apiConfig.idempotencyPrune`).
`idempotency_keys_workspace_id_expires_at_idx` serves both. A prune of one
Workspace deletes no row of another (`test/maintenance.e2e-spec.ts`).

## Rate-limit buckets

`rate_limit_buckets` holds fixed-window request counters, shared by every API
replica: `key` (the SHA-256 of the policy and the tracker — a session, a
token or an address), `total_hits` and `expires_at`. One
`INSERT … ON CONFLICT DO UPDATE` both admits and counts, using the database's clock, so replicas
never disagree about a window. Expired buckets are deleted in batches of 1,000
at most once a minute per process, `FOR UPDATE SKIP LOCKED`. The table holds
no tenant data or credential and is read before any scope exists — a
root-pool exception (architecture 02 § Invariants). The policies are
architecture 04 § Rate limiting.

## Deletion and retention

| What                                                | When it goes                                                                                                              |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| A Workspace                                         | `DELETE /workspaces/:workspaceId` (owner, typed name): every tenant row cascades, the audit log included                  |
| A User                                              | never: deletion scrubs the row, revokes its sessions and removes its identities and memberships                           |
| A Project                                           | hard-deleted by an admin; its `project.*` events outlive it (no foreign key)                                              |
| An invitation                                       | kept after it is accepted, revoked or expired, so the Members page can say what happened                                  |
| A Member                                            | removed with its `member.removed` event                                                                                   |
| A billing event                                     | kept, with its type and ids and nothing personal; its Workspace's deletion leaves it unassigned (`workspace_id` set null) |
| Sessions, auth tokens, OAuth states, login attempts | refused once expired, then deleted by the worker's hourly `prune-auth-records` job (architecture 06 § Scheduled work)     |
| Idempotency keys                                    | replayed for 24 hours, then deleted by the worker's hourly `prune-idempotency-keys` job (§ Idempotency keys)              |

## Invariants

1. Every tenant table has `workspace_id`, a cascading foreign key to
   `workspaces` and the `workspace_isolation` policy
   (`test/row-level-security.int-spec.ts`).
2. Every primary key is minted by `newUuid()`; no table has a database-side id
   default (review, and the snapshot in `drizzle/meta/`).
3. Every repository reads `tenantDb()` or is a named root-pool exception
   (`common/tenant/repositories.spec.ts`).
4. An audit event is never updated or deleted, except by its Workspace's
   deletion (`test/audit-append-only.int-spec.ts`).
5. The schema and its migration change together, and applied migrations are
   never edited (review; `drizzle/meta/_journal.json`).

## Open items

- A `text_pattern_ops` index for the Workspace slug prefix scan: under the
  default collation `workspaces_slug_key` cannot serve the `starts_with`
  lookup in `acme_private.taken_slugs`, so it scans. Fine at thousands of
  Workspaces; add the index before hundreds of thousands.
