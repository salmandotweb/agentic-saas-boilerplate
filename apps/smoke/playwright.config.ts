import { defineConfig, devices } from "playwright/test"

import { services } from "./src/services.js"

/**
 * One spec, one browser, no retries: a tripwire for the path every new user
 * takes, not a second end-to-end suite (architecture 08). `scripts/smoke.mjs`
 * starts what it runs against; a retry would only hide a flake, so there is
 * none, and a failure keeps its trace.
 */
export default defineConfig({
  testDir: "src",
  outputDir: "test-results",
  forbidOnly: true,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: services().webUrl,
    // A control that is not there fails its step in seconds, by name, rather
    // than the whole test at its timeout.
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
})
