import { config } from "@acme/eslint-config/node"

/**
 * Root config for repo-level scripts and config files. Each workspace has its
 * own eslint.config.js; lint-staged runs ESLint with config lookup from the
 * linted file, so the nearest config wins and workspaces are ignored here.
 *
 * @type {import("eslint").Linter.Config[]}
 */
export default [
  ...config,
  {
    ignores: [
      "apps/**",
      "packages/ui/**",
      "packages/shared/**",
      "packages/email/**",
    ],
  },
]
