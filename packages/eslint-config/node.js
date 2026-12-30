import globals from "globals"

import { config as baseConfig } from "./base.js"

/**
 * A shared ESLint configuration for Node.js workspaces (NestJS API, shared libraries).
 *
 * @type {import("eslint").Linter.Config[]}
 */
export const config = [
  ...baseConfig,
  {
    languageOptions: {
      globals: {
        ...globals.node,
      },
    },
  },
]
