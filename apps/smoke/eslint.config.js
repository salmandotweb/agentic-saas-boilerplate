import { config } from "@acme/eslint-config/node"

/** @type {import("eslint").Linter.Config[]} */
export default [
  ...config,
  // What a run leaves behind: the services' output and Playwright's traces.
  { ignores: ["run/**", "test-results/**"] },
]
