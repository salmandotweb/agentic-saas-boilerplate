# api

NestJS 12 (ESM) + Drizzle ORM + PostgreSQL. The HTTP API under `/api/v1`, and
the queue worker that sends mail, calls the AI providers and applies billing
webhooks — one image, two entrypoints. Read `AGENTS.md` in this directory
before changing anything.

## Run it

From the repository root, with PostgreSQL up (`pnpm db:up`) and the env files
created (`pnpm env:init`):

```bash
pnpm db:migrate   # migrations and the queue schema, as the owner
pnpm db:runtime   # the runtime role's password, once
pnpm db:seed      # optional: a demo Workspace to sign in to
pnpm dev          # the web app, and the API with its worker in one process
```

- API: `http://localhost:4000/api/v1`; health: `GET /api/v1/health`
- Swagger UI: `http://localhost:4000/api/docs` (not served in production)
- Mail is logged, link included, while `RESEND_API_KEY` is unset

## Scripts

| Script                                 | What it does                                                         |
| -------------------------------------- | -------------------------------------------------------------------- |
| `dev`                                  | API and worker in one process, watching (`src/dev.ts`)               |
| `build` / `start` / `start:worker`     | Compile to `dist/`, then run the API or the worker                   |
| `test` / `test:e2e`                    | Unit specs; the e2e and integration suites against a real PostgreSQL |
| `lint` / `typecheck`                   | ESLint with `--max-warnings 0`; `tsc --noEmit`                       |
| `db:generate` / `db:migrate`           | Generate a migration from the schema; apply migrations               |
| `db:runtime` / `db:seed` / `db:studio` | Set the runtime role's password; seed the demo; open Drizzle Studio  |
| `openapi` / `openapi:check`            | Write `openapi.json`; fail when it is stale                          |
| `queue:failed`                         | Print the failed jobs as JSON; `--retry <id>` requeues one           |

## Where things are

- Feature modules: `src/modules/<name>/` — `auth`, `workspaces`, `projects`,
  `audit`, `mail`, `ai`, `chat`, `billing`, `maintenance`.
- Tables: `src/database/schema/`, re-exported from `schema/index.ts`;
  migrations in `drizzle/`, committed with the schema change that produced
  them.
- The request pipeline: `src/common/` (guards, the tenant transaction,
  idempotency, rate limits, problems, `OutboundHttp`).
- The design: `docs/architecture/` (02 tenancy, 03 data, 04 the HTTP
  contract, 06 jobs, 07 security, 10 AI, 11 billing).
