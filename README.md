# Acme

A monorepo to start a SaaS product from. Accounts, workspaces, billing, AI and
email are already built, with the tests, CI and deployment configuration in
place, so the first thing you write is your own feature.

```bash
node scripts/bootstrap.mjs --name "Northwind"   # a fresh clone to a running project
pnpm dev
```

**Contents:** [What is in it](#what-is-in-it) ·
[Stack](#stack) ·
[Quick start](#quick-start) ·
[Build with a coding agent](#build-with-a-coding-agent) ·
[Add to it](#add-to-it) ·
[Commands](#commands) ·
[Layout](#layout) ·
[Environment](#environment) ·
[Deploy](#deploy) ·
[Checks and CI](#checks-and-ci) ·
[Later fixes from the template](#later-fixes-from-the-template) ·
[Contributing](#contributing) ·
[Licence](#licence)

## What is in it

- **Accounts** — sign-up with email verification, sessions, password reset,
  and optional sign-in with GitHub or Google.
- **Workspaces** — members, invitations and four roles (owner, admin, member,
  viewer), with every tenant row behind PostgreSQL row-level security.
- **Projects** — an example resource, end to end. It is the pattern
  `pnpm gen:resource` repeats for your own.
- **Audit log** — append-only, written in the same transaction as the change
  it records.
- **Service tokens** — API access for machines.
- **AI** — generations and streaming chat with tools, on Anthropic or OpenAI,
  always run in the queue worker.
- **Billing** — Dodo Payments: hosted checkout, customer portal, signed
  webhooks, and free, pro and enterprise plans.
- **Email** — React Email templates, delivered through Resend.
- **Public site** — home, pricing, docs with an API reference, and outlines
  for the terms and privacy pages.
- **Design system** — tokens and restyled primitives in `packages/ui`.
- **Tests, CI and deployment** — unit, end-to-end and browser tests, GitHub
  Actions, two Docker images, Railway as code and a Compose file.

[`docs/PROJECT.md`](docs/PROJECT.md) is the orienting document: the domain,
the two guarantees (tenant isolation and the append-only audit log) and how
to extend it. [`AGENTS.md`](AGENTS.md) has the conventions.

## Stack

| Layer    | Choice                                                                                   |
| -------- | ---------------------------------------------------------------------------------------- |
| Web      | Next.js 16 (App Router, React 19), Tailwind CSS v4, shadcn/ui on Base UI, TanStack Query |
| API      | NestJS 12 (ESM), Drizzle ORM, Zod, Swagger, pino logging                                 |
| Jobs     | BullMQ on PostgreSQL, in a second API entrypoint (`dist/worker.js`) — no Redis           |
| Database | PostgreSQL 18, row-level security per workspace                                          |
| Email    | React Email templates, delivered through Resend                                          |
| AI       | Anthropic and OpenAI adapters over the API's SSRF-safe HTTP client                       |
| Billing  | Dodo Payments                                                                            |
| Tooling  | TypeScript 6, Turborepo, pnpm workspaces, ESLint 9, Prettier, Vitest, Playwright         |
| Workflow | Husky, lint-staged, commitlint, GitHub Actions, Dependabot                               |
| Hosting  | Docker images, Railway project as code, one Compose file                                 |

## Quick start

You need **Node 24** (`.nvmrc`) and a running **Docker**. `bootstrap` enables
pnpm 10 through Corepack; on Node 25 and newer, which ship without Corepack,
run `npm install -g pnpm@10` once.

### 1. Get a copy

Your project is a copy with a history of its own. On GitHub, choose **Use this
template** and clone the repository it creates. Or clone this one and start
its history again:

```bash
git clone --depth 1 <this repository's URL> northwind
cd northwind
rm -rf .git          # PowerShell: Remove-Item -Recurse -Force .git
git init -b main
```

### 2. Set it up

```bash
node scripts/bootstrap.mjs --name "Northwind"   # add --brand "#e11d48" for your colour
```

`bootstrap` installs the dependencies, renames the template to your product,
writes the local env files, gives the web app and the API a free port each,
starts PostgreSQL, applies the migrations, adds a sample workspace and prints
the addresses. Every step is safe to repeat, so a run that stops is fixed and
run again with the same command.

Commit once it has finished, so the first commit is already your product.

### 3. Run it

```bash
pnpm dev
```

| What       | Where                                                  |
| ---------- | ------------------------------------------------------ |
| Web        | http://localhost:3000                                  |
| API        | http://localhost:4000/api/v1 (Swagger at `/api/docs`)  |
| PostgreSQL | `localhost:5436` (user, password and database: `acme`) |
| Mail       | printed in the API's log, the `api` pane of `pnpm dev` |

Those are the default ports. `bootstrap` takes the next free one when a port
is in use and prints it; the web's is `NEXT_PUBLIC_SITE_URL` in
`apps/web/.env.local` and the API's is `PORT` in `apps/api/.env`.

Sign in with a sample account below, or sign up and follow the verification
link in the API's log.

### Sample workspace

`pnpm db:seed`, which `bootstrap` runs, creates **Acme Demo**: a workspace on
the Pro plan with three projects (one archived) and the audit events they
leave.

| Account                    | Role   |
| -------------------------- | ------ |
| `demo-owner@acme.invalid`  | owner  |
| `demo-member@acme.invalid` | member |
| `demo-viewer@acme.invalid` | viewer |

All three use the password `Local-demo-2026!`. These are local demo
credentials, never deployment accounts: the seed refuses production, and
changes nothing when run again.

### Before you add provider keys

Everything runs without them. Each feature turns on when its keys are set in
`apps/api/.env`:

| Feature                 | Without its keys                        | Keys                                                                      |
| ----------------------- | --------------------------------------- | ------------------------------------------------------------------------- |
| Mail                    | Written to the API's log, link and all  | `RESEND_API_KEY`                                                          |
| AI generations and chat | The page says the feature is not set up | `ANTHROPIC_API_KEY` or `OPENAI_API_KEY`, and `MODEL_PROVIDERS_CONFIGURED` |
| Billing                 | The page says the feature is not set up | the five `DODO_PAYMENTS_*` variables                                      |

The link in the log is how a local sign-up is verified, a password reset or an
invitation accepted.

### Options

| Option              | What it does                                                 |
| ------------------- | ------------------------------------------------------------ |
| `--name <name>`     | The product's name; the only option a coding agent must pass |
| `--brand <#rrggbb>` | The brand colour; defaults to the template's                 |
| `--with <modules>`  | Optional features to add, comma-separated (`uploads`)        |
| `--keep-name`       | Leave the placeholder, for work on the template itself       |
| `--skip-db`         | Leave the database alone and bring your own PostgreSQL 18    |
| `--dry-run`         | Print the steps and run none                                 |

`--help` lists the rest. In a terminal `bootstrap` asks for anything not
given, and once pnpm is installed it is also `pnpm bootstrap`.

<details>
<summary>The same steps by hand</summary>

Rename it:

```bash
corepack enable    # Node 24; on Node 25 and newer: npm install -g pnpm@10
pnpm install
pnpm init:project  # asks for the name, the slug and the brand colour
```

`init:project` renames the placeholder everywhere (`@acme/*`, "Acme", the
database roles, cookies and token prefixes), moves PostgreSQL to the first
free port from the template's default up, sets the brand colour for both
themes with readable text on it, writes the local env files, reinstalls and
formats. It checks the name and the slug before it writes anything, and it
runs once. Pass `--dry-run` to see what it would change, or the values as
flags: `pnpm init:project --name "Northwind" --slug northwind --brand "#e11d48"`.

Run it:

```bash
pnpm env:init      # creates apps/api/.env and apps/web/.env.local (init:project already did)
pnpm db:up         # PostgreSQL on localhost:5436
pnpm db:migrate    # applies the migrations in apps/api/drizzle
pnpm db:runtime    # gives the runtime role its local password
pnpm db:seed       # optional: the sample workspace
pnpm dev           # web + api (HTTP + queue worker) + package watchers
```

</details>

## Build with a coding agent

The repository is set up for Claude Code, Cursor and Codex. Open it in one and
say what you want to build. A first prompt that works:

> Set this project up as Northwind, then read docs/BRIEF.md and use the
> kickoff skill: I want to build …

The agent has what it needs:

| What                                 | Where                                                       |
| ------------------------------------ | ----------------------------------------------------------- |
| The rules of the code base           | `AGENTS.md`, and one in `apps/api` and `apps/web`           |
| What your product is                 | `docs/BRIEF.md` — blank until the first session fills it in |
| Playbooks: kickoff, a new resource…  | `.agents/skills/`                                           |
| A new tenant resource in one command | `pnpm gen:resource --name "<singular>"`                     |
| An optional feature in one command   | `pnpm add:module <name>`                                    |
| A fast check, and the full one       | `pnpm verify:fast`, `pnpm verify`                           |
| A reviewer for the two guarantees    | `.claude/agents/isolation-reviewer.md`                      |
| Browser and Next.js tools (MCP)      | `.mcp.json`                                                 |

Three hooks (`scripts/agent-hooks/`, wired in `.claude/settings.json`) keep an
agent on the rails:

- one says how to set a fresh clone up;
- one refuses an edit to an env file, a generated file or a committed
  migration, and refuses `db:push`;
- one says what an edit leaves to do.

The settings file denies reading env files and grants nothing: what an agent
may run without asking stays your choice, in your own
`.claude/settings.local.json`. The hooks need a Claude Code recent enough to
run a hook without a shell (`command` with `args`).

Skills and MCP servers have one source each (`.agents/skills/`, `.mcp.json`).
`pnpm agents:sync` writes the copies the other agents read, and `pnpm guards`
fails while a copy is stale.

## Add to it

**A resource of your own.** `pnpm gen:resource --name "<singular>"` adds a
tenant resource end to end: the table and its migration with row-level
security, the API module, the shared schemas, an end-to-end suite and its
screens (list, item page, create, rename and delete). `--no-web` leaves the
screens out and `--dry-run` lists the files.

**An optional feature.** Features not every product needs are added, never
removed. `pnpm add:module <name>` adds one, and `bootstrap --with <name>` adds
it during setup; `--list` names them and `--dry-run` lists the files. A module
brings its table and migration, API module, shared schemas, env keys, registry
rows, tests and a page under `docs/modules/`, and stays off until its keys are
set
([ADR-013](docs/architecture/decisions/ADR-013-add-on-modules.md)).

| Module    | What it adds                                                     |
| --------- | ---------------------------------------------------------------- |
| `uploads` | Files a Workspace owns, sent straight to an S3-compatible bucket |

## Commands

Run from the repository root. Filter to one workspace with
`pnpm --filter web <script>` or `pnpm --filter api <script>`.

### Run and build

| Command      | What it does                                              |
| ------------ | --------------------------------------------------------- |
| `pnpm dev`   | Web, API (HTTP and queue worker) and the package watchers |
| `pnpm build` | Build all workspaces in dependency order                  |

### Check

| Command                                | What it does                                                    |
| -------------------------------------- | --------------------------------------------------------------- |
| `pnpm verify:fast`                     | Guards, then lint, typecheck and tests of what a change touches |
| `pnpm verify`                          | What CI's main job runs: format, guards, checks, build, OpenAPI |
| `pnpm lint` / `pnpm typecheck`         | ESLint / `tsc --noEmit` across the repo                         |
| `pnpm test`                            | Vitest unit tests (api: Node, web: jsdom + Testing Library)     |
| `pnpm test:e2e`                        | API end-to-end and integration tests (needs PostgreSQL)         |
| `pnpm test:smoke`                      | One browser test of the new-user path (needs PostgreSQL)        |
| `pnpm check`                           | lint + typecheck + test                                         |
| `pnpm guards`                          | The repository's own rule tests (`scripts/*.test.mjs`)          |
| `pnpm format` / `pnpm format:check`    | Prettier over the whole repo, writing or only checking          |
| `pnpm --filter api test -- <file>`     | One test file (or `--filter web`)                               |
| `pnpm --filter api test:watch`         | Keep tests running while you edit                               |
| `pnpm --filter api test:e2e -- <file>` | One end-to-end suite                                            |

### Database and jobs

| Command                          | What it does                                                           |
| -------------------------------- | ---------------------------------------------------------------------- |
| `pnpm db:up` / `pnpm db:down`    | Start / stop the PostgreSQL container                                  |
| `pnpm db:generate`               | Generate a SQL migration from the Drizzle schema                       |
| `pnpm db:migrate`                | Build the API and apply pending migrations                             |
| `pnpm db:runtime`                | Set the runtime role's password from `DATABASE_URL`                    |
| `pnpm db:seed`                   | Add the sample workspace (development only)                            |
| `pnpm db:studio`                 | Open Drizzle Studio                                                    |
| `pnpm db:reset`                  | Throw the local database away and build it again, sample data included |
| `pnpm --filter api queue:failed` | See why a background job failed                                        |

### Set up and generate

| Command             | What it does                                                    |
| ------------------- | --------------------------------------------------------------- |
| `pnpm bootstrap`    | A fresh clone to a running project, in one command              |
| `pnpm init:project` | Once: rename the template, move its port, set its brand colour  |
| `pnpm gen:resource` | Add a tenant resource: table, API, schemas, screens, tests      |
| `pnpm add:module`   | Add an optional feature, such as `uploads`; `--list` names them |
| `pnpm env:init`     | Create the local env files; add keys the examples gained        |
| `pnpm env:status`   | List every env key and whether it is set, never a value         |
| `pnpm agents:sync`  | Rewrite the agent config copies from their sources              |

## Layout

```
apps/
  web/                 Next.js app
  api/                 NestJS API and the queue worker (dist/worker.js)
  smoke/               one browser test of the new-user path
packages/
  ui/                  design system: tokens, fonts, restyled primitives (@acme/ui/*)
  shared/              Zod schemas, types and constants for web and api (@acme/shared)
  email/               React Email templates and their renderer (@acme/email)
  eslint-config/       shared flat ESLint configs
  typescript-config/   shared tsconfig bases
docs/
  BRIEF.md             what your product is, on one page: blank until you fill it in
  PROJECT.md           the orienting document: the domain, the guarantees, how to extend it
  LAUNCH.md            what only you can decide or supply before real customers
  scope/               what the product does, one file per area, and the definition of done
  architecture/        how it is built: the naming registry, designs, decision records
deploy/
  railway/             the Railway runbook
  compose/             the whole product from one Compose file, for a machine of your own
.railway/railway.ts    the Railway project as code
.agents/skills/        task playbooks for coding agents
scripts/               bootstrap, the generators, the web dev launcher and the CI guards
compose.yaml           local PostgreSQL
AGENTS.md              conventions for humans and coding agents (CLAUDE.md imports it)
```

## Environment

| File                  | Used by                        | Template                |
| --------------------- | ------------------------------ | ----------------------- |
| `apps/api/.env`       | NestJS (`@nestjs/config`, Zod) | `apps/api/.env.example` |
| `apps/web/.env.local` | Next.js (t3-env, Zod)          | `apps/web/.env.example` |

Both apps validate their env at boot and fail fast on missing or invalid
values.

**Env vars are only for secrets and per-environment infrastructure**: the
database URLs, origins, OAuth, model and billing provider credentials, the
encryption key. Everything else is a constant or a `<module>.config.ts`.

A new variable goes into the Zod env schema, the matching `.env.example`, the
registry (`docs/architecture/00-registry.md`), `turbo.json`'s `globalEnv` and
`.railway/railway.ts` in the same change.

## Deploy

Two images, built from the repository root:

| Image                 | Serves                                                                               |
| --------------------- | ------------------------------------------------------------------------------------ |
| `apps/api/Dockerfile` | The API, the worker (`node dist/worker.js`) and the pre-deploy step (`predeploy.js`) |
| `apps/web/Dockerfile` | The web app                                                                          |

The pre-deploy step, `node dist/database/predeploy.js`, applies the migrations
and then sets the runtime role's password.

- **Railway.** [`.railway/railway.ts`](.railway/railway.ts) declares the whole
  project, and `railway config apply` creates it.
  [`deploy/railway/README.md`](deploy/railway/README.md) is the runbook.
- **A machine of your own.** [`deploy/compose`](deploy/compose/README.md)
  starts the whole product from the two images with one command: PostgreSQL,
  the pre-deploy step, the API, the worker and the web app behind one public
  origin. Its README maps each piece to other hosts. TLS, backups, the mail
  sender's domain and the billing webhook stay yours.
- **Before real customers.** Work through [`docs/LAUNCH.md`](docs/LAUNCH.md):
  the sender address, the legal pages, billing in test mode, a restored backup
  and the rest of what no runbook can decide for you.

## Checks and CI

CI (`.github/workflows/ci.yml`) runs on every push to `main` and every pull
request, in four jobs:

| Job      | What it runs                                                                                    |
| -------- | ----------------------------------------------------------------------------------------------- |
| `ci`     | The production dependency audit, formatting, the guards, lint, typecheck, OpenAPI, tests, build |
| `e2e`    | The API's end-to-end suites against PostgreSQL 18                                               |
| `smoke`  | One browser test of sign-up to a first Project, against the built services                      |
| `docker` | Both Docker images, built and then started from the Compose file                                |

The guards are the repository's own rule tests: the lint gate, the
one-implementation check, `init:project`'s own tests, the resource generator's
edits, the agent hooks and the agent config copies. Every workspace lints with
`--max-warnings 0`.

## Later fixes from the template

A project started here does not follow the template: it was renamed, and it is
yours. To take a later fix, add the template as a second remote and bring the
commit over:

```bash
git remote add template <the template's URL>
git fetch template
git cherry-pick <commit>
```

Expect a conflict wherever the fix touches a line your rename changed: the
template spells `acme` where your project spells its own name. For anything
larger than a small fix, read the template's change and make it by hand.

## Contributing

[`CONTRIBUTING.md`](CONTRIBUTING.md) has the setup, the checks and the
conventions. Report a security problem privately, as
[`SECURITY.md`](SECURITY.md) says.

## Licence

[MIT](LICENSE). A product you start from the template is yours to license as
you choose; [`docs/LAUNCH.md`](docs/LAUNCH.md) says what to keep.
