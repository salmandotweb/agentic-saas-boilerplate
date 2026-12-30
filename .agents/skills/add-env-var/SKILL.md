---
name: add-env-var
description: Add an environment variable the house way. Use before introducing any new configuration value, to decide whether it is an env var at all and to register it in every place that must know it.
---

# Add an environment variable

First the test (ADR-007): **would this value differ between two deployments
of the same code?** Secrets, URLs, ports, hosts, origins, provider keys and
product ids pass. A timeout, a retry count, a limit or a model default does
not: make it a constant or put it in the module's `<module>.config.ts`.

When it passes, add it in one change, in all five places.

1. The Zod schema: `apps/api/src/config/env.ts` for the API,
   `apps/web/lib/env.ts` for the web. Optional keys stay optional, so the
   feature they configure switches off cleanly when they are unset.
2. The example file: `apps/api/.env.example` or `apps/web/.env.example`,
   with a one-line comment and no real value.
3. The registry: the Environment variables table in
   `docs/architecture/00-registry.md`.
4. `turbo.json` `globalEnv`, so a changed value invalidates the cache.
5. The deployment: `.railway/railway.ts` either sets it or lists it under
   `ignore` for the operator to set by hand. `pnpm guards` fails on a key
   in an example file that it does neither for, because the next apply would
   delete it. When production needs the value, `deploy/railway/README.md`
   gains its row too.

Read it through `ConfigService` in the API and `env` from `lib/env.ts` in
the web, never `process.env`.

Then run `pnpm env:init`: it appends a key the example gained to this
machine's env file, with the example's value, and changes nothing that is
already there. `pnpm env:status` lists every key and whether it is set,
without printing a value. Agents do not read or edit a local env file: for
a real secret, ask the user to put it in.
