import { defineConfig } from "vitest/config"

import { E2E_WORKERS } from "./test/setup/test-databases.js"

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: "./",
    // Integration (`*.int-spec.ts`) and property (`*.property-spec.ts`)
    // suites need the same database, so they run here too (architecture 08).
    include: ["**/*.e2e-spec.ts", "**/*.int-spec.ts", "**/*.property-spec.ts"],
    // A migrated database per worker, made and dropped by the global setup
    // and chosen by each worker's setup file, so no two suites running at
    // once share a row, a lock or the `bullmq` schema. The files one worker
    // runs in turn do share its database, so a spec reads only rows it made.
    globalSetup: ["./test/setup/global-setup.ts"],
    setupFiles: ["./test/setup/worker-database.ts"],
    maxWorkers: E2E_WORKERS,
  },
})
