# 04 · API design

**Scope refs:** 01–07, 10 · **Decisions:** ADR-002, ADR-004, ADR-006

The HTTP contract: routes, response shapes, errors, validation, pagination,
idempotency, rate limits and the OpenAPI document. Every route, header and
problem code is named in [00](00-registry.md); this file is how they behave.

## Shape

- **Base path** `/api/v1`: the global prefix `api` and URI versioning with a
  default of `1` (`app.setup.ts`, from `API_PREFIX` and `API_VERSION` in
  `@acme/shared/constants/app`). A breaking change is a `v2` route beside the
  old one, never an edit of `v1` in place.
- **JSON in and out**, one body limit of 1 MiB for every route; a larger body
  is `413 payload_too_large` before any controller runs. The one response that
  is not JSON is a chat reply's stream, `GET /messages/:messageId/stream`:
  `text/event-stream`, each event's `data` a JSON object, and a failure before
  the first byte still a problem body (ADR-014).
- **snake_case keys** on the wire (`next_cursor`, `workspace_id`). The one
  exception is `PlanLimits`' keys, carried verbatim — `generationsPerMonth` in
  the session envelope's `limits` and in a `plan_limit_reached` body's `limit.key`
  — so the envelope equals `PLAN_LIMITS[plan]`.
- **RFC 3339 timestamps** with an offset, always (`timestampSchema`).
- **Prefixed ids** on the wire, UUIDs in the database (ADR-004): a response
  mapper renders every id with `wireId()`, and a path or body id is parsed back
  at the edge.

## Routes

Flat, after the scoping id (ADR-006):

| Kind                        | Shape                                      | Example                                                                        |
| --------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------ |
| A Workspace's collection    | `/workspaces/:workspaceId/<collection>`    | `GET /workspaces/:workspaceId/projects`                                        |
| An item                     | `/<collection>/:<item>Id`, by its id alone | `PATCH /projects/:projectId`, `GET /ai-generations/:generationId`              |
| Workspace-nested exceptions | memberships, invitations, service tokens   | `DELETE /workspaces/:workspaceId/members/:userId`                              |
| A transition                | `POST` to a verb                           | `POST /workspaces/:workspaceId/transfer`, `…/invitations/:invitationId/resend` |
| The account                 | `/auth/*`, the session's own               | `PATCH /auth/me/preferences`                                                   |

The Member, invitation and service-token routes stay under their Workspace
because a Member has no id of its own and the other two are administered only
from the Workspace's settings. Updates are `PATCH` with a merge-patch body,
never `PUT`; archiving a Project is its `archived` field, not a verb. The guard
reaches the Workspace from `:workspaceId` or from the item's id (architecture
02 § Resolution), so a handler never takes a Workspace from a body or a query.
The full table, each route's auth mode and its floor, is the registry's
[API routes](00-registry.md#api-routes).

### Module layout

A feature is one directory under `apps/api/src/modules/<name>/`:
`<name>.module.ts`, `<name>.controller.ts` (the routes, their decorators and
nothing else), `<name>.service.ts` (the permission re-check, the plan limit,
the audit event, the enqueue), `<name>.repository.ts` (the queries),
`<name>.config.ts` (its constants), `dto/` (the OpenAPI response classes and
the wire mappers `toXDto`, `fromCreateX`, `fromXPatch`) and `core/` (pure
functions with their own specs). A module with background work adds
`<job>.job.ts`, `<name>.processor.ts` and `<name>-worker.module.ts`
(architecture 06).

Every route carries, readably:

```ts
@Post("workspaces/:workspaceId/projects")
@RouteClass("mutation")          // the tenant transaction's statement timeout
@HttpCode(HttpStatus.CREATED)
@Auth("session", "token")        // who may call it
@TokenScope("projects:write")    // what a token needs
@Roles("member")                 // the floor the guard checks
@Idempotent()                    // honours Idempotency-Key
@ApiOperation({ operationId: "projects_create", summary: "Create a project" })
```

## Responses

| Answer       | Shape                                                      | Built with                                         |
| ------------ | ---------------------------------------------------------- | -------------------------------------------------- |
| One resource | `{ data: { … } }` (`Envelope<T>`)                          | `envelope(dto)`, documented `@ApiEnvelopeResponse` |
| A list       | `{ data: [ … ], next_cursor, has_more }` (`CursorPage<T>`) | `cursorPage(page, toDto)`, `@ApiPageResponse`      |
| Nothing      | `204 No Content`                                           | `@HttpCode(HttpStatus.NO_CONTENT)`                 |
| A failure    | `application/problem+json`                                 | `throw Problems.…`                                 |

A client unwraps one resource and a page the same way, and there is no
`{ ok: false }`: a failure has a status that says so. Both shapes are
`@acme/shared/types/pagination`, and the web reads them with `apiData()` and
`apiPage()`. Every response carries `X-Request-Id`.

## Errors

Every failure is an RFC 9457 problem document with two members of our own:

```json
{
  "type": "urn:acme:problem:plan_limit_reached",
  "title": "Plan limit reached",
  "status": 403,
  "detail": "The Free plan includes 3 active projects, and this workspace has 3. Upgrade to Pro for more.",
  "code": "plan_limit_reached",
  "request_id": "req_4f1c…",
  "limit": { "key": "projects", "value": 3 },
  "current": 3,
  "upgrade_path": "pro"
}
```

- `code` is the contract: clients branch on it, never on the status or the
  `detail`. The catalogue is `PROBLEM_CODES` in
  `@acme/shared/types/problem`, which the API re-exports rather than copying,
  and each code's status and meaning is the registry's
  [Problem codes](00-registry.md#problem-codes). A new failure mode is a new
  code there first, then a title in `problem.exception.ts` (a missing title is
  a compile error).
- `detail` is a sentence for the reader, saying what to do next;
  `validation_failed` adds `errors[]`, one per field (`path`, `message`,
  `code`); `plan_limit_reached` adds `limit`, `current` and `upgrade_path`,
  so a client renders the refusal without knowing any plan's numbers.
- Services throw `Problems.notFound()`, `Problems.forbidden(…)`,
  `Problems.planLimit(…)` and the rest from `common/problems`.
  `ProblemDetailsFilter` renders every failure — a Nest `HttpException`, a
  `ZodError`, a PostgreSQL error (unique or foreign-key violation `409`, the
  audit trigger `409`, a cancelled statement or lost connection `503`) —
  and anything unknown as `500 internal` whose message never leaks; the
  request id is the reference a user quotes.
- A missing membership is `404`, not `403`: whether a Workspace or an item
  exists is itself private. `403 forbidden` names the role the action needs.
- Below `500` nothing is logged beyond the access line, which carries the
  `code`; a `500` is logged with its exception (architecture 07 § Logging and
  redaction).

## Validation

One Zod schema per shape, in `@acme/shared/schemas`, used by the API to
validate and by the web to type its requests (ADR-002). There is no
class-validator DTO and no global validation pipe:

- `@Body(new ZodBodyPipe(schema))` and `@Query(new ZodQueryPipe(schema))`
  (`common/pipes/zod-body.pipe.ts`) parse against the shared schema and
  answer `422 validation_failed` with the first twenty issues. A write with no
  body is validated as `{}`, so the schema decides whether that is enough.
- Every input schema is a `z.strictObject`: an unknown key is refused, not
  dropped — a client that sends a field we do not know believes something we
  do not implement. A misspelt query parameter is therefore `422`, never a
  filter silently not applied.
- A `PATCH` body is the create schema's `.partial()`; `null` is accepted only
  where a field is `.nullable()`, which is where it means "clear it".
- A path id goes through `ParseIdPipe(prefix)`: a malformed id, or one of
  another prefix, is `422` before any query, never a PostgreSQL cast error and
  never a `404`. A body id is turned into its UUID by the DTO mapper and read
  inside the path's Workspace, so a foreign one is `404`.
- `@ApiZodBody(schema)` documents the body from the same schema the pipe
  validates with, so the OpenAPI document and the validation cannot describe
  two different bodies.

## Pagination

Every list is keyset paged and returns the cursor envelope, including a list
that will never have a second page:

- **Query:** `?cursor=` (the previous page's `next_cursor`) and `?limit=`
  (1 to `MAX_PAGE_SIZE` 100, default `DEFAULT_PAGE_SIZE` 25, from
  `@acme/shared/constants/app`), plus the list's own filters. Each list's
  query schema extends `pageQuerySchema`.
- **Answer:** `next_cursor` is null on the last page and `has_more` is always
  `next_cursor !== null`; `total_count` appears only where counting is cheap,
  and a client never assumes it.
- **Cursors are opaque and signed** (`common/http/cursor.ts`): base64url JSON
  of the last row's sort values, the id last, plus an HMAC-SHA256 over it and
  the query that produced it — the list, the Workspace and every filter. A
  cursor from another list, filter or Workspace fails verification and is
  `422 validation_failed` on `cursor`, so a client cannot edit a position into
  another tenant's keyspace, and a changed filter starts from the first page.
  The key is derived (HKDF) from each entry of `APP_ENCRYPTION_KEY`: the first
  signs, every listed one verifies, so the key rotates by prepending a new one.
  Outside production an unset key falls back to a published development key,
  with a warning at boot; production refuses to boot without one.
- **Services** page with `CursorCodec.read(scope, page, fetch, positionOf)`;
  repositories with `keysetAfter` and `keysetOrder` (architecture 03 § Keyset
  pagination in SQL).

Two bounded lists answer `{ data: [...] }` instead: `GET /auth/identities` and
`GET /auth/oauth/providers`, each at most one row per OAuth provider.

## Idempotency

A `POST` that creates something or spends money honours `Idempotency-Key`.
The route carries `@Idempotent()` beneath the controller's
`TenantTransactionInterceptor`, and its module imports `IdempotencyModule`.
With the header, inside the request's own transaction,
`IdempotencyInterceptor`:

1. checks the key: 1 to 255 visible ASCII characters, else `422`;
2. holds it for the transaction; a request with the same key still running
   makes this one `409 conflict` with `Retry-After: 1`;
3. compares a live stored answer by its request hash — the caller, the method,
   the path with its query, and the SHA-256 of the body in a canonical form
   (keys sorted at every depth, so a retry that serialises the same object in
   another order is the same request). Equal, the stored body is sent again
   under the route's status and the handler never runs: nothing is written
   twice, no mail is queued twice. Different, `409 idempotency_mismatch`;
4. with no stored answer, runs the handler and stores its status and body in
   the same transaction, before it commits.

Only an answer that commits is stored: a refusal rolls the row back with
everything else, so the retry runs again — and a seat freed in between lets it
through. Keys belong to the Workspace and live 24 hours
(`apiConfig.idempotencyKeyTtlHours`). The replay goes out under the route's
own `@HttpCode()`, and a stored status the route no longer answers with is
`409 idempotency_mismatch`: never change an `@Idempotent()` route's success
status in place.

A stored answer is the route's whole response, so it holds a copy of what the
request created for as long as its row lives: replayed for 24 hours, and
stored until the worker's hourly prune deletes it (architecture 03 §
Idempotency keys). Where deleting an
item must leave no copy of its content, the deletion forgets the item's stored
answers in its own transaction: `IdempotencyRepository.forgetAbout(workspaceId,
wireId, fields)` deletes the Workspace's answers, expired or not, that hold
the item's wire id under one of the named fields, at any depth. A body `jsonb`
cannot hold — a string with a NUL escape — is matched as text, by the quoted
id. A conversation's deletion calls it with `id` and `conversation_id`
(architecture 10 § Deleting a conversation). A key forgotten this way is a new
key: its request runs again and meets the item's `404`.

Keyed today: the invite (`POST /workspaces/:workspaceId/members`), the
Project create (`POST /workspaces/:workspaceId/projects`), the AI generation
create (`POST /workspaces/:workspaceId/ai-generations`) and chat's three: a
conversation's create (`POST /workspaces/:workspaceId/conversations`), a
message's send (`POST /conversations/:conversationId/messages`) and a reply's
retry (`POST /messages/:messageId/retry`). The web mints one key per action with
`newIdempotencyKey()` and sends the same key when that action is retried with
the same body (architecture 05 § Data). Unkeyed on purpose, and named in
`common/idempotency/idempotent-routes.spec.ts` with their reasons:

| Route                                            | Why no key                                                                                                                                                                                                                                  |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /auth/register`                            | it creates the Workspace a key would belong to                                                                                                                                                                                              |
| `POST /workspaces`                               | the same: the Workspace does not exist until it commits                                                                                                                                                                                     |
| `POST /workspaces/:workspaceId/service-tokens`   | its answer carries the token's secret, shown once and never stored, so there is nothing to replay                                                                                                                                           |
| `POST /workspaces/:workspaceId/billing/checkout` | its answer is a hosted checkout the provider makes after the transaction commits, so there is nothing to store; a retry opens another checkout, nothing is charged until the owner pays, and a second is refused once a subscription exists |

`idempotent-routes.spec.ts` fails on a new `POST` answering `201` without
`@Idempotent()` or a row there, and `TenantRouteCheck` fails the boot on an
`@Idempotent()` route that is not a `POST`, is not scoped to a Workspace, or
runs outside the tenant transaction.

## Rate limiting

`RateLimitGuard` (`common/rate-limit/`) runs before `AccessGuard`, so
authentication work itself is bounded, with fixed windows counted in
`rate_limit_buckets` and shared by every replica (architecture 03):

| Policy    | Applies to                  | Tracked by                                                       | Limit        |
| --------- | --------------------------- | ---------------------------------------------------------------- | ------------ |
| `auth`    | the public `/auth/*` routes | the caller's address                                             | 30 a minute  |
| `session` | everything else             | the service token, else a **verified** session, else the address | 300 a minute |

A random cookie never mints a fresh bucket: only a session the API verifies
keys one. Every response carries `X-RateLimit-Limit`, `X-RateLimit-Remaining`
and `X-RateLimit-Reset`; past the limit the answer is `429 rate_limited` with
`Retry-After`. The client address is read through `TRUSTED_PROXY_HOPS`, never
from a raw `X-Forwarded-For` (architecture 07 § Rate limits). The sign-in
lockout — ten failed checks per address in fifteen minutes — is separate and
per address, not per caller (architecture 02 § Password sign-in).

## Route classes and timeouts

Every route declares `@RouteClass()`, which sets the statement timeout of its
tenant transaction (`apiConfig.statementTimeouts`): `list` and `detail` 5 s,
`mutation` 10 s, `admin` 60 s for a Workspace's deletion, `public` 3 s. A
route the guard scopes no Workspace for opens no transaction and its class
sets nothing; it is recorded for the day the route opens one.
`TenantRouteCheck` fails the boot on a route with no class.

## OpenAPI

The document is generated from the decorators —
`@ApiOperation({ operationId })`, `@ApiEnvelopeResponse`, `@ApiPageResponse`, `@ApiZodBody`,
`@ApiProblems(...)` — and committed as `apps/api/openapi.json`:

- `pnpm --filter api openapi` writes it (keys sorted, so an unrelated change
  produces no diff); `pnpm --filter api openapi:check` fails when the
  committed file is stale, and CI runs it. Regenerate after changing a route or
  a DTO.
- Swagger UI is served at `/api/docs` outside production, never in it.
- The public docs render their API reference from the same file
  (`apps/web/features/docs/api-reference.tsx`, scope 09), so the reference
  cannot drift from the API.

## Invariants

1. Every path the API serves is a row of the registry's API routes table,
   with its auth mode and floor (`test/flat-routes.e2e-spec.ts`, which reads
   the registry; `test/role-floors.e2e-spec.ts`).
2. Every handler declares `@Auth()` and `@RouteClass()` and runs inside the
   tenant interceptor (`RouteAuthCheck`, `TenantRouteCheck`, at boot).
3. Every response is `{ data }`, a cursor page, a `204` or a problem document,
   and every id in it is prefixed (`test/flat-routes.e2e-spec.ts`).
4. Every body and query is its shared schema, strict; a malformed path id is
   `422` (`test/flat-routes.e2e-spec.ts`).
5. Every `POST` answering `201` is `@Idempotent()` or named with its reason
   (`common/idempotency/idempotent-routes.spec.ts`), and each keyed route has a
   replay and a mismatch case: in `test/idempotency.e2e-spec.ts`, or in its own
   suite when it needs set-up of its own (`test/ai-generations.e2e-spec.ts`).
6. The CORS lists name only headers the registry holds
   (`common/api.constants.spec.ts`).
7. `openapi.json` matches the code (`openapi:check` in CI).

## Open items

- The unkeyed creating routes above stay unkeyed until each has a Workspace
  to key by and an answer that can be replayed.
- `GET /auth/identities` and `GET /auth/oauth/providers` are bounded lists in
  `{ data: [...] }`; a list that can grow gets the cursor envelope.
