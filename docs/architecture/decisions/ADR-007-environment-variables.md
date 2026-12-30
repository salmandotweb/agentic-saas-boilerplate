# ADR-007 · Env vars only for secrets and per-environment infrastructure

**Status:** Accepted · **Date:** 2026-09-28 · **Scope refs:** 10 ·
**Related:** ADR-001, ADR-012

## Context

Environment variables are the easiest place to put a value and the worst place
to keep most of them: they are untyped, unreviewed, invisible in the code that
reads them, different on every machine, and they silently change a Turborepo
cache key's meaning when the cache does not know about them. A timeout, a
retry count or a limit set per deployment by hand is a production difference
nobody decided.

## Decision

- **An env var holds only a secret or per-environment infrastructure**: API
  keys, passwords, signing secrets, database URLs, origins, ports, the number
  of proxies in front, provider product ids. The test: _would this value
  differ between two deployments of the same code?_ If not, it is not an env
  var.
- **Everything else is code**: a constant, or a `<module>.config.ts` beside
  the module that uses it (`queue.config.ts`, `api.config.ts`,
  `auth.config.ts`, `database.config.ts`, `outbound-http.config.ts`). A value
  that differs only between production and development is derived from
  `NODE_ENV` in a config file, not a new variable.
- **A variable goes in four places, in one change**: the Zod schema
  (`apps/api/src/config/env.ts` or `apps/web/lib/env.ts`); the app's
  `.env.example`, with a comment; the registry's
  [Environment variables](../00-registry.md#environment-variables) table; and
  `globalEnv` in `turbo.json`. A default is given only when it is safe in
  production; otherwise the variable is optional with a refinement that
  requires it there.
- **It is read through the schema**: `ConfigService<Env, true>` in the API,
  `env` from `lib/env.ts` in the web. `process.env` is lint-banned in the API
  outside `src/config/`, the scripts that run before Nest boots and the test
  harness; in the web it is read in `lib/env.ts` alone.
- **Two variables pass the test by their nature and are named here**:
  `AI_PROVIDER_TIMEOUT_MS`, because egress to the model providers differs
  between deployments (a staging network behind a slower path), and
  `MODEL_PROVIDERS_CONFIGURED`, because which providers a deployment holds
  keys for is infrastructure — a non-secret signal both processes read, so the
  API can refuse what no worker could run (ADR-010).

## Consequences

- An invalid environment fails the boot with every problem listed, not the
  first request. Blank values count as unset, so a placeholder line in `.env`
  does not stop the API.
- Tuning is reviewed like code and identical across deployments; changing a
  timeout is a pull request, not a dashboard edit.
- The cache never serves one environment's build to another, because every
  variable is in `globalEnv` (`turbo/no-undeclared-env-vars` warns on one that
  is not, and lint fails on warnings).
- `pnpm env:init` creates each app's env file from its `.env.example` and
  generates the secrets that must differ per machine. It never changes a
  value; a key the example gained is appended to a file that exists, which
  is how a new variable reaches a machine already set up. `pnpm env:status`
  lists each key and whether it is set, never a value.

## Alternatives considered

- **Configuration files per environment, committed** — reviewable, but
  secrets need a second mechanism anyway, and the files drift apart.
- **A remote configuration or feature-flag service** — right for values that
  change at runtime without a deploy; this template has none, and it adds a
  dependency to every boot.
- **Env vars for everything** — the problem this record exists to prevent.
