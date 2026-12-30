# Acme — agent guide

A SaaS starter: accounts, workspaces with members and roles, an example
resource (Projects), an append-only audit log, service tokens, AI generations,
AI chat and billing, in a Turborepo + pnpm monorepo. Read this before editing.

Start with `docs/PROJECT.md` if you have not: it carries the domain model and
**the two guarantees** the code base exists to protect — tenant isolation and
the append-only audit log.

## Map

- `apps/web` — Next.js 16 App Router (React 19, Tailwind v4, shadcn/ui on Base UI). Port 3000, or the one `NEXT_PUBLIC_SITE_URL` names in `apps/web/.env.local` when `bootstrap` found 3000 taken. Route groups: `(marketing)` the public site and docs, `(auth)` the pages that hand out a session or carry an emailed token — `/sign-in`, `/sign-up`, `/verify`, `/reset` and the invitation landing `/invite/:token` — and `(app)` the product, whose layout is the session gate (`GET /auth/me`, with `proxy.ts` in front); `/design-system` sits outside the groups. Has its own `AGENTS.md` with Next.js-specific rules.
- `apps/api` — NestJS 12 (ESM), Drizzle ORM, PostgreSQL, BullMQ on Postgres. Port 4000, or `PORT` in `apps/api/.env`. Routes under `/api/v1`, Swagger at `/api/docs`. Three entrypoints: `dist/main.js` (HTTP), `dist/worker.js` (queue processors) and `src/dev.ts` (both, dev only). Has its own `AGENTS.md` — read it before touching the API.
- `apps/smoke` — one Playwright spec of the path every new user takes, run by `pnpm test:smoke` against the built services. Nothing depends on it, so it is in neither image.
- `packages/ui` — the design system: tokens in `src/styles/globals.css`, the vendored fonts in `src/fonts/`, restyled shadcn/Base UI primitives in `src/components/`. Import as `@acme/ui/components/<name>`.
- `packages/shared` — Zod schemas, types and constants used by both apps. Compiled to `dist/`; import as `@acme/shared` or a subpath (`@acme/shared/constants/enums`, `/types/ids`, `/logging`, …).
- `packages/email` — the transactional mail templates (React Email), rendered to HTML and text by the API's worker.
- `packages/eslint-config`, `packages/typescript-config` — shared configs.
- `docs/PROJECT.md` — the orienting document. `docs/scope` — what the product does, one file per area, with the definition of done. `docs/architecture` — how it is built: the naming registry (`00-registry.md`), per-area designs, decision records (`decisions/`). To build a feature, start at its scope file, then the registry and the relevant architecture file; **add new names to the registry first**.
- `.railway/railway.ts` — the Railway project as code: the database, the API, the worker and the web service, their settings and the variables that wire them together. `railway config apply` makes Railway match it; `pnpm guards` typechecks it and compares it with the Dockerfiles and the env schemas.
- `deploy/railway` — the Railway deployment runbook.
- `deploy/compose` — the same product from one Compose file, for a machine of your own; CI starts it from the built images.
- `scripts/` — `bootstrap.mjs` (a fresh clone to a running project), `init-project.mjs` (one-time rename, port and brand), `init-env.mjs` (local env files), `gen-resource.mjs` (a new tenant resource), `add-module.mjs` (an optional feature, from `templates/modules/`), `codegen.mjs` (what the two share), `web-dev.mjs` (the web dev server, on its env file's port), `agents-sync.mjs` and `agent-hooks/` (agent configuration), and the CI guards.
- `docs/BRIEF.md` — what this product is, on one page. Blank in the template: fill it in before the first feature (the `kickoff` skill does).
- `docs/LAUNCH.md` — the checklist from a product that runs locally to one real customers use: what only the builder can decide or supply.
- `.agents/skills/` — task playbooks every agent can load: `kickoff`, `new-resource`, `replace-example`, `new-feature`, `add-env-var`, `verify`. This is the source; `.claude/skills/`, `.cursor/mcp.json` and the MCP block of `.codex/config.toml` are copies `pnpm agents:sync` writes from it and from `.mcp.json`. `.claude/settings.json` wires the hooks in `scripts/agent-hooks/`, and `.claude/agents/isolation-reviewer.md` reviews a change for the two guarantees.

## Commands (run from repo root; pnpm 10, which `bootstrap` enables when it is missing)

- `node scripts/bootstrap.mjs --name "<Product>"` (`pnpm bootstrap` once pnpm is installed) — a fresh clone to a running project in one command: install, rename, env files, free ports, PostgreSQL, migrations, the sample workspace. Safe to repeat; it prints the addresses. `--keep-name` sets up the template itself.
- `pnpm gen:resource --name "<singular>"` — a new tenant resource, end to end: table, migration with row-level security, API module, shared schemas, e2e suite, and its screens — a list with empty, loading and error states, an item page by id, create, rename and delete at the API's role floors — with its rows in every registry (id prefix, audit events, permissions, API and web routes, the sidebar, the command palette, the gallery). Start a feature here rather than by hand; `--no-web` leaves the screens out, `--dry-run` lists the files.
- `pnpm add:module <name>` — an optional feature the template leaves out (ADR-013): `uploads`, files a Workspace owns in an S3-compatible bucket. `--list` names the modules, `--dry-run` lists the files; `bootstrap --with <module,...>` adds them during setup. It writes the module's own page under `docs/modules/`.
- `pnpm dev` / `pnpm build` / `pnpm lint` / `pnpm typecheck` / `pnpm test` / `pnpm check`
- `pnpm verify:fast` — the loop while working: the guards, then lint, typecheck and tests of only the workspaces a change touches.
- `pnpm verify` — everything CI's `ci` job runs: format, guards, lint, typecheck, tests and build.
- `pnpm test:e2e` — the API's end-to-end and integration suites against a real PostgreSQL.
- `pnpm test:smoke` — one browser test of sign-up, email verification, a first Project, sign-out and sign-in: it builds the API and the web app, starts them and the worker on free ports with a database of its own, runs the spec in headless Chromium and stops them. Needs PostgreSQL (`pnpm db:up`).
- `pnpm db:up`, `pnpm db:generate`, `pnpm db:migrate`, `pnpm db:runtime`, `pnpm db:seed`, `pnpm db:studio`, `pnpm db:down`; `pnpm db:reset` throws the local database away and builds it again, sample workspace included.
- `pnpm env:init` — creates missing `.env` files from every `.env.example` and generates the secrets; appends a key the example gained to a file that exists. Idempotent; never changes a value. `pnpm env:status` lists every key and whether it is set, without a value — agents use it instead of reading an env file, which the hooks refuse.
- `pnpm agents:sync` — rewrites the agent config copies after a skill or `.mcp.json` changes; `pnpm guards` fails while one is stale.
- `pnpm init:project` — once, right after cloning: renames the product and packages, moves the Postgres port, sets the brand colour.
- One workspace: `pnpm --filter web <script>` / `pnpm --filter api <script>`
- Add UI components: `pnpm dlx shadcn@latest add <name>` from `packages/ui`, then restyle it to the house pattern and show it in `/design-system` before committing.

PostgreSQL runs from `compose.yaml` on **port 5436** (5432 and the ports just above it are often taken by other local stacks; `init:project` picked the first free one from the template's default up). Override with `POSTGRES_PORT`.

## Rules

- **Tenant isolation comes first.** Every tenant-scoped table carries `workspace_id` and a row-level security policy (`acme_private.enable_tenant_rls`), and every query against one runs inside the scope's transaction as the runtime role, `acme_runtime`, which cannot bypass RLS (ADR-005). Never scope by a body or query parameter, never read a tenant table on the root pool outside the exceptions architecture 02 names, and never weaken the RLS suite (`apps/api/test/row-level-security.int-spec.ts`). A change that makes isolation conditional is a defect, not a feature.
- **The audit log is append-only** (ADR-009): `AuditService.record` inside the change's own transaction, never an update or a delete; the runtime role has neither privilege and a trigger refuses both. Payloads carry ids and roles, never an email address or a secret.
- API code is ESM with NodeNext resolution: relative imports need the `.js` suffix (`./app.module.js`). Use `import type` for type-only imports on decorated constructor params.
- Do not import `apps/*` from `packages/*`. Put anything both apps need in `packages/shared` and rebuild it (`pnpm --filter @acme/shared build`); restart `api` after changing shared exports.
- Database: tables go in `apps/api/src/database/schema/*.ts`, re-exported from `schema/index.ts`. Migrations are generated first and applied second, never the other way round: `pnpm --filter api db:generate --name <change>` → review the SQL in `apps/api/drizzle/` → `pnpm db:migrate` → commit the schema and the migration together. A new tenant table gets its RLS policy in the same migration. Never `db:push` outside a throwaway prototype. Repositories read the scope's transaction with `tenantDb()` from `common/tenant` (architecture 02).
- Background work goes through BullMQ on the PostgreSQL backend (no Redis): queue names in `@acme/shared/constants/queues` (re-exported by `apps/api/src/queue/queue.constants.ts`), tuning in `queue.config.ts` (never in env), producers in feature services, which enqueue only inside an `afterTenantCommit` callback (a lint rule), processors in `*-worker.module.ts` modules registered only in `worker.module.ts`. Never process jobs in `AppModule`. **An AI provider call is always queued, never made on a request** (ADR-010); a chat reply streams from rows the worker writes, relayed by a `@TenantStream()` route that holds no transaction (ADR-014).
- Email is never sent inline: call `MailService.send({ to, template, props })`, which queues it once the tenant scope's transaction commits. The worker renders the template from `packages/email` and delivers it to Resend through `OutboundHttp` when `RESEND_API_KEY` is set, and falls back to log output when it is unset — in development each line carries the mail's link, which is how a local sign-up is verified, a password reset or an invitation accepted.
- Billing state changes only when the provider's webhook says so (ADR-011): a checkout that returns to the app shows "finishing" and waits; nothing on a request upgrades a plan.
- Logging is structured JSON on both services. In the API use `new Logger(Context)` from `@nestjs/common` and pass fields first — `logger.error({ request_id, workspace_id, err }, "what happened")` — never a pre-formatted string. Every request already produces an access line, so do not log one yourself. Never put a URL in a log field without `scrubUrl` from `@acme/shared/logging`, and never log a header, a body, a prompt or anything in the redaction list. Nothing writes to the console: `no-console` fails lint in both apps but the web logger's sink and the API's OpenAPI CLI.
- Env vars are only for secrets and per-environment infrastructure (URLs, ports, hosts, origins, provider keys and product ids). Everything else — timeouts, retries, concurrency, limits, model defaults — is a constant or lives in a `<module>.config.ts` next to its module. Test before adding one: _would this value differ between two deployments of the same code?_ A new env var goes into the Zod schema (`apps/api/src/config/env.ts` or `apps/web/lib/env.ts`), the `.env.example`, the registry, and `turbo.json` `globalEnv`, and `.railway/railway.ts` either sets it or lists it under `ignore`; read it through `ConfigService` in the API and `env` from `lib/env.ts` in the web, never `process.env` (ADR-007).
- Validation: one Zod schema per shape in `@acme/shared/schemas`, applied with `ZodBodyPipe` or `ZodQueryPipe` (`common/pipes`), `z.strictObject` on every input, and failures returned as `422 validation_failed` (ADR-002). There is no class-validator DTO and no global validation pipe; a path id goes through `ParseIdPipe`. Ids on the wire are prefixed (`proj_…`, ADR-004) and a response is `{ data }` or, for a list, `{ data, next_cursor, has_more }`. Errors are RFC 9457 problem details via `Problems.*`.
- Every outbound HTTP call from the API goes through `OutboundHttp` (`common/http/outbound-http.ts`): SSRF-safe DNS pinning, timeouts, size caps, a circuit per host. Vendor SDKs that make their own requests are lint-banned (architecture 07).
- Web calls the API through `lib/api.ts` (`api<T>(path)`), never with hard-coded URLs.
- Routes are flat and built in `lib/routes.ts`; the Workspace is context from the session, never a path segment, and an item is addressed by its id alone (ADR-006). Its `ROUTE_TABLE` is the registry's route table row for row, and `RESERVED_SLUGS` in `@acme/shared/constants/slugs` is derived from it by a test; the API refuses a Workspace slug in it with `409`.
- Styling: Tailwind utility classes and tokens from `packages/ui/src/styles/globals.css` (`bg-primary`, `text-muted-foreground`, `type-h2`, `type-label`, `bg-dots`, …). **No raw hex and no arbitrary colour values outside `globals.css`** — that file is the only place a colour is defined. Arbitrary layout values (a grid template, a max width) are allowed; an arbitrary colour is not. No CSS modules.
- Type is Aspekta (vendored variable font, `next/font/local`) and Geist Mono (`next/font/google`); headings sit at weight 500 and the `type-*` scale carries the emphasis. `--radius` is `0.125rem`, so every corner is a hard 2px — `rounded-lg` reads as square and only `rounded-full` is a pill. Component structure: `cva` variants, `data-slot` on every part, `--card-spacing` for card density, and the `cta` / `cta-highlight` / `cta-outline` trio for call-to-action pairs (ADR-008).
- The palette is neutral with one brand colour (`--brand`, set per project by `pnpm init:project`). `primary` is neutral ink: buttons, links and active states. `highlight` is the brand and has exactly one job: the single loudest action on a screen — `cta-highlight` for the marketing hero, `highlight` for the in-app primary action (the top bar's `New project`). If two brand-coloured actions are on screen at once, one of them is wrong. A colour that seems missing is a new semantic token in `globals.css`, not a new hex.
- Tests: Vitest everywhere but the one browser test, which is Playwright's (`apps/smoke`, run by `pnpm test:smoke`). API specs `*.spec.ts` next to the code, e2e and integration suites in `apps/api/test`, each Vitest worker on a migrated database of its own that the suite's setup makes from `DATABASE_URL`'s server and drops; web tests `*.test.ts(x)` next to the code (jsdom + Testing Library); `packages/shared` tests `*.test.ts` next to the code. Mock at the provider boundary. CI (`.github/workflows/ci.yml`) runs on every push to `main` and every pull request: format, the guards, lint, typecheck, unit tests, the OpenAPI contract and the build in one job, `pnpm test:e2e` against PostgreSQL 18 in another, `pnpm test:smoke` in a third, and both Docker images, built and then started from `deploy/compose/compose.yaml`, in a fourth.
- One implementation each: a figure on screen goes through `@acme/ui/lib/format`, a moment through `Timestamp` (`apps/web/components/timestamp.tsx`: the User's zone, relative under a day, exact on hover and focus), an id is shortened by `displayId()` and read by `parseId()` or `idToUuid()` from `@acme/shared/types/ids`, and `apps/web` takes an enumeration's tuple and type from `@acme/shared/constants` (filtered, or `Extract<>`/`Exclude<>`, for a subset) rather than spelling its values out. `scripts/check-shared-helpers.mjs` fails CI on an `Intl.NumberFormat`, a `toFixed(`, a `toLocaleString(` or a hand-sliced id anywhere else, and on a restated tuple or union type.
- Commits: Conventional Commits (`feat:`, `fix:`, `chore:` …). Pre-commit runs ESLint `--fix` + Prettier on staged files.
- Formatting is Prettier's job (no semicolons, double quotes); run `pnpm format` rather than hand-formatting.
- Every workspace's `lint` runs with `--max-warnings 0`: the shared ESLint config's `only-warn` reports every rule as a warning, and `scripts/lint-gate.test.mjs` fails CI on a workspace with code whose `lint` script would pass a lint error.

## UI work

The design system in `packages/ui/src/styles/globals.css` is the contract.
Before a new or changed UI flow, screen or design-related component:

- **Look at real products.** Find strong comparable products and inspect
  their actual screens and flow steps — with the Mobbin MCP where it is
  available (`search_screens`, `search_flows`, `search_sections`) — for how
  they handle the task, navigation, decisions, feedback, and the loading,
  empty, error and completion states. A search result's title is not an
  inspection. Adapt the pattern to this product's users; never copy another
  product's copy, illustrations or brand.
- **Add your product's own references** here once it has them (a design
  file, a brand guide), and say which wins when they disagree with the
  design system: the design system wins.
- Record what you inspected and what it informed in the task or PR summary.
  If a reference is inaccessible, say so and keep the review outstanding;
  never claim an inspection that did not happen.
- Show every new primitive, pattern and state in `/design-system` in the same
  change (`apps/web/app/design-system/`); its tests fail on one that is
  missing.

## Customer-facing copy

- Write every heading, label, description, button, tooltip, empty state and
  error from the user's perspective: what they can do, what happened and what
  to do next. Use plain, customer-facing language; avoid implementation
  details, internal jargon and technical explanations unless the user needs
  them to act.
- Keep authored **headings and labels to one rendered line** and
  **descriptions to at most two rendered lines**. Tooltips are one short
  sentence, at most two lines. Give each piece of copy one job; move longer
  guidance into contextual help or the docs. For example, use "Save changes"
  instead of "Persist configuration".
- Check the actual layout at 390, 768 and 1440px at normal text size. Rewrite
  copy to fit; do not meet the budget with truncation, clipping, forced
  no-wrap or smaller type. Accessibility zoom and text reflow must remain
  usable, and user-authored content is not subject to these editorial limits.

These rules are part of [the definition of done](docs/scope/10-cross-cutting.md#definition-of-done-per-feature).
