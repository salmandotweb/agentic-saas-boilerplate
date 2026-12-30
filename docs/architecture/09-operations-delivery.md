# 09 · Operations and delivery

**Scope refs:** 10 · **Decisions:** ADR-003, ADR-007, ADR-012

How the code becomes running services, how a deploy changes the database, how
you know it is healthy, and what to look at when it is not. The step-by-step
runbook — first deploy, every variable — is
[`deploy/railway/README.md`](../../deploy/railway/README.md).

## Images

Two Dockerfiles, both built from the repository root:

| Image                 | Built from        | Runs                                                                                                                         |
| --------------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/Dockerfile` | `turbo prune api` | `node dist/main.js` by default; the worker runs `node dist/worker.js`, the pre-deploy step `node dist/database/predeploy.js` |
| `apps/web/Dockerfile` | `turbo prune web` | `node apps/web/server.js`, Next's standalone server                                                                          |

- **Pinned.** The base image is one Node 24 release (each `FROM` line;
  `.nvmrc` names the major) and Turborepo the lockfile's version, so
  rebuilding a commit builds the same image; Dependabot proposes the bumps.
- **Cached.** `turbo prune --docker` splits the manifests from the sources, so
  a change in `apps/web` does not invalidate the API's install layer; the pnpm
  store is a BuildKit cache mount, so a lockfile change downloads only what
  changed. CI builds both with the GitHub Actions layer cache.
- **Small and unprivileged.** The API image carries only its production
  dependencies (`pnpm deploy --prod`) and its migrations; the web image only
  the standalone server and its static files. Both run as the `node` user.
- **One image, three processes** for the API: the HTTP server, the worker and
  the migration step differ only in their command, so they can never run
  different builds of the code.
- `NEXT_PUBLIC_*` values are inlined into the browser bundle at build time, so
  they are build arguments of the web image, not runtime variables; a change
  to one is a rebuild. Neither has a default: a build without them fails and
  names both, rather than shipping a page that points at `localhost`.
- **Checked.** Both images carry a `HEALTHCHECK`: `GET /api/v1/health` on
  `PORT` for the API and the worker, `GET /` for the web app. A host with its
  own check (Railway) ignores it; the pre-deploy step, which listens on
  nothing, runs with it off.

## Hosting

Railway, one project, four services (ADR-012), declared in one file,
[`.railway/railway.ts`](../../.railway/railway.ts):

| Service    | Runs                      | Health check     |
| ---------- | ------------------------- | ---------------- |
| `api`      | `node dist/main.js`       | `/api/v1/health` |
| `worker`   | `node dist/worker.js`     | `/api/v1/health` |
| `web`      | `node apps/web/server.js` | `/`              |
| `Postgres` | Railway PostgreSQL 18     | —                |

The file is in Railway's Infrastructure as Code format. For each service it
holds the Dockerfile, the paths whose change redeploys the service, the start
command, the pre-deploy step, the health check, the restart policy and the
draining time, and the variables that wire the services together: the two
database URLs, the private address of the API, the origins and the two
generated secrets. The keys only the operator has stay out of it, listed as
variables it leaves alone. `railway config plan` shows what applying the file
would change and `railway config apply` makes the change; Railway reads
nothing from the repository when it deploys, so an edit takes effect when it
is applied. `scripts/railway-config.test.mjs` typechecks the file against
Railway's SDK and compares it with the Dockerfiles and the env schemas. It
replaces one JSON file per service in a format Railway has deprecated and
stops reading on 2027-01-01. **Wait for
CI** is on for every service, so a commit that fails CI never ships. Only
`web` has a public domain: it proxies `/api/v1` to the API over Railway's
private network (`API_INTERNAL_URL`), so the product has one origin and a
host-only cookie, as the Compose file does.

A replaced process gets `SIGTERM` and then a draining time before `SIGKILL`:
30 seconds for the API and the web app, 150 for the worker — above the 120
seconds a model provider may stay silent (`AI_PROVIDER_TIMEOUT_MS`), so a
provider call in flight ends by itself. Railway's own default is none. Both
processes close on
`SIGTERM` (`enableShutdownHooks`): the API stops accepting and finishes its
requests, the worker stops taking jobs and finishes the ones it holds
(`WorkerHealthModule`). A job killed anyway is BullMQ's to recover: its
stalled-job check returns the job to its queue once its 30-second lock has
expired, and the processor converges when it runs again (architecture 06 §
Consuming a job).

`deploy/compose/compose.yaml` is the host-neutral reference for the same
topology, for a machine of your own: a one-shot `migrate` service runs
`dist/database/predeploy.js` as the owner before the API and the worker start
as the runtime role, and only the web app is published, proxying `/api/v1` so
the product has one origin and a host-only cookie. CI's `docker` job starts
that file from the built images on every pull request, so the images are
proven to run, not only to build. Its README maps each piece to other hosts;
none of those is configured or tested here.

## Migrations at deploy

Each API-image service runs `node dist/database/predeploy.js` as its one
pre-deploy step, with the owner's `DATABASE_MIGRATION_URL`: `migrate.js` —
Drizzle's migrations, then BullMQ's schema, under a PostgreSQL advisory
lock, so the API's and the worker's rollouts may overlap — then
`provision-runtime.js`, which sets the runtime role's password from
`DATABASE_URL`. Both are idempotent, so whichever service deploys first
leaves the runtime role able to log in. Only after the step succeeds do the new processes
start, and the platform moves traffic once the health check answers.

The step is the only reader of the owner credential. Where the host can keep
the two apart it is the only holder too: the Compose file's `migrate` service
has it and the API and the worker do not. Railway hands a pre-deploy command
its service's variables, so there the credential is also in the running API's
and worker's environment, unread. Taking the step, and the variable, away
from one of the two services would start that service's new code without
waiting for the other's migration, so both keep it (Open items).

Because the old code keeps serving while the migration runs, a migration must
be safe for it: expand first — a nullable column, a new table, a backfill —
and drop what no running code reads only in a later release (architecture 03 §
Migrations).

## Health

`GET /api/v1/health` is the readiness check, on the API and on the worker's
listener alike:

| Check         | Up when                                                                                                                          | Where  |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `database`    | the pool answers a query                                                                                                         | both   |
| `queue`       | the queue backend answers for the probe queue, `mail` — the same answer for every queue; reports its job counts and live workers | both   |
| `providers`   | reports which model providers the worker holds keys for; never down                                                              | worker |
| queue metrics | reports each queue's waiting depth and its oldest waiting job's age; never down                                                  | worker |

- Each check has 3 seconds (`healthConfig.checkTimeoutMs`): a backend that
  accepts the connection and never answers fails the check instead of holding
  the probe open.
- A failure is `503` with Terminus's body — which check is down and why —
  rather than a problem document, because the operator reading
  `curl /api/v1/health` needs the reason.
- A worker count of zero is reported, not failed (`requireWorker: false`): a
  platform that restarts the API because the worker is down turns one outage
  into two.
- A healthy probe is logged below the production level, so the stream is not
  drowned; a failing one is logged.

## Logging

Every process writes one JSON object per line to stdout: `level`, `ts`,
`service` (`api`, `worker`, `dev` for the combined development process, or
`web`), `msg`, and the fields the call site passes. In the API,
`new Logger(Context)` writes through the same root pino logger.

- **One access line per request**: `method`, the scrubbed `path`, `route`,
  `status`, `latency_ms`, `request_id`, and — where the guard resolved them —
  `workspace_id`, `project_id`, `member_role` and the actor, plus the problem
  `code` on a failure. Nothing else logs per request.
- **Every line a request writes carries its `request_id`**, the id
  `X-Request-Id` echoes and every problem body quotes, so a user's screenshot
  names a line in the logs.
- **Every line a job writes carries** `queue`, `job`, `job_id` and the
  `request_id` of the request that enqueued it.
- **Levels** come from `NODE_ENV`, not a variable: `debug` in development,
  `info` in production, silent in tests.
- The web's server lines have the same shape; a server error is logged by
  `instrumentation.ts` with its digest, the reference the error page shows.

What must never be logged is architecture 07 § Logging and redaction.

## Observability

What exists: the structured logs above, the health checks, the worker's queue
counts, and the failed-job export below. What does not: a metrics pipeline,
tracing, alerting and a status page. Until they exist, put an uptime monitor
on the API's `/api/v1/health` and the web origin, a log drain with alerts on
`level: "error"` and on `job failed` lines with `status: "failed"` on their
last attempt, and a usage alert on the Railway project.

## Error tracking

No error tracker is wired in. Every server fault already passes through one
of three places, each of which writes one `level: "error"` line with the
exception and its stack, so a tracker attaches there and nowhere else:

| Seam                                                                 | Sees                                                      | Carries                                                    |
| -------------------------------------------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------- |
| `ProblemDetailsFilter` (`common/problems/problem-details.filter.ts`) | every API response of `500` and above                     | `request_id`, method, scrubbed path, `code`, the exception |
| `runJob`'s catch (`queue/run-job.ts`)                                | every job attempt that throws, `discarded` or `failed`    | `queue`, `job`, `job_id`, `request_id`, attempt, the error |
| `onRequestError` (`apps/web/instrumentation.ts`)                     | every server-side error Next.js catches, once per failure | `request_id`, scrubbed path, route, the error's `digest`   |

- **The cheapest tracker is the log drain**: alert on those lines
  (Observability below). It needs no code and sends nothing new out of the
  process.
- **A vendor SDK in the API or the worker makes its own HTTP requests, which
  the outbound-HTTP lint rule exists to prevent** (architecture 07 § Outbound
  requests): they would leave without the DNS pinning, the timeouts, the size
  caps and the per-host circuit. So add the SDK's package to the banned list
  in `apps/api/eslint.config.js` in the change that adds it, and use it only
  through a transport or `fetch` of your own that sends with `OutboundHttp`,
  the way ADR-010 sanctions a model SDK; or skip the SDK and post the event
  through `OutboundHttp` from the two API seams.
- **Report outside the tenant scope.** `OutboundHttp` refuses inside one;
  both API seams run after the scope has ended.
- **Send what the log line holds, not the raw error.** The `err` serializer
  (`telemetry/error-serializer.ts`) and `scrubUrl` already drop bound query
  values, a driver error's row and URL credentials; a prompt, a mail's body
  and a webhook's payload are never to leave (architecture 07 § Logging and
  redaction).
- **In the browser** the Content-Security-Policy allows connections to this
  origin and the API alone (`apps/web/lib/security-headers.ts`): a browser SDK
  needs its ingest origin added there, or a tunnel through this origin.
- A job's last attempt is the line whose `attempt` equals its `attempts`:
  alert on that one, not on every retry.

## Failed jobs

A job that exhausts its attempts, or throws `UnrecoverableError`, stays in its
queue's failed set — seven days, thirty on `billing`, one on `maintenance`.
`node dist/queue/failed-jobs.js` — `pnpm --filter api queue:failed` locally, or
a one-off command on the worker's service — is the operator's tool for them.
It connects as the runtime role (`DATABASE_URL`), as the worker does.

**Export.** With no retry flag it prints them as JSON, one object per queue:
the job's id, name, payload, error, attempts and when it failed, paged with
`--offset` and `--limit` (at most 500), filtered with `--queue`. It reads and
never changes a job. The payload is printed whole — a mail's holds its link —
so the output is for an operator's eyes only.

**Retry**, once the cause is fixed:

| Command                      | Moves back to waiting                                                        |
| ---------------------------- | ---------------------------------------------------------------------------- |
| `--retry <id>`               | the one failed job with that id, as the export prints it                     |
| `--retry-all --queue <name>` | every job failed in that queue when the command starts, oldest failure first |

- An id is unique within a queue, not across them: `--retry <id>` searches
  every queue, takes `--queue <name>` to search one, and asks for it when two
  queues have a failed job with the id. An id that names no failed job exits
  non-zero and changes nothing.
- `--retry-all` requires `--queue`: it never retries every queue at once. Each
  job is retried once — one that fails again while the command runs stays
  failed.
- A retry prints counts and never a payload: `{ queue, retried, skipped }`,
  and for `--retry-all` also `still_failed`, what the export would list
  afterwards. `skipped` counts jobs that were no longer failed when their turn
  came: a second operator retried it, or retention removed it.
- The retried job is the same job — its id and payload unchanged — with its
  attempts started again, so it climbs its queue's whole ladder (architecture
  06 § Failure) as a new job would.
- The command only moves the row. It starts no consumer: the running worker
  takes the job from its queue and the processor opens the job's tenant scope
  from its payload, exactly as on the first attempt (architecture 06 §
  Consuming a job). With no worker running the job waits.

A retry runs the processor again, which is safe for the reason a redelivery is:
processors converge (architecture 06 § Consuming a job). What it achieves is
what the processor makes of the rows as they are now. A mail is sent, under
the job's id as Resend's idempotency key, so one that already went is not sent
twice (architecture 06 § Mail). A stored billing event that was never applied
is applied (architecture 11). A generation or a chat reply that already
settled `failed` is not run again (architecture 10): its job completes having
done nothing, and the Member repeats the action from the product instead.

## Database connections

Every process opens its own connections, so the budget is per replica, and
PostgreSQL's `max_connections` (100 unless the server says otherwise: `show
max_connections`) bounds the sum.

| Opens                                            | API (`dist/main.js`) | Worker (`dist/worker.js`) |
| ------------------------------------------------ | -------------------- | ------------------------- |
| the application pool (`databaseConfig.poolSize`) | 10                   | 10                        |
| five queues × 2 (`queueConfig.poolSize`)         | 10                   | 10                        |
| five processors × (2 + 1 `LISTEN` connection)    | —                    | 15                        |
| **At most**                                      | **20**               | **35**                    |

The five queues are `mail`, `ai`, `chat`, `billing` and `maintenance`:
`QueueModule` registers each in every process, and BullMQ gives each queue
and each processor a pool of its own, plus one dedicated `LISTEN` connection
per processor. These are ceilings: an idle application connection is returned
after 30 seconds.

So `20 × API replicas + 35 × worker replicas`, plus the room an operator
needs, must fit: one of each is 55; two API replicas and one worker 75; two
of each 110, which no longer fits a server at 100. Also count what comes and
goes: a pre-deploy step holds one connection, and `failed-jobs.js` and
each `psql` a few at most. Past that, raise `max_connections` or put a
pooler in front of the application pool; BullMQ's `LISTEN` connections need a
session of their own and cannot go through a transaction pooler.

## Backups

Nothing in this repository turns backups on, and nothing here assumes the
host does: the runbook names where the schedule is in Railway, what each
schedule keeps, the restore drill and the restore itself
([`deploy/railway/README.md`](../../deploy/railway/README.md) § Backups and
restore). The queues are in the same database, so one restore brings back
the rows and the jobs that were about to act on them together (ADR-003). A
restore re-delivers jobs whose work was already done, which is harmless
because processors converge. Before real customers, take a backup and
**restore it** into a scratch database once: a backup that was never
restored is not yet a backup.

## Dependencies

- **Dependabot** (`.github/dependabot.yml`) opens weekly pull requests for npm
  (minor and patch bumps grouped into one), GitHub Actions and the Dockerfiles'
  base images. A major arrives alone, because each is a migration.
- **One version of each shared tool**: the pnpm catalog in
  `pnpm-workspace.yaml` (ADR-001).
- **Audit**: CI fails on a high-severity advisory in a production dependency.
- **Install scripts** run only for the packages `allowBuilds` names.

## Local development

PostgreSQL 18 runs from `compose.yaml` on port 5436 (`POSTGRES_PORT`
overrides it; `pnpm init:project` picks a free one), its data in a named
volume. `pnpm env:init` creates each app's env file from its `.env.example`
and generates `APP_ENCRYPTION_KEY` and the runtime role's password;
`pnpm db:up`, `pnpm db:migrate` and `pnpm db:runtime` prepare the database;
`pnpm db:seed` adds the demo Workspace (architecture 08 § Fixtures and seed);
`pnpm dev` runs the web app and `src/dev.ts` — the API and the worker in one
process. The root `README.md` is the walkthrough.

## Invariants

1. Migrations run before the code that needs them starts, as the owner, under
   one lock (`.railway/railway.ts`, the Compose file's `migrate` service,
   `database/migrate.ts`).
2. The API and the worker are the same image (`.railway/railway.ts` builds
   both from one Dockerfile).
3. A service takes traffic only once its health check answers.
4. Both images build in CI on every change, and the product starts from them
   (`docker` job, `deploy/compose/compose.yaml`).

## Open items

- Metrics, tracing, alerting and a status page (Observability above).
- A second, staging environment: the runbook describes one environment; a
  Railway environment per stage is the natural next step, each with its own
  variables and Dodo test-mode keys.
- `.railway/railway.ts` applied to a live Railway project. It is typechecked
  and compared with the code on every push and was never applied; the runbook
  names the fields taken from the SDK's types and the checks a first apply
  owes.
- The owner credential out of the running API and worker on Railway: a boot
  check that holds a process back until the schema is at least its build's
  would let one service, or a service of its own, run the migrations alone.
- An error tracker (Error tracking above).
