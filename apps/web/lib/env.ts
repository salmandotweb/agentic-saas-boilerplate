import { createEnv } from "@t3-oss/env-nextjs"
import { z } from "zod"

/**
 * The only place the web app reads `process.env`.
 *
 * Environment variables are for secrets and per-environment infrastructure —
 * nothing else. A value that is the same in every environment is a constant or
 * a `*.config.ts`, not a variable. Adding a key here means adding it to
 * `.env.example` and to `globalEnv` in the root `turbo.json` as well.
 *
 * `NEXT_PUBLIC_*` values are inlined into the browser bundle at build time, so
 * they are public by definition: never put a secret behind that prefix.
 */
export const env = createEnv({
  shared: {
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
  },
  server: {
    /**
     * Private origin of the NestJS API, used by Server Components and by the
     * `/api/v1` reverse proxy in `next.config.ts`. Rewrites are recorded at
     * build time, so supply this at build AND at runtime. Unset in local
     * development, where the browser talks to `NEXT_PUBLIC_API_URL` directly.
     */
    API_INTERNAL_URL: z.url().optional(),
  },
  client: {
    /** Public origin of the NestJS API, no trailing slash. */
    NEXT_PUBLIC_API_URL: z.url().default("http://localhost:4000"),
    /** Canonical public origin of this web app, no trailing slash. */
    NEXT_PUBLIC_SITE_URL: z.url().default("http://localhost:3000"),
  },
  runtimeEnv: {
    NODE_ENV: process.env.NODE_ENV,
    API_INTERNAL_URL: process.env.API_INTERNAL_URL,
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  },
  emptyStringAsUndefined: true,
})
