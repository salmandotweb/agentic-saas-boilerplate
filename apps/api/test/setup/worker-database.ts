import { afterAll, beforeEach, inject } from "vitest"
import { Client } from "pg"

/**
 * Runs in each worker before every spec file, so `DATABASE_URL` names this
 * worker's own database by the time a spec imports `AppModule`: a variable
 * already in the environment wins over `.env` in `ConfigModule`, and
 * `VITEST_POOL_ID` is the worker's number, 1 to `E2E_WORKERS`, never held by
 * two files at once (`global-setup.ts`).
 */
// eslint-disable-next-line turbo/no-undeclared-env-vars -- Vitest sets it in each worker; no deployment does
const worker = process.env.VITEST_POOL_ID
const urls = inject("e2eDatabaseUrls")
const url = urls[Number(worker) - 1]
if (!url) {
  throw new Error(
    `No test database for worker ${worker}; E2E_WORKERS is ${urls.length}.`
  )
}
process.env.DATABASE_MIGRATION_URL = url
const runtimeUrl = inject("e2eRuntimeUrls")[Number(worker) - 1]
if (!runtimeUrl) throw new Error("Runtime credentials were not provisioned")
process.env.DATABASE_URL = runtimeUrl
// No suite reaches a model provider. The signal is pinned so a developer's
// own `.env` cannot change what the API admits; no key is ever needed.
process.env.MODEL_PROVIDERS_CONFIGURED = "anthropic,openai"
// Nor a payment provider: billing is unconfigured in every suite, whatever a
// developer's `.env` says — a blank wins over the file and counts as unset
// (`validateEnv`). `billing.e2e-spec.ts` configures its own client, against
// a stub of the provider.
for (const name of [
  "DODO_PAYMENTS_API_KEY",
  "DODO_PAYMENTS_WEBHOOK_SECRET",
  "DODO_PAYMENTS_API_URL",
  "DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID",
  "DODO_PAYMENTS_PRO_ANNUAL_PRODUCT_ID",
]) {
  process.env[name] = ""
}

// HTTP buckets are intentionally global, so independent tests would share
// localhost's counters. Clear only these fixture-owned counters between tests;
// each test still exercises production limits, including concurrent requests.
if (!decodeURIComponent(new URL(url).pathname).endsWith(`_test_${worker}`)) {
  throw new Error(
    "Rate-limit fixture cleanup requires the worker's test database."
  )
}
const rateLimitFixture = new Client({ connectionString: url })
await rateLimitFixture.connect()
beforeEach(async () => {
  await rateLimitFixture.query("delete from rate_limit_buckets")
})
afterAll(async () => {
  await rateLimitFixture.end()
})
