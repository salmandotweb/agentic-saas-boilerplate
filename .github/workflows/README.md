# Workflows

`ci.yml` is the only workflow. It runs on every push to `main`, on every pull
request and on demand (Actions → CI → Run workflow), with a read-only
`GITHUB_TOKEN` (`permissions: contents: read`). Four jobs run side by side.

`ci` installs the workspace with a frozen lockfile, then gates the change on
`pnpm audit --prod --audit-level=high` (a high-severity production dependency
fails the run before anything else executes), `pnpm format:check`,
`pnpm guards` — the lint gate (`scripts/lint-gate.test.mjs`: every
workspace's `lint` must fail on a finding), the one-implementation check
(`scripts/check-shared-helpers.mjs`, after its test holds each rule to a
fixture it must reject), `init:project`'s transforms and the Railway project
file (`scripts/railway-config.test.mjs`: `.railway/railway.ts` typechecks
against Railway's SDK and agrees with the Dockerfiles and the env schemas) —
then `pnpm lint`,
`pnpm typecheck`, the OpenAPI contract (`pnpm --filter api openapi:check`),
`pnpm test` and `pnpm build`. `pnpm verify` runs the same locally, the audit
aside. Turborepo's
`.turbo/cache` is restored on every run but saved only by a push to `main`, so
pull requests can read the trusted cache and never write to it; before saving,
the run drops every entry its own tasks did not use or make (`TURBO_RUN_SUMMARY`
lists their hashes), so the saved cache does not grow with each push. The
optional remote cache (`TURBO_TOKEN`) is read-only outside a push to `main`.

`e2e` runs `pnpm test:e2e` — the API's end-to-end and integration suites —
against a PostgreSQL 18 service container on port 5436, as `compose.yaml` runs
it locally. The suite's global setup (`apps/api/test/setup/`) migrates a
template database from `apps/api/drizzle` and copies it once per Vitest worker,
so the job needs no migration step of its own.

`smoke` runs `pnpm test:smoke` — one Playwright spec, in headless Chromium,
of the path every new user takes: the marketing page, sign-up, the emailed
verification link, a first Project, sign-out and sign-in. The script
(`scripts/smoke.mjs`) builds the API and the web app, migrates a database of
its own on the job's PostgreSQL 18 service, starts the API, the worker and the
web app, runs the spec and stops them; the step before it installs Chromium's
headless shell with the system libraries it needs. A failure uploads the
`smoke-failure` artifact, kept seven days: the Playwright trace
(`apps/smoke/test-results/`) and the three services' output
(`apps/smoke/run/`).

`docker` builds both images (`apps/api/Dockerfile`, `apps/web/Dockerfile`)
from the repository root, as the host builds them, with the GitHub Actions
layer cache; the web image gets its build arguments, which have no default.
It then starts `deploy/compose/compose.yaml` from those images with throwaway
secrets, waits until PostgreSQL, the API, the worker and the web app are
healthy and the pre-deploy step has exited 0, and requests the home page and
`GET /api/v1/health` through the web app's proxy. A failure prints every
service's state and logs. Nothing is pushed.

`.github/dependabot.yml` opens weekly update pull requests for npm, GitHub
Actions and the Dockerfiles' base images, grouping minor and patch bumps. It
never proposes a new Node major, for the images or `@types/node`: moving off
the LTS line `.nvmrc` names is a migration made on purpose.

## When the audit fails

`pnpm audit --prod --audit-level=high` fails the `ci` job on a high or
critical advisory in a dependency that ships to production. It can start
failing on a commit that changed nothing: an advisory is published against a
version the lockfile already holds. Keep the gate and clear the advisory.

1. **Read it.** Run the same command locally. It names the advisory
   (`GHSA-…`), the package, the vulnerable and the patched versions, and the
   path that brings the package in; `pnpm why <package> --prod` lists every
   path.
2. **Fix it**, by the first of these that applies, then run `pnpm install`,
   the audit again and `pnpm verify`:
   - a direct dependency: bump it — Dependabot may already have the pull
     request;
   - a transitive one patched inside the range its parent accepts:
     `pnpm update <package> --recursive`;
   - a transitive one whose parent still asks for the vulnerable range: an
     entry under `overrides` in `pnpm-workspace.yaml`, with a comment naming
     the advisory and the parent, as the entry there does. Delete it once the
     parent catches up.
3. **Accept it** only when no patched version exists and the vulnerable code
   cannot be reached here, or when the advisory does not apply to how the
   package is used. Record it where the audit reads it, in
   `pnpm-workspace.yaml`:

   ```yaml
   # GHSA-xxxx-xxxx-xxxx (<package>, under <parent>): <why it cannot be reached>.
   # No fix as of <date>. Look again on <date>. Accepted by <name>.
   auditConfig:
     ignoreGhsas:
       - GHSA-xxxx-xxxx-xxxx
   ```

   `ignoreCves` takes CVE ids in the same place; an advisory is ignored that
   way only when every CVE it lists is there. An entry stays until someone
   deletes it, so each carries its reason and a date, and the pull request
   that brings the fix removes it.

Do not lower `--audit-level` or add `--ignore-unfixable` in `ci.yml` to get
a run through: each hides advisories nobody has read, with no record of why.
