// The Railway project, whole: PostgreSQL, the API, the worker and the web app,
// with their builds, commands, health checks and the variables that wire them
// together. `railway config plan` prints what applying this file would change
// and `railway config apply` makes the change (deploy/railway/README.md).
//
// Two things to know before editing:
//
// - Railway reads nothing here when it deploys. The CLI evaluates the file, so
//   an edit takes effect when it is applied, not when it is pushed.
// - The file is the whole project. Railway deletes a service the file stops
//   declaring, and the file owns every variable on its services: one set by
//   hand has to be declared here or listed under `ignore` below.

import {
  defineRailway,
  github,
  postgres,
  project,
  service,
  type DeployConfig,
} from "railway/iac"

// —— Yours to set ————————————————————————————————————————————————————————

/** This project's GitHub repository, as "owner/name": Railway builds from it. */
const REPOSITORY: string = ""

/**
 * The product's public origin when it has a domain of its own, for example
 * "https://app.example.com": its host is attached to `web`. Empty means the
 * domain Railway generates for `web`, which the variables then follow.
 */
const ORIGIN: string = ""

/** The branch a push deploys from. */
const BRANCH = "main"

// —— What the code fixes ——————————————————————————————————————————————————

/**
 * The login the API and the worker query as. It owns no table and cannot
 * bypass row-level security (ADR-005); the pre-deploy step gives it the
 * password `DATABASE_URL` carries.
 */
const RUNTIME_ROLE = "acme_runtime"

/** The ports the two images listen on (`apps/api/Dockerfile`, `apps/web/Dockerfile`). */
const API_PORT = 4000
const WEB_PORT = 3000

/**
 * The owner's migrations, then the runtime role's password: one command,
 * because Railway runs one, and safe to run from two services at once
 * (`apps/api/src/database/predeploy.ts`).
 */
const PRE_DEPLOY = "node dist/database/predeploy.js"

/** What every image is built from besides its own sources. */
const ROOT_FILES = [
  "/package.json",
  "/pnpm-lock.yaml",
  "/pnpm-workspace.yaml",
  "/turbo.json",
  "/tsconfig.json",
  "/.npmrc",
  "/.dockerignore",
]

/** The paths a push has to touch for the API's image, the worker's too, to be rebuilt. */
const API_WATCH = [
  "/apps/api/**",
  "/packages/shared/**",
  "/packages/email/**",
  "/packages/typescript-config/**",
  "/packages/eslint-config/**",
  ...ROOT_FILES,
]

/** The same for the web image, which renders its API reference from the OpenAPI document. */
const WEB_WATCH = [
  "/apps/web/**",
  "/apps/api/openapi.json",
  "/packages/ui/**",
  "/packages/shared/**",
  "/packages/typescript-config/**",
  "/packages/eslint-config/**",
  ...ROOT_FILES,
]

/** The alphabet of `openssl rand -base64`, for Railway's `secret()`. */
const BASE64 =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/"

/** What every domain Railway generates for a service ends in. */
const GENERATED_DOMAIN = ".up.railway.app"

/** Hosts that name the machine itself: a rehearsal's origin, never a domain to attach. */
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"]

/**
 * `ORIGIN`'s host when it is a domain to attach to `web`. Nothing when
 * `ORIGIN` is empty, or the stand-in `http://localhost:3000` a first deploy
 * may need before Railway's domain exists (the runbook's First deploy).
 */
function customDomain(): string | undefined {
  if (ORIGIN === "") return undefined
  let url: URL
  try {
    url = new URL(ORIGIN)
  } catch {
    throw new Error(`ORIGIN is not a URL: "${ORIGIN}".`)
  }
  if (url.origin !== ORIGIN) {
    throw new Error(
      `ORIGIN must be a scheme and a host with no path or trailing slash, such as "https://app.example.com": got "${ORIGIN}".`
    )
  }
  if (url.hostname.endsWith(GENERATED_DOMAIN)) {
    throw new Error(
      `ORIGIN is a domain Railway generates. Leave ORIGIN empty: the variables follow that domain by themselves, and it is not one to attach.`
    )
  }
  return LOOPBACK_HOSTS.includes(url.hostname) ? undefined : url.host
}

/**
 * Restart a crashed process, ten times at most, and give a replaced
 * deployment `drainingSeconds` between SIGTERM and SIGKILL: Railway's default
 * is none, which cuts every request and job in flight.
 */
function lifecycle(drainingSeconds: number): DeployConfig {
  return {
    restartPolicyType: "ON_FAILURE",
    restartPolicyMaxRetries: 10,
    drainingSeconds,
  }
}

export default defineRailway(() => {
  if (!/^[\w.-]+\/[\w.-]+$/.test(REPOSITORY)) {
    throw new Error(
      'Set REPOSITORY at the top of .railway/railway.ts to this project\'s GitHub repository, as "owner/name".'
    )
  }
  const domain = customDomain()

  // One origin: only `web` is public, and browsers, OAuth providers and the
  // billing webhook reach the API through its `/api/v1` proxy. Without a
  // domain of the product's own it is the one Railway generates for `web`,
  // which `web` reads from itself and the other two read from `web`.
  const origin = ORIGIN || "https://${{web.RAILWAY_PUBLIC_DOMAIN}}"
  const webOrigin = ORIGIN || "https://${{RAILWAY_PUBLIC_DOMAIN}}"

  // `checkSuites` is Wait for CI: a commit deploys once its GitHub Actions
  // runs have passed, and is skipped when one fails.
  const source = github(REPOSITORY, { branch: BRANCH, checkSuites: true })

  // Named as Railway names a PostgreSQL added from its dashboard, so a project
  // deployed from an earlier copy of this template plans no second database.
  const db = postgres("Postgres")

  const api = service("api", {
    source,
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "apps/api/Dockerfile",
      watchPatterns: API_WATCH,
    },
    start: "node dist/main.js",
    preDeploy: PRE_DEPLOY,
    healthcheck: "/api/v1/health",
    healthcheckTimeout: 300,
    deploy: lifecycle(30),
    env: {
      NODE_ENV: "production",
      // Pinned, so `web` can name it and the health check finds it.
      PORT: String(API_PORT),
      // Generated on the first apply and kept afterwards. Hex, because
      // `DATABASE_URL` embeds it and a URL gives other characters a meaning.
      RUNTIME_DB_PASSWORD: { generator: '${{secret(64, "abcdef0123456789")}}' },
      DATABASE_URL: `postgresql://${RUNTIME_ROLE}:\${{RUNTIME_DB_PASSWORD}}@${db.env.PGHOST}:${db.env.PGPORT}/${db.env.PGDATABASE}`,
      // The owner, which bypasses row-level security: read by the pre-deploy
      // step alone (the runbook's The owner credential).
      DATABASE_MIGRATION_URL: db.env.DATABASE_URL,
      // `k1:` and the base64 of 32 random bytes. Not sealed: rotating it
      // prepends a new entry to the current value, which a sealed variable
      // never shows again.
      APP_ENCRYPTION_KEY: { generator: `k1:\${{secret(43, "${BASE64}")}}=` },
      APP_URL: origin,
      API_URL: origin,
      CORS_ORIGIN: origin,
      // A starting value to check, not a confirmed one (the runbook's The
      // client address).
      TRUSTED_PROXY_HOPS: "1",
    },
  })

  const worker = service("worker", {
    source,
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "apps/api/Dockerfile",
      watchPatterns: API_WATCH,
    },
    start: "node dist/worker.js",
    preDeploy: PRE_DEPLOY,
    // It serves the health route on its own port and nothing else.
    healthcheck: "/api/v1/health",
    healthcheckTimeout: 300,
    // Above the 120 seconds a model provider may stay silent
    // (`AI_PROVIDER_TIMEOUT_MS`), so a call in flight ends by itself: raise
    // the two together.
    deploy: lifecycle(150),
    env: {
      NODE_ENV: "production",
      PORT: String(API_PORT),
      // The API's own values, so the two can never disagree.
      DATABASE_URL: api.env.DATABASE_URL,
      DATABASE_MIGRATION_URL: db.env.DATABASE_URL,
      APP_ENCRYPTION_KEY: api.env.APP_ENCRYPTION_KEY,
      APP_URL: origin,
      API_URL: origin,
      CORS_ORIGIN: origin,
      // It takes no traffic.
      TRUSTED_PROXY_HOPS: "0",
    },
  })

  const web = service("web", {
    source,
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "apps/web/Dockerfile",
      watchPatterns: WEB_WATCH,
    },
    start: "node apps/web/server.js",
    healthcheck: "/",
    healthcheckTimeout: 180,
    deploy: lifecycle(30),
    // Left out rather than empty when there is none, so a domain added in the
    // dashboard is not planned for removal.
    ...(domain ? { domains: [{ domain, port: WEB_PORT }] } : {}),
    env: {
      PORT: String(WEB_PORT),
      // The next three are read when the image builds: changing one takes a
      // redeploy of `web`, not a restart.
      NEXT_PUBLIC_SITE_URL: webOrigin,
      NEXT_PUBLIC_API_URL: webOrigin,
      // The web server's own route to the API, over the private network.
      API_INTERNAL_URL: `http://${api.env.RAILWAY_PRIVATE_DOMAIN}:${API_PORT}`,
    },
  })

  return project("acme", {
    resources: [db, api, worker, web],
    variables: {
      // What an operator sets by hand, in the dashboard or with
      // `railway variable set`: the file neither writes nor removes these.
      // Named rather than preserved, because most are optional and
      // `preserve()` keeps a value that already exists.
      ignore: [
        // Railway's own switches, such as RAILWAY_DEPLOYMENT_DRAINING_SECONDS.
        "RAILWAY_*",
        // Mail: required in production on `api` and `worker`.
        "RESEND_API_KEY",
        // The model providers: the keys on `worker` alone, the list on both.
        "ANTHROPIC_API_KEY",
        "OPENAI_API_KEY",
        "MODEL_PROVIDERS_CONFIGURED",
        "AI_PROVIDER_TIMEOUT_MS",
        // Only with the API on a subdomain of its own (the runbook's Origins).
        "SESSION_COOKIE_DOMAIN",
        // OAuth sign-in, on `api`.
        "GITHUB_CLIENT_*",
        "GOOGLE_CLIENT_*",
        // Billing: all five together, on `api` and `worker`.
        "DODO_PAYMENTS_*",
      ],
    },
  })
})
