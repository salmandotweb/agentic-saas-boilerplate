# 08 · Testing and quality

**Scope refs:** 10 · **Decisions:** ADR-001, ADR-002, ADR-005

How the code base proves itself: the kinds of test, where each lives, the
meta-tests that walk the code so a rule cannot be forgotten, the lint rules
that are architecture, and what CI runs. The definition of done that ties
them to a feature is scope 10.

## Kinds of test

Vitest everywhere, one runner and one assertion style — the one browser test
aside, which is Playwright's.

| Kind            | Where                                                    | Runs against                                    | Command                           |
| --------------- | -------------------------------------------------------- | ----------------------------------------------- | --------------------------------- |
| API unit        | `apps/api/src/**/*.spec.ts`, beside the code             | nothing real: providers stubbed at the boundary | `pnpm --filter api test`          |
| API integration | `apps/api/test/*.int-spec.ts`                            | one module and a real PostgreSQL, no HTTP       | `pnpm test:e2e`                   |
| API end-to-end  | `apps/api/test/*.e2e-spec.ts`                            | the booted app over HTTP and a real PostgreSQL  | `pnpm test:e2e`                   |
| Web             | `apps/web/**/*.test.ts(x)`, beside the code              | jsdom and Testing Library; `TZ=UTC`             | `pnpm --filter web test`          |
| Shared          | `packages/shared/src/**/*.test.ts`                       | pure functions and schemas                      | `pnpm --filter @acme/shared test` |
| Guards          | `scripts/*.test.mjs`, `scripts/check-shared-helpers.mjs` | the repository's files                          | `pnpm guards`                     |
| Smoke           | `apps/smoke/src/new-user.spec.ts`                        | the built services, in headless Chromium        | `pnpm test:smoke`                 |

`pnpm test` runs every unit suite through Turborepo; `pnpm verify` runs what
CI's `ci` job runs — format, the guards, lint, typecheck, the unit tests, the
build and the OpenAPI contract.

## Unit tests

- **Beside the code**: `thing.ts` and `thing.spec.ts` (API) or
  `thing.test.ts` (web, shared) side by side; no `__tests__/` folders.
- **Mock at the provider boundary**, never your own service to test your own
  controller: `DATABASE` for Drizzle, `getQueueToken(QUEUES.X)` for a queue,
  `MAIL_TRANSPORT` for mail, `OutboundHttp` for a call out of the process —
  or `OutboundHttp.forTests` against a server the spec starts on 127.0.0.1,
  with `node:dns/promises` mocked for a hostname — and `AuthService` and
  `WorkspacesService` for `AccessGuard`.
- **Pure rules go in pure functions** under a module's `core/` — the password
  rules, the lockout arithmetic, role comparison, invitation state, slug
  derivation, audit-entry checks, the price book — each a table of cases,
  with no container to construct.
- **On the web, test the view**: the prop-driven component, in every state it
  can draw, not the container's fetching. Time zones are pinned to UTC so a
  date near midnight reads the same on every machine.

## Integration and end-to-end suites

`pnpm test:e2e` builds the API and runs `vitest.config.e2e.ts`, which picks up
`*.e2e-spec.ts`, `*.int-spec.ts` and `*.property-spec.ts`. They need a
PostgreSQL server (`pnpm db:up` locally; a PostgreSQL 18 service in CI) and
nothing else:

- **A database per Vitest worker.** The global setup (`test/setup/`) takes
  an advisory lock, migrates a template database from `apps/api/drizzle` —
  Drizzle's migrations and BullMQ's schema, exactly as a deploy does — copies
  it once per worker (four), and drops them all when the run ends; a run that
  was killed has its leftovers dropped by the next. No two suites running at
  once share a table, a lock or the `bullmq` schema, and no `pnpm db:migrate`
  comes first.
- **The production privilege boundary.** Each run creates its own login,
  `<db>_test_runtime`, a member of the runtime role and nothing more, and every
  booted app and worker in the suites connects as it — so the suites run
  under row-level security exactly as production does, and a query that
  forgot its scope fails here rather than in a customer's account.
- **A spec reads only rows it made.** Files one worker runs in turn share its
  database, so a spec creates its own Workspace and accounts and never asserts
  a table-wide count or an empty list.
- **Integration suites** (`*.int-spec.ts`) exercise guarantees that live in
  SQL — the RLS policies, the audit trigger, the sign-in lock, account
  deletion's transaction, enqueue after commit — through one module, no HTTP.

### Fixtures and seed

- **Builders** in `apps/api/test/builders.ts` make the rows a spec needs
  through the real services, so a fixture is what the product would make:
  `aWorkspace()`, `aProjectIn()`, `anAuditEventIn()`, `aServiceTokenIn()`,
  `onPlan()`, `verifyEmail()`, plus `spyOnMailQueue()` and `mailQueuedTo()`,
  which observe a mail where it counts — the job reaching the `mail` queue,
  which only a commit lets it do — and `waitingBehind()` for a race.
- **Web fixtures** are `features/<area>/fixtures.ts`: input for tests and the
  gallery only. Lint refuses them in every product file
  (architecture 05 § Feature folders).
- **The demo seed**, `pnpm db:seed` (`apps/api/src/database/seed.ts`):
  a fictional Workspace to click through locally — "Acme Demo", on Pro so the
  audit log and service tokens have something to show, with an owner, a member
  and a viewer at `.invalid` addresses no mail can reach, sharing one local
  password (`demo-seed.config.ts`), and three Projects, one archived, made
  through `ProjectsService` with their audit events. Fixed ids make a second
  run change nothing, and it refuses to run in production.

## Smoke

`pnpm test:smoke` is one Playwright spec, in headless Chromium, of the path
every new user takes: the marketing page, sign-up with a fresh address, the
emailed verification link, the app, a first Project in the list, sign-out and
sign-in. It is a tripwire, not a second end-to-end suite: the unit, e2e and
meta-tests above prove the rules, and this proves the three services still
fit together in a browser — the built bundle, the cookie across two origins,
CORS, the content security policy and the queue between the API and the
worker. It stays one spec, well under two minutes, with no retry: a flake is
fixed, not retried.

- **The services as production runs them.** `scripts/smoke.mjs` builds the API
  and the web app, then starts `dist/main.js`, `dist/worker.js` and the web
  app's standalone server as three processes, each on a free port (looked for
  from 3100, 4100 and 4200, clear of `pnpm dev`) and on only the environment
  the script writes: every variable `turbo.json` lists is taken out of the
  shell's first. It waits for each to answer, runs the spec, and always stops
  what it started — on a failure and on Ctrl+C too.
- **A database of its own.** Like the e2e suites, the run takes an advisory
  lock, creates `<db>_smoke` beside the configured database, migrates it with
  the deploy's own step (`dist/database/migrate.js`), connects the services
  as `<db>_smoke_runtime` — a member of the runtime role and nothing more —
  and drops both when it ends. The lock is held for the whole run, so two
  runs on one machine go one after the other.
- **The verification link comes from the worker's log.** With `RESEND_API_KEY`
  unset the worker logs a mail instead of sending it, and in development that
  line carries the mail's link (architecture 07 § Logging and redaction): the
  line a developer follows locally. The API and the worker therefore run with
  `NODE_ENV=development`; the spec signs up under a domain of its own, which
  the masked address on the line still shows, and reads its link from
  `apps/smoke/run/worker.log`. No route, flag or variable exists for the test.
- **It asserts on what a person sees**: roles, labels and visible text, never
  a class name or a test id, so a restyle leaves it alone.
- **Playwright lives in `apps/smoke`**, a workspace nothing depends on, so
  `turbo prune` leaves it out of both images. It has no `test` or `build`
  script: `pnpm test` and `pnpm build` never start a browser. It depends on
  `playwright`, which carries the test runner, rather than `@playwright/test`,
  which pnpm would resolve as Next's optional peer and so write into the
  lockfile entries both images install from. `scripts/smoke.test.mjs` holds
  the workspace and the run's environment to this.

A failure leaves the Playwright trace in `apps/smoke/test-results/` and the
services' output in `apps/smoke/run/`; CI uploads both.

## Tenant isolation

Tenant isolation is proved from four sides, because each suite catches a
mistake the others would not:

| Suite                                  | Proves                                                                                                                                                                                                                             |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `test/row-level-security.int-spec.ts`  | the runtime role cannot bypass RLS; every table with `workspace_id` has `workspace_isolation`; the runtime role sees only its scope's rows and may call exactly the `acme_private` lookups; `memberships_for` matches `workspaces` |
| `test/tenant-transactions.e2e-spec.ts` | a scoped request is one transaction on one connection at its route class's timeout; a throw undoes every write and the mail it asked for                                                                                           |
| `test/flat-routes.e2e-spec.ts`         | an item in another Workspace is `404` and a malformed id `422` before any role is considered; every path served is a registry row                                                                                                  |
| `test/role-floors.e2e-spec.ts`         | every scoped route, read from Nest's route metadata, with all four roles: `403` below the floor, success at and above it                                                                                                           |
| `common/tenant/repositories.spec.ts`   | every repository reads `tenantDb()` or is a named root-pool exception                                                                                                                                                              |

A new route is walked by `role-floors` with no change there: a new body goes
in its `BODIES`, a new path parameter in `PARAMS`, and a role the floor admits
but the service refuses by design in `OUTCOMES` with the rule it follows —
never a weaker assertion.

## Meta-tests

Tests that walk the code or the registry rather than one feature, so a rule is
enforced the day a new route, page, component or repository appears:

| Test                                                        | Walks                                            | Fails on                                                                                     |
| ----------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `apps/api/test/flat-routes.e2e-spec.ts`                     | every route the API serves; the registry         | a path the registry's API routes table does not name; a non-envelope or unprefixed response  |
| `apps/api/test/role-floors.e2e-spec.ts`                     | every scoped route's metadata                    | a floor that lets a lower role through or stops a higher one                                 |
| `apps/api/src/common/idempotency/idempotent-routes.spec.ts` | every controller                                 | a `POST` answering `201` without `@Idempotent()` or a named reason                           |
| `apps/api/src/common/tenant/repositories.spec.ts`           | every `*.repository.ts`                          | a repository reaching past the scope; a method taking a transaction unnamed                  |
| `apps/api/src/worker.module.spec.ts`                        | every `*-worker.module.ts`                       | a processor off `runJob`, without `UnknownJobError`, or a queue without a processor          |
| `apps/api/src/common/api.constants.spec.ts`                 | the CORS lists and the registry                  | a header the registry's HTTP names table does not hold                                       |
| `apps/api/src/modules/workspaces/core/roles.spec.ts`        | `ROLE_PERMISSIONS` and the registry              | a permission table that differs from the registry's Permission row                           |
| `apps/api/eslint.config.spec.ts`                            | fixtures linted as if at a path                  | a lint rule or glob that stopped matching                                                    |
| `apps/web/lib/routes.test.ts`                               | `ROUTE_TABLE` and the registry                   | a page missing from either; `RESERVED_SLUGS` out of step                                     |
| `apps/web/app/route-table.test.tsx`                         | the pages under `app/`                           | a route-table row without exactly one page                                                   |
| `apps/web/app/route-boundaries.test.tsx`                    | every route under `app/`                         | a fetching route without a skeleton or a boundary with a working retry                       |
| `apps/web/app/empty-states.test.tsx`                        | every list the shell reaches                     | an empty list without one sentence and one action                                            |
| `apps/web/app/screens.test.ts`                              | each screen and everything it reaches            | two brand-coloured actions on one screen; a moment not drawn by `Timestamp`                  |
| `apps/web/app/(app)/unknown-id.test.tsx`                    | the item pages                                   | an unknown id that is not a 404 inside the shell                                             |
| `apps/web/app/design-system/*.test.*`                       | `packages/ui`, `globals.css`, the app's patterns | a component, token or state the gallery does not show; a colour pair below AA; a faded focus |
| `apps/web/eslint.config.test.ts`                            | fixtures linted as if at a path                  | a fixture or plan constant back in a product file                                            |
| `scripts/lint-gate.test.mjs`                                | every workspace's `lint` script                  | a `lint` that would pass a lint error                                                        |
| `scripts/check-shared-helpers.mjs` (and its test)           | `apps/web`, `apps/api`, `packages/*`             | a second number formatter, a hand-sliced id, a restated enumeration                          |
| `scripts/init-project.test.mjs`                             | the rename, port and brand transforms            | a rename that leaves the placeholder or touches an unrelated word; an unreadable brand       |
| `scripts/smoke.test.mjs`                                    | the smoke run's environment; `apps/smoke`        | a shell variable reaching a service; a `test` or `build` script or `@playwright/test` there  |
| `scripts/railway-config.test.mjs`                           | `.railway/railway.ts`                            | a type error; a command or port the Dockerfiles lack; an env key neither set nor ignored     |

## Lint rules

Every workspace lints with `--max-warnings 0`. The shared config
(`@acme/eslint-config`) loads `eslint-plugin-only-warn`, which reports every
rule as a warning so an editor never shows a wall of red; `--max-warnings 0`
is what makes a warning fail, and `scripts/lint-gate.test.mjs` fails CI on a
workspace whose `lint` script would let one through.

Some rules are architecture, not taste — each protects something a code
review reliably misses:

| Rule                    | App  | Refuses                                                                                                                                                           |
| ----------------------- | ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Outbound HTTP           | api  | any HTTP client, global `fetch`, `node:http`, `node:https`, `node:http2` or request-making SDK outside `src/common/http` (architecture 07 § Outbound requests)    |
| Randomness              | api  | `Math.random`                                                                                                                                                     |
| Configuration           | api  | `process.env` outside `src/config/`, the pre-boot scripts and the test harness                                                                                    |
| Enqueue after commit    | api  | `queue.add` outside `afterTenantCommit(...)`, the two root-pool producers aside; a queue injected under a name the rule cannot see (architecture 06 § Invariants) |
| The scope's transaction | api  | the root `Database` or pool outside the root-pool exceptions (architecture 02 § Invariants)                                                                       |
| No console              | both | `console` anywhere but the API's OpenAPI CLI and the web logger's sink                                                                                            |
| Plan-free               | web  | a plan constant outside the price list and the plan notice (architecture 05 § Invariants)                                                                         |
| Fixtures                | web  | a `fixtures` import in a product file                                                                                                                             |
| Undeclared env vars     | all  | an env var `turbo.json` does not list (`turbo/no-undeclared-env-vars`)                                                                                            |

`apps/api/eslint.config.spec.ts` and `apps/web/eslint.config.test.ts` lint
fixtures each rule must reject and accept, as if they lived at a real path.

## CI

`.github/workflows/ci.yml` runs on every push to `main`, every pull request
and on demand, with a read-only token, in four jobs:

| Job      | Runs                                                                                                                                                                                                                                                                                                                                                                             |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ci`     | a frozen install; `pnpm audit --prod --audit-level=high`; `pnpm format:check`; the guards (`pnpm guards`: the lint gate, the one-implementation check, `init:project`'s transforms, the resource generator's edits against the files they change, the agent hooks' rules and the agent config copies); `pnpm lint`; `pnpm typecheck`; `openapi:check`; `pnpm test`; `pnpm build` |
| `e2e`    | `pnpm test:e2e` against a PostgreSQL 18 service on port 5436                                                                                                                                                                                                                                                                                                                     |
| `smoke`  | `pnpm test:smoke` against a PostgreSQL 18 service on port 5436, after installing headless Chromium; a failure uploads the Playwright trace and the services' output                                                                                                                                                                                                              |
| `docker` | both images built from the repository root with the Actions layer cache, not pushed                                                                                                                                                                                                                                                                                              |

Turborepo's cache is restored on every run and saved only from a push to
`main`, so a pull request can read the trusted cache and never write it.
Railway's **Wait for CI** keeps a failing commit from deploying
(architecture 09).

## Commits and formatting

Conventional Commits (`feat:`, `fix:`, `chore:` …), checked by commitlint.
The pre-commit hook runs ESLint `--fix` and Prettier on the staged files.
Prettier decides formatting — no semicolons, double quotes — and `pnpm format`
applies it; CI fails on an unformatted file.

## Invariants

1. The e2e and integration suites run as a login with the runtime role's
   privileges and no more (`test/setup/global-setup.ts`).
2. No suite shares a database with another running at the same time, and no
   spec depends on rows it did not make.
3. Every workspace's `lint` fails on any finding (`scripts/lint-gate.test.mjs`).
4. The smoke test adds nothing to the product: no route, flag or variable
   exists for it, and it reads its mail from the worker's development log.
5. The tests that hold the two guarantees — the RLS, tenant-transaction,
   flat-route, role-floor and audit append-only suites — are never skipped or
   weakened; a change they fail is the wrong change.

## Open items

- No coverage threshold, visual regression tests or load test.
- One path runs in a browser, the smoke test's; every other web flow is
  proved by component tests against the shared schemas, not in a browser.
