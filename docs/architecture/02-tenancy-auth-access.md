# 02 · Tenancy, authentication and access

**Scope refs:** 01, 02, 05 · **Decisions:** ADR-005, ADR-006, ADR-009

How a request becomes an authenticated actor inside exactly one Workspace, how
that scope reaches the database, what each role may do, and where each rule is
enforced. Names are from [00](00-registry.md). Tenant isolation is one of the
two guarantees in [`PROJECT.md`](../PROJECT.md) §3: this file is its design.

## Model

```
users ──┬── sessions            opaque secret, SHA-256 stored
        ├── user_identities     GitHub, Google
        ├── auth_tokens         verify_email, password_reset; hashed, single use
        ├── user_preferences
        └── members ──▶ workspaces ──┬── invitations
                                     ├── projects
                                     ├── audit_events      append-only (ADR-009)
                                     ├── service_tokens
                                     ├── idempotency_keys
                                     ├── ai_generations
                                     └── conversations ── messages ── message_chunks
```

- A **User** is global — one row per email address, compared
  case-insensitively — and holds no role. Deletion scrubs the row and keeps it,
  so every `actor_id` in the audit log still resolves to a name.
- A **Member** is the pair `(workspace_id, user_id)` with one `member_role`
  and no id of its own; API paths address it as `…/members/:userId`. All
  authority lives in this row. Removing a Member deletes it.
- A **Workspace** is the tenant root. Every row below it carries
  `workspace_id`, even where a join could derive it: that column is what the
  indexes lead on, what repositories filter on and what the row-level security
  policy reads (architecture 03).
- A User with no Member row reaches `/auth/*`, `GET` and `POST /workspaces`
  and the two invitation token routes, and nothing else.

## Authentication

Three credentials, each for its own kind of caller:

| Credential    | Carried as                         | Actor               | Routes that accept it                 |
| ------------- | ---------------------------------- | ------------------- | ------------------------------------- |
| Session       | the `acme_session` cookie          | `UserActor`         | `@Auth("session")`                    |
| Service token | `Authorization: Bearer acme_tok_…` | `ServiceTokenActor` | `@Auth("token")` with `@TokenScope()` |
| None          | —                                  | —                   | `@Auth("public")`                     |

Every handler declares its modes with `@Auth(...)`; `RouteAuthCheck` fails the
boot on a handler without one, so a forgotten decorator is a startup error,
not an open endpoint.

### Sessions

Sessions are opaque server-side secrets, not JWTs: removing a Member or
signing out everywhere must take effect on the next request, and every
request reads the database anyway.

| Property   | Value (`modules/auth/auth.config.ts`)                                                                                                     |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Secret     | 32 random bytes from `node:crypto`, base64url, in the cookie only                                                                         |
| Stored     | its SHA-256 in `sessions.secret_hash`; a database dump cannot be replayed as a sign-in                                                    |
| Cookie     | `acme_session`: `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` when `API_URL` is `https:`, `Domain` from `SESSION_COOKIE_DOMAIN` when set |
| Lifetime   | sliding: `expires_at` is 30 days from sign-in and is pushed out again once the session is 7 days old                                      |
| Touch      | `last_seen_at` is written at most every 15 minutes, to spare the write path                                                               |
| Refresh    | every response to a request the session made re-issues the cookie with what is left of `expires_at`                                       |
| Cap        | 20 per account; the twenty-first sign-in evicts the oldest                                                                                |
| Revocation | `revoked_at`: `DELETE /auth/sessions/:sessionId` ends one, `DELETE /auth/sessions` ends all                                               |

`AccessGuard` re-issues the cookie on every response to a request the session
made, as `express-session`'s `rolling` does, so the browser's copy slides with
the server's; a handler that ends the session clears the cookie afterwards and
the later header wins. `SameSite=Lax` rather than `Strict` because the OAuth
callback and an invitation link are top-level cross-site navigations that must
arrive signed in; writes are protected by the CSRF pair instead
(architecture 07 § CSRF).

`GET /auth/sessions` lists the account's live sessions, newest first, with the
address and user agent each was signed in from and the one making the request
marked `current`. Ending another account's session is `404`, not `403`: its id
must not be confirmed.

### Password sign-in

`POST /auth/register` and `POST /auth/login`, with Argon2id at OWASP's 2024
baseline (19 MiB, `timeCost` 2, `parallelism` 1). A missing account and a
wrong password answer the same `401`. Failed checks are counted per address in
`login_attempts`: after 10 in 15 minutes the route answers `429 rate_limited`
with `Retry-After` whatever the password, before any account is looked up, so
an address with no account locks out exactly as one with an account does
(scope 01 § Rate limiting and lockout). Each check holds a row, under a lock on
the address, that stays as the failure unless the password is right, so no
more than ten checks run per address per window however many arrive at once.

The Argon2id run holds no lock, so the session a right password earns is
inserted in a transaction that first holds the User row `FOR SHARE` while its
hash is still the one checked (`AuthRepository.holdCredential`): a password
change, reset or deletion that commits in between leaves the sign-in with no
session, and one that commits after it revokes the new session with the rest.
The password rules — at least 8 characters, at most 128, not one of the
handful every breach list holds, not containing the address — are
`auth/core/password.ts`, whose sentences the form shows under the field.

### Verification and reset

`auth_tokens` holds every emailed single-use token: 32 random bytes, only the
SHA-256 stored, `verify_email` for 24 hours and `password_reset` for one. A
token is spent by the same guarded `UPDATE` that checks it is unconsumed and
unexpired, so a second use fails. The web pages carry it as `?token=` and post
it in the body — never in an API path, where the access log would keep it.

- **Verification.** Sign-up succeeds unverified and queues one
  `verify-email`; `POST /auth/verify` sets `users.email_verified_at` and, the
  first time, queues a `welcome`; `POST /auth/verify/resend` issues a fresh
  token. An unverified account may do everything its role allows except send
  invitations: an invitation mails a stranger in the Workspace's name, so it
  is `403 email_unverified` until the address is confirmed.
- **Reset.** `POST /auth/reset` answers `202` whether or not the address has
  an account, and writes the token and queues the mail off the request path,
  so a known address is not measurably slower. `POST /auth/reset/confirm` sets
  the password, spends the token, revokes every session and signs this browser
  in afresh.

### OAuth

GitHub and Google, each available when its client id and secret are set
(`GET /auth/oauth/providers` says which). `GET /auth/oauth/:provider` starts an
authorization-code flow with S256 PKCE and a state that is stored hashed in
`oauth_states` for ten minutes, single use, and bound to this browser by an
`acme_oauth_<provider>` cookie holding the verifier. The callback exchanges
the code through `OutboundHttp`, reads the provider's **verified** email and
profile, and never stores the provider's access token.

- A known identity signs its User in.
- A new identity whose verified email matches a verified account is linked to
  it; one that matches an **unverified** account is refused (`409`), so an
  address someone merely typed at sign-up cannot be taken over by whoever
  controls the provider account.
- Otherwise a new User is created, verified, with a Workspace, exactly as
  password sign-up creates one.
- Linking from account security (`intent=link`) checks the same live session
  again on the callback. `DELETE /auth/identities/:identityId` refuses to
  remove an account's last way to sign in.

### The account

`PATCH /auth/me` changes the name and the avatar, and the password only with
the right `current_password`; everything is checked before anything is
written, a wrong current password counts as a failed sign-in for the address,
and a new password revokes every other session. `DELETE /auth/me` is one
root-pool transaction (`AuthService.deleteAccount`): the User row locked;
`409 conflict` while the account owns a Workspace — ownership moves only by
transfer; then every Member row removed with its `member.removed`, each in a
scope entered on that transaction for its Workspace (`TenantScopes.within`);
then the row scrubbed — `deleted_at`, the address replaced by the unique and
undeliverable `deleted-<uuid>@deleted.invalid`, the avatar and password hash
cleared, every session revoked, every identity deleted — and kept with its
name. Billing holds no copy of the account to scrub: `billing_events` keeps
only the ids an event names (architecture 11 § The webhook).

### Sign-up creates a home

`POST /auth/register` is **one transaction**, opened by
`WorkspacesService.inNewWorkspace` for the Workspace id it mints first: the
User; the Workspace, named `"<first name>'s workspace"`, with the User as its
`owner` (`workspaces.owner_id` and the Member row) and its `member.joined`
audit event; the session; and the verification token. The `verify-email` mail
is queued once it commits. A failure anywhere leaves no User.
`POST /workspaces` creates a further Workspace the same way; one account may own at
most ten (`409 conflict` past it, counted with the account's row held, so two
creates racing for the last one take turns).

`GET /auth/me` returns the **session envelope**, everything the shell needs in
one call: the User (with `email_verified_at`), the preferences, and every
Workspace the User belongs to with their `role`, its `plan`, and the `limits`
and `features` the API computes from `PLAN_LIMITS` and `PLAN_FEATURES`
(`sessionEnvelopeSchema`). The web never recomputes plan logic
(architecture 05 § Invariants).

### Service tokens

A Workspace's machine credential (scope 05). The secret is
`acme_tok_<ws_id>.<43 base64url characters>`, shown once at creation; only
its SHA-256 is stored, unique per Workspace. The embedded Workspace id is a
routing hint, not a claim: `ServiceTokensService.authenticate` opens a tenant
scope for that Workspace and looks the hash up inside it, so the lookup runs
under row-level security like any tenant read, and a token whose hash is not
there authenticates nothing.

- **Scopes.** `projects:read` and `projects:write`. A route that accepts a
  token declares `@Auth("token")` and the one `@TokenScope()` it needs; the
  guard refuses a token without that scope (`403`), and a service re-checks
  it (`requireTokenPermission`).
- **Role.** A token acts as a `member` at most: it can list, read, create and
  edit Projects, never archive, restore or delete one, and never reach a route
  that manages people, billing or tokens — those take the session alone, and a
  bearer credential on a session-only route is `403`.
- **Lifetime.** 30, 90 or 365 days; revocation is immediate; each use writes
  `last_used_at`. Creating a token needs the `service_tokens` feature (Pro and
  above); a token issued before a downgrade keeps working until it expires or
  is revoked.
- **Browser rules.** A bearer request skips the CSRF pair — no browser attaches
  it — and is rate-limited by its token id.

## Access

### Resolution

The API never takes a tenant from a body or a query parameter. Routes are flat
after the scoping id (ADR-006): a collection carries its parent's id and an
item only its own id, except the Workspace-nested memberships, invitations and
service tokens. One guard does the rest — `AccessGuard`
(`common/auth/access.guard.ts`), registered globally — in four steps:

1. **Authenticate.** A bearer token is resolved to a `ServiceTokenActor`
   (above). Otherwise the session cookie is resolved through
   `AuthService.authenticate`: absent, expired or revoked is `null`, never an
   exception, and `null` on a route that is not `public` is
   `401 unauthenticated`.
2. **Same site.** Every `POST`, `PATCH` and `DELETE` from a cookie — public
   routes included, since signing in and spending an emailed token set a
   cookie too — needs an `Origin` in `CORS_ORIGIN` and
   `X-Requested-With: acme-web`; either missing is `403`
   (architecture 07 § CSRF).
3. **Scope.** `:workspaceId` is taken as given; otherwise the route's one
   scoping id — `:projectId` today, the keys of `SCOPING_PARAMS` — is read for
   its Workspace (and Project) through `acme_private.item_scope`, by primary
   key, on the root pool, because no scope exists until this answers
   (`WorkspacesService.scopeOf`). A malformed id, or one of another prefix, is
   `422 validation_failed` before any query. Then the caller's membership is
   read through `acme_private.membership_for` (`membershipOf`). An unknown id
   and an id in a Workspace the caller is not in get the same `404`: a
   non-Member must not be able to probe which ids exist. Last, the `@Roles()`
   floor is compared with `atLeast`; below it is `403 forbidden`, naming the
   role the action needs.
4. **Attach.** The `WorkspaceContext` — request id, actor, `workspaceId`, the
   optional `projectId` and the role — is attached to the request, for the
   interceptor and for `@CurrentWorkspace()`.

A route with no scoping parameter never enters step 3, so it cannot acquire a
scope by accident. For a token, step 3 resolves the scope the same way and
answers `404` unless it is the token's own Workspace, and the context's role
is `member`.

### Roles

Four roles, ordered: `viewer` < `member` < `admin` < `owner`. Each holds every
permission of the roles below it; `ROLE_PERMISSIONS`, `can()` and `atLeast()`
are `modules/workspaces/core/roles.ts`, and the table is the registry's
[Roles and permissions](00-registry.md#roles-and-permissions) row, which
`roles.spec.ts` reads.

| Role     | In one line                                                               |
| -------- | ------------------------------------------------------------------------- |
| `owner`  | Owns the Workspace: billing, deletion, ownership transfer. Exactly one.   |
| `admin`  | Runs it day to day: people, invitations, settings, tokens, the audit log. |
| `member` | Does the work: creates and edits Projects, starts AI generations, chats.  |
| `viewer` | Reads everything and changes nothing.                                     |

### Minimum role per operation

Two layers. `@Roles(floor)` on the route is the coarse gate the guard applies:
a **floor**, so `@Roles("admin")` admits an `owner`, and a route without one
is the `viewer` floor, because membership is the read grant. The service then
re-checks the specific permission with `can(role, permission)`, reading the
Member row again inside the transaction (`requirePermission`), so a role
changed since the guard read it counts. The route floors are the registry's
[API routes](00-registry.md#api-routes) table; what the services add:

| Operation                                                   | Floor                      | Enforced by                                                                                                                         |
| ----------------------------------------------------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Read the Workspace, its Members, Projects                   | `viewer`                   | membership (step 3); `workspace:read`, `project:read`                                                                               |
| Create or edit a Project                                    | `member`                   | `@Roles("member")`, `project:write`; a token with `projects:write`                                                                  |
| Archive or restore a Project                                | `admin`                    | `archived` in the `member`-floor `PATCH`, checked in `ProjectsService.update` against `project:manage`; a `member`'s is `403` whole |
| Delete a Project                                            | `admin`                    | `@Roles("admin")`, `project:manage`; session only                                                                                   |
| Start an AI generation                                      | `member`                   | `@Roles("member")`, `ai:generate`; the monthly plan limit; session only                                                             |
| Read a conversation and a reply's stream                    | `viewer`                   | membership; `conversation:read`, re-read on every read of an open stream; session only                                              |
| Start, rename or delete a conversation; send, stop or retry | `member`                   | `@Roles("member")`, `conversation:write`; the monthly plan limit on a send and a retry; session only                                |
| Rename the Workspace, change its slug                       | `admin`                    | `@Roles("admin")`, `workspace:update`                                                                                               |
| Invite; list, resend, revoke invitations                    | `admin`                    | `@Roles("admin")`, `member:invite`, `canAssignRole`; a confirmed address                                                            |
| Change a Member's role                                      | `admin`                    | `@Roles("admin")`, `member:set_role`, `canAssignRole`; never a role above one's own, never `owner`                                  |
| Remove a Member                                             | `admin`; any role to leave | `@Roles("viewer")`; `removeMember` requires `member:remove` unless `:userId` is the caller                                          |
| Read the audit log                                          | `admin`                    | `@Roles("admin")`; the `audit_log` feature                                                                                          |
| List, create, revoke service tokens                         | `admin`                    | `@Roles("admin")`, `service_token:manage`; creating needs the `service_tokens` feature                                              |
| Delete the Workspace, transfer ownership                    | `owner`                    | `@Roles("owner")`, `workspace:delete` or `workspace:transfer`; the owner read again under the row's lock                            |
| Checkout, the billing portal                                | `owner`                    | `@Roles("owner")`, `workspace:billing`                                                                                              |

The web cannot read `ROLE_PERMISSIONS` — it lives in `apps/api` — so it
decides what a screen offers from the envelope's `role` against the same
floors, restated as `ROLE_FLOOR` in `apps/web/lib/roles.ts`. The API's `403`
stays the authority. `test/role-floors.e2e-spec.ts` walks every scoped route
with all four roles, read from Nest's own route metadata, so a new route is
walked the day it is added.

### Owner rules

Enforced in `WorkspacesService`, not by a floor, because they are about the
shape of the membership set rather than one actor:

- A Workspace has exactly one `owner`: `workspaces.owner_id`, whose Member row
  carries `owner`. No invitation or role change grants `owner`
  (`canAssignRole`); the owner's own role changes only by transfer.
- `POST /workspaces/:workspaceId/transfer` hands the Workspace to another
  Member in one transaction: they become `owner` and `owner_id`, the caller
  becomes `admin`, one `member.role_changed` per side. Locks are taken in the
  order every other write takes them (the new owner's User row, the
  Workspace row, the two Member rows by id), and the caller's role is read
  again under its lock, so of two transfers racing from one owner the second
  is refused.
- The owner cannot leave or be removed (`409`), and cannot delete their
  account while they own a Workspace (`409`, naming each).
- Deleting a Workspace reads the owner again under the Workspace row's lock,
  so a delete that queued behind a transfer is refused.

### Invitations

An invitation is an `invitations` row with a hashed 32-byte token, a role
below `owner` and a seven-day expiry; its state — `pending`, `accepted`,
`revoked`, `expired` — is derived from its timestamps, never stored
(`invitationState()`). The token lookup behind `GET /invitations/:token` and
`/accept` is a root-pool read (`acme_private.invitation_by_hash`), because the
caller is not a Member yet. Accepting opens its own tenant scope for the
invitation's Workspace — which its route cannot name — at the `mutation`
timeout, requires the session's address to be the invited one, spends the
invitation under that very token, adds the Member with `member.joined` and
makes the Workspace the User's `last_workspace_id`. A resend, revoke or expiry
that lands first leaves nothing written and is `404`. Seats and the other
rules are scope 02.

## Workspace scoping

### Reaching the database

`TenantTransactionInterceptor` — applied on every controller with
`@UseInterceptors(...)`, not globally — picks the context off the request and
opens the request's tenant scope through `TenantScopes.run`
(`common/tenant/tenant-scopes.ts`):

```ts
const afterCommit: Array<() => Promise<void>> = []
const result = await withTenant(db, settings, (tx) =>
  // set_config('app.workspace_id', …, true), app.project_id and
  // statement_timeout have already run on this transaction's connection
  TenantStorage.run({ workspaceId, context, db: tx, afterCommit }, handler)
)
for (const callback of afterCommit) await callback() // after the commit; a failure is logged
return result
```

- Inside the scope, `tenantDb()` returns the transaction and `workspace()` the
  context, so a repository needs no `tx` parameter threaded through six call
  frames; outside every scope `tenantDb()` throws `WorkspaceContextMissing`.
- The transaction carries `app.workspace_id` — what row-level security reads —
  and the statement timeout of the route's `@RouteClass()`: `list` and
  `detail` 5 s, `mutation` 10 s, `admin` 60 s (a Workspace's deletion),
  `public` 3 s; a job's scope runs at the database default of 10 s.
- `afterTenantCommit(fn)` is how anything durable leaves the process: a job
  enqueued inside the transaction can be claimed before its rows exist, and
  one enqueued by a transaction that then rolls back describes rows that
  never will (architecture 06 § Invariants).
- `TenantScopes.run` refuses to open inside another scope, and nothing inside
  a scope takes a second connection: two connections per request exhaust a
  pool of ten at ten concurrent requests, and every one of them then waits for
  a connection the others hold. For the same reason statements inside a scope
  run one after another, never under `Promise.all`, and `OutboundHttp` refuses
  to make a call inside a scope, whose connection it would hold across the
  network's latency.

A route the guard scopes no Workspace for passes through the interceptor and
opens nothing: `/auth/*`, `GET /workspaces`, the invitation token routes,
health. Those read the root pool through the exceptions below, or open a scope
of their own for a Workspace their route cannot name:

| Opens its own scope                       | For                                                                             |
| ----------------------------------------- | ------------------------------------------------------------------------------- |
| `WorkspacesService.inNewWorkspace`        | sign-up and `POST /workspaces`, keyed by the id it mints first                  |
| `WorkspacesService.acceptInvitation`      | the invitation's Workspace, after the root-pool token lookup                    |
| `ServiceTokensService.authenticate`       | the Workspace the token names, for the hash lookup                              |
| each job's processor                      | the `workspaceId` in its payload (below)                                        |
| `MaintenanceProcessor`                    | each Workspace a scheduled clean-up's lookup names, one scope at a time (below) |
| `MessagesService.readStream`              | each read of an open reply stream, a `@TenantStream()` route (below)            |
| `TenantScopes.within(tx, workspaceId, …)` | account deletion's one transaction, entering each Workspace in turn             |

`TenantRouteCheck` fails the boot on a route outside the interceptor or
without a `@RouteClass()`, and on an `@Idempotent()` route that is not a
`POST`, is not scoped to a Workspace, or runs its interceptor outside this
one.

### Row-level security

Two database roles (ADR-005):

| Role                         | Connects with            | May                                                                                                                                       |
| ---------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| the owner                    | `DATABASE_MIGRATION_URL` | own every table; run migrations and the test harness; nothing else                                                                        |
| `acme_runtime` (the runtime) | `DATABASE_URL`           | `SELECT`, `INSERT`, `UPDATE`, `DELETE` on the tables it is granted; no `SUPERUSER`, `BYPASSRLS`, `CREATEROLE` or `CREATEDB`; owns nothing |

The API and the worker refuse to boot as anything stronger than the runtime
role (`database/assert-runtime-role.ts`): a role that owns a table or
bypasses row-level security would make every policy decorative.

The security migration (`drizzle/0001_security.sql`) creates the runtime role
and enables row-level security on every table with a `workspace_id`, with one
policy each:

```sql
CREATE POLICY workspace_isolation ON <table> TO acme_runtime
  USING      (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
  WITH CHECK (workspace_id = nullif(current_setting('app.workspace_id', true), '')::uuid)
```

`workspaces` gets the same policy on `id`. With no setting the policy admits
nothing, so a query that escaped its scope returns no rows rather than
another tenant's. One table carries `workspace_id` under a policy of its own:
`billing_events`, written before its Workspace is known, whose
`billing_event_scope` admits an event only while it is unassigned or from its
own Workspace's scope (architecture 11 § Data). A migration that adds a tenant table calls
`SELECT acme_private.enable_tenant_rls('public.<table>')` beside its
`CREATE TABLE`; `test/row-level-security.int-spec.ts` fails on a table with a
`workspace_id` and no policy. The audit log's privileges are narrower still
(architecture 03 § The audit log).

### The `acme_private` lookups

A few reads must cross Workspaces before any scope exists. Each is a fixed
`SECURITY DEFINER` function in the `acme_private` schema — a fixed query and
return shape, an owner-controlled `search_path`, no dynamic SQL — and the
runtime role may execute these and nothing else in that schema:

| Function                                                        | Answers                                                                                  | Called by                                                                    |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `item_scope(kind, id)`                                          | the Workspace (and Project) an id-addressed item belongs to                              | `AccessGuard` step 3 (`scopeOf`)                                             |
| `membership_for(workspace, user)`                               | the caller's Member row                                                                  | `AccessGuard` step 3 (`membershipOf`)                                        |
| `memberships_for(user)`                                         | the User's Workspaces with their role                                                    | `GET /auth/me`, `GET /workspaces`                                            |
| `owned_workspaces(user)`                                        | the Workspaces a User owns                                                               | account deletion, the ownership cap                                          |
| `lock_memberships(user)`                                        | the User's Member rows, locked                                                           | account deletion                                                             |
| `taken_slugs(prefix)`                                           | the Workspace slugs a new one could collide with                                         | slug resolution                                                              |
| `invitation_by_hash(hash)`                                      | an invitation and what its landing page shows                                            | the invitation token routes                                                  |
| `workspace_for_billing(subscription, customer)`                 | the Workspace holding a billing subscription or customer                                 | the worker, applying a billing webhook (architecture 11)                     |
| `workspaces_with_stale_replies(stale_ms, after_id, page_size)`  | the ids of the Workspaces holding a reply in flight for longer than `stale_ms`           | the worker's `sweep-stuck-replies` job (architecture 06 § Scheduled work)    |
| `workspaces_with_expired_keys(expired_by, after_id, page_size)` | the ids of the Workspaces holding a stored `Idempotency-Key` answer that expired by then | the worker's `prune-idempotency-keys` job (architecture 06 § Scheduled work) |

The two `workspaces_with_…` lookups answer Workspace ids and nothing else —
never a reply, a key or a stored answer — at most 500 at a time, in id order
from `after_id`. Neither answers a wider question than its clean-up asks,
whatever its arguments: the first never looks at a reply younger than a
minute, the second never at an answer that has not expired on the database's
own clock. They are how a clean-up that must visit every Workspace with
work finds them without a statement that reads across Workspaces: what it
then reads or changes, it does in each Workspace's own scope.

`enable_tenant_rls` and the audit trigger's function are helpers the runtime
role cannot call. Since `0002_default_function_privileges.sql`, a function a
later migration creates is not executable by `PUBLIC`; that migration grants
the runtime role what it may call, explicitly. A new item kind for flat routes
is a branch of `item_scope`, a row of `ItemKind` (`workspaces.repository.ts`)
and a key of `SCOPING_PARAMS` (`access.guard.ts`), in one change. A column
added to `workspaces` re-creates `memberships_for` with it — the RLS suite
fails until it does.

### Jobs

A job has no request, so its processor opens the scope itself with
`TenantScopes.run({ workspaceId }, …)` from the id in its payload, so the
job's reads, writes and audit events are one transaction and a job that fails
halfway leaves nothing for its retry to trip on. `send-mail` touches no tenant
row and opens none. A scheduled clean-up (`sweep-stuck-replies`,
`prune-idempotency-keys`) has no payload to name a Workspace: it asks a
lookup above for the ids of the Workspaces with work and opens each one's
scope in turn, so its statements are bound by row-level security exactly as
a request's are. The third scheduled job, `prune-auth-records`, touches no
tenant row — expired sessions, auth tokens, OAuth states and old sign-in
failures belong to no Workspace — so it opens no scope and asks no lookup:
it works through the auth repository, a root-pool exception already
(§ Invariants). See architecture 06.

## Invariants

1. Every tenant table carries `workspace_id` and the `workspace_isolation`
   policy; `workspaces` carries it on `id`, and `billing_events` its own
   (`test/row-level-security.int-spec.ts`).
2. The API and the worker connect as a role that owns no table and cannot
   bypass row-level security, and refuse to boot otherwise
   (`assertRuntimeRole`; the RLS suite).
3. Every scoped route runs inside `TenantTransactionInterceptor` and declares
   a `@RouteClass()` (`TenantRouteCheck`, at boot), and every handler declares
   `@Auth()` (`RouteAuthCheck`, at boot).
4. Every repository reads the scope's transaction with `tenantDb()`, except
   the root-pool exceptions below (`common/tenant/repositories.spec.ts`), and
   only the files below may import the root `Database` or the pool
   (`acme/api-tenant-db`, `ROOT_POOL_EXCEPTIONS` in `apps/api/eslint.config.js`).
5. A scoped request is one transaction on one connection: a throw anywhere
   rolls every write back, the mail it asked for included
   (`test/tenant-transactions.e2e-spec.ts`). The one exception is a
   `@TenantStream()` route — chat's reply stream, a session-scoped `GET`
   that stays open for minutes: the interceptor opens nothing for it, and
   each of its reads runs in a short scope of its own that re-checks the
   reader's membership and permission (ADR-014; `TenantRouteCheck` fails the
   boot on the decorator anywhere else).
6. An unknown or foreign item id is `404` and a malformed one `422`, before
   any role is considered (`test/flat-routes.e2e-spec.ts`).
7. Every scoped route answers `403` below its floor and succeeds at and above
   it, for all four roles (`test/role-floors.e2e-spec.ts`).
8. The runtime role may execute exactly the lookups in `acme_private` listed
   above, and `PUBLIC` none (the RLS suite).
9. Nothing enqueues before its transaction commits (architecture 06 §
   Invariants).

The **root-pool exceptions** — the only files that may take the root
`Database` or the pool, each for a reason no scope can serve:

| File (`apps/api/src/`)                                        | Why                                                                                                                                                                                                                                                |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `database/**`                                                 | the module that provides the pool; the migration, runtime-provisioning and demo-seed scripts                                                                                                                                                       |
| `common/tenant/tenant-scopes.ts`                              | opens every tenant transaction on it                                                                                                                                                                                                               |
| `common/rate-limit/rate-limit-storage.repository.ts`          | global request counters, counted before any scope exists; it refuses to run inside one                                                                                                                                                             |
| `modules/auth/auth.repository.ts`                             | `users`, `sessions`, `user_identities`, `auth_tokens`, `login_attempts`, `oauth_states`, `user_preferences`: no tenant rows, and needed before any Workspace is known; the worker's `prune-auth-records` job deletes the expired ones through it   |
| `modules/workspaces/workspaces.repository.ts`                 | the guard's id-to-Workspace and membership lookups, the membership list behind `GET /auth/me` and `GET /workspaces`, the invitation token lookup, and account deletion's cross-Workspace reads on its own transaction — all through `acme_private` |
| `modules/billing/billing-events.repository.ts`                | billing webhooks, stored before any Workspace is known, and the worker's lookup of the Workspace an event concerns (`acme_private.workspace_for_billing`)                                                                                          |
| `modules/maintenance/maintenance.repository.ts`               | which Workspaces a scheduled clean-up has work in, asked before any scope is open: the two `acme_private.workspaces_with_…` lookups, which answer ids alone; it reads no table                                                                     |
| `health/database.health.ts`, `health/queue-metrics.health.ts` | readiness, which asks the database itself                                                                                                                                                                                                          |

Specs provide stand-ins for the root pool. A new exception is a row here and
in `ROOT_POOL_EXCEPTIONS`, in the same change, with its reason.

## Open items

- Deleting a Workspace does not cancel its subscription at Dodo, and neither
  does deleting an account, which must first transfer or delete every
  Workspace it owns (architecture 11 § Open items).
