# 01 · System overview

**Scope refs:** all · **Decisions:** ADR-001, ADR-002, ADR-003, ADR-010,
ADR-012

The whole system on one page: what runs, what talks to what, and the path a
request and a job take. Names are from [00](00-registry.md).

## Topology

```
                 ┌──────────────────────── Railway project (ADR-012) ───────────────────────┐
 browser ──https─▶ web      Next.js standalone server        :3000                           │
    │            │   │ Server Components call the API with the session cookie                 │
    │            │   ▼ (private network, API_INTERNAL_URL; or the /api/v1 rewrite)            │
    └───https───▶│ api      NestJS, dist/main.js               :4000  ──┐                      │
                 │   │ produces jobs, never consumes them              │                      │
                 │   ▼                                                  ▼                      │
                 │ PostgreSQL 18   public (Drizzle)  ·  bullmq (queues)  ·  acme_private       │
                 │   ▲                                                                         │
                 │ worker   NestJS, dist/worker.js   same image as api; /api/v1/health only   │
                 └───│─────────────────────────────────────────────────────────────────────────┘
                     └──OutboundHttp──▶ Resend · Anthropic · OpenAI · Dodo Payments · GitHub · Google
 Dodo Payments ──webhook──▶ api  POST /api/v1/webhooks/dodo
```

The browser talks to the web server for pages and to the API for data: either
directly at `NEXT_PUBLIC_API_URL`, or through the web host's `/api/v1/*`
rewrite when `API_INTERNAL_URL` is set, so one public origin can front both.
Only the API and the worker reach PostgreSQL, and only through `OutboundHttp`
does either reach anything else (architecture 07 § Outbound requests).

## Units

| Unit            | Runs                                                  | Scales on                  | State                                                               |
| --------------- | ----------------------------------------------------- | -------------------------- | ------------------------------------------------------------------- |
| `web`           | `node apps/web/server.js` (Next standalone)           | page traffic               | none                                                                |
| `api`           | `node dist/main.js` — `AppModule`                     | request latency            | none; sessions are rows                                             |
| `worker`        | `node dist/worker.js` — `WorkerModule`                | job throughput             | none; jobs are rows                                                 |
| pre-deploy step | `node dist/database/predeploy.js`, before each deploy | —                          | migrations under an advisory lock, then the runtime role's password |
| PostgreSQL      | Railway PostgreSQL 18 (`compose.yaml` locally)        | vertically, then a replica | everything, the queues included                                     |

`api` and `worker` are one Docker image with two entrypoints (ADR-003,
ADR-012); `src/dev.ts` runs both in one process for `pnpm dev`, so a queued
job is picked up without a second terminal. The worker also serves
`/api/v1/health` on its `PORT` and nothing else: no feature controller is
mounted there, which is what lets the platform health-check it like the API.

### The request/queue split

The API **produces** jobs and never processes them; the worker **consumes**
them and serves no product route. Processors are provided only by
`*-worker.module.ts` modules, which only `worker.module.ts` imports, so
`dist/main.js` cannot drain a queue by accident (architecture 06). This is
what lets the API scale on request latency and the worker on job throughput,
and why a slow job — a mail, a model call, a billing webhook — never holds a
request or its pooled connection.

## Packages

| Package                      | Holds                                                                                                                                                        | Built?                       |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| `packages/shared`            | Zod schemas, wire types, enumerations, plan tables, id helpers, `scrubUrl`                                                                                   | yes, to `dist/` (`tsc`)      |
| `packages/ui`                | Tokens (`globals.css`), fonts, the components, `lib/format`, `lib/keyboard`                                                                                  | no: apps compile the sources |
| `packages/email`             | The transactional mail templates (React Email) and `render()`, which the worker sends them through; `@acme/email/templates`, the registry alone, for the API | yes, to `dist/` (`tsc`)      |
| `packages/eslint-config`     | The shared flat configs (`base`, `node`, `next-js`)                                                                                                          | no                           |
| `packages/typescript-config` | The shared `tsconfig` bases                                                                                                                                  | no                           |

Nothing in `packages/*` imports from `apps/*`. Both apps compile against
`@acme/shared`, so a renamed field or problem code is a type error on both
sides of the wire, not a runtime surprise. The pnpm catalog pins one version
of each shared tool (ADR-001).

## Modules

`CoreModule` — the validated environment, logging, the database, the queues,
the cursor codec and `TenantScopes` — is shared by every entrypoint.
`AppModule` adds the request pipeline (`CommonModule`) and the HTTP feature
modules; `WorkerModule` adds the processors, provider availability and the
worker's health indicators.

| Module (`apps/api/src/`) | Owns                                                                                               | Scope      |
| ------------------------ | -------------------------------------------------------------------------------------------------- | ---------- |
| `common/`                | The request pipeline: guards, the tenant interceptor, idempotency, problems, pipes, `OutboundHttp` | 10         |
| `modules/auth`           | Users, sessions, identities, auth tokens, login attempts, preferences, service tokens              | 01, 05     |
| `modules/workspaces`     | Workspaces, Members, invitations, roles, plan limits                                               | 02, 06     |
| `modules/projects`       | Projects, the example resource                                                                     | 03         |
| `modules/audit`          | The audit log's one writer and its one route                                                       | 04         |
| `modules/mail`           | The `mail` queue's producer and processor, the Resend transport                                    | 01, 02     |
| `modules/ai`             | Model provider adapters, the price book, provider availability; AI generations                     | 07         |
| `modules/chat`           | Conversations, messages, the reply stream, the tool registry and the `chat` queue's processor      | 11         |
| `modules/billing`        | Checkout, the portal, the webhook and its processor, the Dodo Payments client                      | 06         |
| `modules/maintenance`    | The `maintenance` queue's processor and Job Schedulers: the worker's scheduled clean-ups           | 01, 10, 11 |
| `health/`                | `GET /api/v1/health` for both processes                                                            | 10         |

## Flows

### a. A request

1. `requestIdMiddleware` assigns `X-Request-Id` (a client's is kept when it is
   safe to echo) before any parser can fail; the JSON body parser (1 MiB) and
   the cookie parser run; `requestContextMiddleware` holds the id for the
   request's whole async chain.
2. `RateLimitGuard` counts the request against its bucket in
   `rate_limit_buckets` — before any authentication work, so a flood of bad
   credentials is bounded too (architecture 04 § Rate limiting).
3. `AccessGuard` resolves the credential (the session cookie or a bearer
   service token), enforces the CSRF pair on writes, turns the path's
   `:workspaceId` or item id into a `WorkspaceContext`, and checks the role
   floor (architecture 02 § Resolution).
4. `TenantTransactionInterceptor` opens the request's tenant transaction with
   `app.workspace_id` set and the route class's statement timeout; on an
   `@Idempotent()` route, `IdempotencyInterceptor` runs inside it
   (architecture 04 § Idempotency).
5. The pipes validate the body, query and path ids against the shared Zod
   schemas; the handler calls a service, which re-checks the specific
   permission and calls repositories, which read the transaction with
   `tenantDb()`. An audit event is written in the same transaction; a job is
   queued in an `afterTenantCommit` callback.
6. The transaction commits, the callbacks enqueue, and the response is
   `{ data }` or a cursor page. A failure anywhere rolls every write back and
   `ProblemDetailsFilter` renders it as `application/problem+json`.
7. `pino-http` writes one access line with the request id, the Workspace, the
   actor, the status, the latency and the problem `code`.

### b. A page load

1. `proxy.ts` sends a request for an app route that carries no session cookie
   to `/sign-in?next=…`; one with a cookie passes, its path recorded.
2. The `(app)` layout calls `GET /auth/me` with the cookie
   (`requireSession()`): a session the API no longer accepts goes to sign-in
   too. The envelope feeds the shell.
3. The page reads its own data through `withSession()`, streams panels behind
   `Suspense`, and hands client components their `initialData`; React Query
   takes over from there (architecture 05).

### c. A job

1. A service calls `afterTenantCommit(() => queue.add(…))`; the job is
   written to the `bullmq` schema only after the transaction that wrote its
   rows commits (architecture 06 § Invariants).
2. The worker claims it, `runJob` opens its log context, and the processor
   re-validates the payload, opens the job's tenant scope from the
   `workspaceId` it carries (a mail opens none), does the work and commits.
3. A retryable failure is retried on the queue's backoff; a permanent one is
   `UnrecoverableError` and kept among the failed jobs
   (architecture 09 § Failed jobs).

### d. Worker boot

`WorkerModule` refuses to construct when `MODEL_PROVIDERS_CONFIGURED` names a
provider whose key is missing, so a misconfigured deployment fails before a
processor starts (architecture 10). Then the processors connect to their
queues and the health listener starts on `PORT`.

### e. A deploy

Each API-image service's pre-deploy step runs `node dist/database/predeploy.js`
with the owner's `DATABASE_MIGRATION_URL`: Drizzle's migrations, then BullMQ's
schema, under one advisory lock so the API's and the worker's rollouts may
overlap, then the runtime role's password from `DATABASE_URL`
(`provision-runtime.js`). Then the new processes start, and the platform waits
for `/api/v1/health` before it moves traffic (architecture 09).

## Environments

| Environment | Runs                                                                                                                              | Notable differences                                                                                                       |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| development | `pnpm dev`: web on 3000 and `src/dev.ts` on 4000 unless the env files name other ports, PostgreSQL 18 from `compose.yaml` on 5436 | Swagger at `/api/docs`; mail is logged with its link when `RESEND_API_KEY` is unset; pretty logs; `/design-system` served |
| test        | Vitest; the e2e suites make a migrated database per worker                                                                        | logs silent; the log transport never writes a link                                                                        |
| production  | Railway: `web`, `api`, `worker`, PostgreSQL                                                                                       | `RESEND_API_KEY` and `APP_ENCRYPTION_KEY` required; no Swagger; HSTS and a strict CSP                                     |

## Invariants

1. The HTTP API never consumes a queue: processors are registered only through
   `worker.module.ts` (`src/worker.module.spec.ts`).
2. Every call out of `api` and `worker` goes through `OutboundHttp`
   (a lint rule; architecture 07 § Invariants).
3. Every tenant query runs in a tenant transaction as the runtime role
   (architecture 02 § Invariants).
4. The API and the worker boot only on a valid environment
   (`config/env.ts`) and only as a runtime role that cannot bypass row-level
   security (`assertRuntimeRole`).
5. `apps/*` never imports `apps/*`; `packages/*` never imports `apps/*`.

## Open items

- No metrics or tracing pipeline: logs are the only telemetry
  (architecture 09 § Observability).
