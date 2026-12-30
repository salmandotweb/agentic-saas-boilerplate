import { config } from "@acme/eslint-config/node"

/**
 * Boundaries that only exist inside this app, so they are enforced here
 * rather than in `@acme/eslint-config`:
 *
 * - outbound HTTP goes through `OutboundHttp` in `src/common/http`, so the DNS
 *   check, the pinned addresses, the timeouts, the redirect rule and the size
 *   cap cannot be sidestepped by reaching for a client library or a vendor
 *   SDK that makes its own requests (`resend`, `openai`, `@anthropic-ai/sdk`),
 *   imported whole, by
 *   a subpath or with `import()`, for `node:http`, `node:https` or
 *   `node:http2`, or for global `fetch` or `WebSocket`, bare or through
 *   `globalThis` (`docs/architecture/07-security.md` → "Outbound requests");
 *   and its test seam, `OutboundHttp.forTests`, which admits loopback, is
 *   called only from a spec or the e2e harness;
 * - randomness anything security-adjacent depends on comes from `node:crypto`,
 *   never from `Math.random`, which is seeded and predictable;
 * - configuration is read through `ConfigService`, never `process.env`, so the
 *   Zod schema in `src/config/env.ts` stays the single description of the
 *   environment. Entrypoint scripts that run before Nest boots are exempt;
 * - a job is enqueued only after the transaction that produced its rows
 *   commits: `queue.add` (or `addBulk`) on anything named `…queue`/`…Queue`
 *   appears only inside an `afterTenantCommit(...)` callback
 *   (`docs/architecture/06-background-jobs.md` § Invariants), and a queue
 *   injected with `@InjectQueue(...)` must carry such a name, so the rule
 *   sees it. The one exemption is `MailService.sendAccountMail`, the auth
 *   module's `verify-email`, `password-reset` and `welcome`, which have no
 *   tenant scope and are enqueued after the auth module's root-pool write
 *   resolves; it is exempt in `mail.service.ts` alone, and `auth.service.ts`
 *   alone may call it (its own spec aside). The billing webhook's
 *   `enqueueStoredEvent` is the other, in `billing-webhook.service.ts`
 *   alone: its event is stored before any Workspace is known, so it too has
 *   no scope to wait for, and is queued once that root-pool insert resolves;
 * - a repository reads the scope's transaction with `tenantDb()`: the root
 *   `Database` and the pool (`InjectDatabase`, `InjectPool`, `DATABASE`,
 *   `PG_POOL`) are imported only by architecture 02's root-pool exceptions
 *   (§ Invariants) — the database module itself, `TenantScopes`, which opens
 *   every tenant transaction on it, the auth repository, the Workspaces
 *   repository's guard and token lookups, the billing webhook's event store
 *   and the readiness check — so a new repository that reaches past the
 *   scope fails lint, not review;
 * - nothing writes to the console: a line goes through pino (`new
 *   Logger(Context)`, or `lineOptions` in a script that runs before Nest
 *   boots), with its redaction, so `no-console` holds everywhere but the
 *   OpenAPI CLI, which reports to the developer's terminal.
 *
 * `eslint.config.spec.ts` lints a fixture of each against this file.
 */
const OUTBOUND_HTTP_MODULE = "src/common/http/**/*.ts"
const PRE_BOOT_SCRIPTS = [
  "src/config/**/*.ts",
  "src/database/migrate.ts",
  "src/database/provision-runtime.ts",
  "src/queue/failed-jobs.ts",
  "drizzle.config.ts",
]

const OUTBOUND_ONLY =
  "Outbound HTTP goes through OutboundHttp (src/common/http), not a client library."

/**
 * Client libraries, and the vendor SDKs that make their own requests —
 * Resend's, OpenAI's and Anthropic's — which would reach their vendor around
 * `OutboundHttp`. The AI adapters speak each vendor's HTTP API through it
 * instead (architecture 10). A new dependency that makes its own requests
 * joins this list in the change that adds it.
 */
const httpClientNames = [
  "undici",
  "axios",
  "node-fetch",
  "got",
  "superagent",
  "resend",
  "openai",
  "@anthropic-ai/sdk",
]

const httpClients = httpClientNames.map((name) => ({
  name,
  message: OUTBOUND_ONLY,
}))

const httpModuleNames = ["http", "https", "http2"].flatMap((name) => [
  name,
  `node:${name}`,
])

/** Type-only use is allowed: a handler typed against `http.Server` makes no request. */
const httpModules = httpModuleNames.map((name) => ({
  name,
  message: OUTBOUND_ONLY,
  allowTypeImports: true,
}))

/** A client's subpath (`axios/unsafe/…`) is the same client. */
const httpClientSubpaths = [
  { group: httpClientNames.map((name) => `${name}/*`), message: OUTBOUND_ONLY },
]

/** The import rule whole, with any extra paths a block adds. */
const importRule = (extraPaths = []) => [
  "error",
  {
    paths: [...httpClients, ...httpModules, ...extraPaths],
    patterns: httpClientSubpaths,
  },
]

/** `import("node:https")` or `import("axios")`, which the import rule cannot see. */
const dynamicClientImports = [
  {
    selector: `ImportExpression[source.value=/^(${[
      ...httpModuleNames,
      ...httpClientNames,
    ]
      .map((name) => name.replaceAll("/", "\\u002F"))
      .join("|")})(\\u002F.*)?$/]`,
    message: OUTBOUND_ONLY,
  },
]

/** Globals that open a connection out of the process. */
const clientGlobals = ["fetch", "WebSocket"]

/** …and the same globals reached as `globalThis.fetch` or `global.fetch`. */
const clientGlobalProperties = ["globalThis", "global"].flatMap((object) =>
  clientGlobals.map((property) => ({
    object,
    property,
    message: OUTBOUND_ONLY,
  }))
)

const mathRandom = {
  object: "Math",
  property: "random",
  message:
    "Math.random is seeded and predictable. Use randomBytes or randomUUID from node:crypto.",
}

const ENQUEUE_AFTER_COMMIT =
  "Enqueue only after the transaction commits: call queue.add inside afterTenantCommit(...) from common/tenant (architecture 06 § Invariants)."

/**
 * A `.add(` or `.addBulk(` on a queue — `this.queue`, `this.mailQueue`,
 * `queue` — that is not inside an `afterTenantCommit(...)` call's
 * arguments. `exempt` narrows it further for the one exemption.
 */
const enqueues = (exempt = "") =>
  [
    "[callee.object.name=/[qQ]ueue$/]",
    "[callee.object.property.name=/[qQ]ueue$/]",
  ].map((onAQueue) => ({
    selector: `CallExpression[callee.property.name=/^add(Bulk)?$/]${onAQueue}:not(CallExpression[callee.name='afterTenantCommit'] CallExpression)${exempt}`,
    message: ENQUEUE_AFTER_COMMIT,
  }))

/** The auth module's account mails, enqueued after its root-pool writes resolve. */
const ACCOUNT_MAIL_EXEMPTION =
  ":not(MethodDefinition[key.name='sendAccountMail'] CallExpression)"

/**
 * The billing webhook's event, enqueued after the root-pool insert that
 * stored it resolves: no Workspace is known yet, so there is no tenant
 * scope to wait for (architecture 11).
 */
const STORED_EVENT_EXEMPTION =
  ":not(MethodDefinition[key.name='enqueueStoredEvent'] CallExpression)"

const QUEUE_NAMED =
  "Name an injected queue …queue or …Queue (queue, runsQueue): the enqueue-after-commit rule finds a queue by its name."

/**
 * `@InjectQueue(...)` on a constructor parameter, with or without an
 * accessibility modifier, or on a class property, under a name the enqueue
 * rule would not see.
 */
const queueNames = [
  "TSParameterProperty[parameter.name!=/[qQ]ueue$/]:has(Decorator[expression.callee.name='InjectQueue'])",
  "Identifier[name!=/[qQ]ueue$/]:has(> Decorator[expression.callee.name='InjectQueue'])",
  "PropertyDefinition[key.name!=/[qQ]ueue$/]:has(> Decorator[expression.callee.name='InjectQueue'])",
].map((selector) => ({ selector, message: QUEUE_NAMED }))

const ACCOUNT_MAIL_CALLER =
  "MailService.sendAccountMail queues at once: only the auth module's root-pool mails in auth.service.ts call it. Use MailService.send, which waits for the commit (architecture 06 § Invariants)."

const accountMailCalls = [
  {
    selector: "CallExpression[callee.property.name='sendAccountMail']",
    message: ACCOUNT_MAIL_CALLER,
  },
]

/**
 * The enqueue rule whole: no `queue.add` outside `afterTenantCommit`, every
 * injected queue named so the rule sees it, and no call of
 * `sendAccountMail` outside the one file that may make it.
 */
const enqueueRules = ({ exempt = "", mayCallAccountMail = false } = {}) => [
  ...enqueues(exempt),
  ...queueNames,
  ...(mayCallAccountMail ? [] : accountMailCalls),
]

/** `OutboundHttp.forTests` admits loopback: a spec's server, never the app's. */
const outboundTestSeam = {
  object: "OutboundHttp",
  property: "forTests",
  message:
    "OutboundHttp.forTests relaxes the public-address policy for a spec's local server. Inject OutboundHttp (OutboundHttpModule) instead.",
}

const ROOT_POOL =
  "Read the scope's transaction with tenantDb() from common/tenant. The root Database and pool are architecture 02's root-pool exceptions alone (§ Invariants)."

/**
 * The files that may take the root pool, each an exception architecture 02
 * § Invariants names — add a file here only with its row there. Specs
 * provide a stand-in for it.
 */
const ROOT_POOL_EXCEPTIONS = [
  // The module that provides it, and the production migration.
  "src/database/**/*.ts",
  // Opens every tenant transaction, and a job's, on it.
  "src/common/tenant/tenant-scopes.ts",
  // Global rate counters, read before any tenant transaction opens.
  "src/common/rate-limit/rate-limit-storage.repository.ts",
  // `users`, `sessions`, `auth_tokens`, `login_attempts`.
  "src/modules/auth/auth.repository.ts",
  // The guard's id and membership lookups, the membership list, the
  // invitation token lookup and account deletion's transaction.
  "src/modules/workspaces/workspaces.repository.ts",
  // Billing webhooks, stored before any Workspace is known, and the
  // worker's lookup of the Workspace an event concerns.
  "src/modules/billing/billing-events.repository.ts",
  // Which Workspaces a scheduled clean-up has work in: two `acme_private`
  // lookups that answer ids alone, before any scope is open.
  "src/modules/maintenance/maintenance.repository.ts",
  // Readiness, which asks the database itself.
  "src/health/database.health.ts",
  "src/health/queue-metrics.health.ts",
  "src/**/*.spec.ts",
]

/** `@InjectDatabase()`, `@Inject(DATABASE)` and the pool, imported. */
const rootPoolImports = [
  "error",
  {
    patterns: [
      {
        regex: "(^|/)database(/index|/inject-database\\.decorator)?(\\.js)?$",
        importNames: ["InjectDatabase", "InjectPool", "DATABASE", "PG_POOL"],
        message: ROOT_POOL,
      },
    ],
  },
]

const processEnv = {
  object: "process",
  property: "env",
  message:
    "Read configuration through ConfigService<Env, true>; declare the variable in src/config/env.ts.",
}

/**
 * `no-restricted-properties` for a block: `Math.random` always, and the rest
 * unless the block is where it is allowed — `process.env` before Nest boots
 * and in the harness, the test seam in a spec or the harness, and a client
 * global reached through `globalThis` wherever the bare global is allowed.
 */
const restrictedProperties = ({
  env = true,
  seam = true,
  clients = true,
} = {}) => [
  "error",
  mathRandom,
  ...(env ? [processEnv] : []),
  ...(seam ? [outboundTestSeam] : []),
  ...(clients ? clientGlobalProperties : []),
]

/** @type {import("eslint").Linter.Config[]} */
export default [
  ...config,
  { ignores: ["dist/**", "drizzle/**"] },
  {
    name: "acme/api-boundaries",
    files: ["**/*.ts"],
    rules: {
      "@typescript-eslint/no-restricted-imports": importRule(),
      "no-restricted-globals": [
        "error",
        ...clientGlobals.map((name) => ({ name, message: OUTBOUND_ONLY })),
      ],
      "no-restricted-properties": restrictedProperties(),
      "no-restricted-syntax": ["error", ...dynamicClientImports],
    },
  },
  {
    // A spec may build the outbound test seam; it is the reason it exists.
    name: "acme/api-boundaries-specs",
    files: ["**/*.spec.ts"],
    rules: {
      "no-restricted-properties": restrictedProperties({ seam: false }),
    },
  },
  {
    // Repeats the dynamic-import rule above: a later block replaces a
    // rule's options, it does not merge them.
    name: "acme/api-boundaries-enqueue-after-commit",
    files: ["src/**/*.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...dynamicClientImports,
        ...enqueueRules(),
      ],
    },
  },
  {
    // The one exemption, and only in the file that holds it.
    name: "acme/api-boundaries-account-mail",
    files: ["src/modules/mail/mail.service.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...dynamicClientImports,
        ...enqueueRules({ exempt: ACCOUNT_MAIL_EXEMPTION }),
      ],
    },
  },
  {
    // …and its one caller, the auth module's root-pool mails, beside the
    // method's own spec.
    name: "acme/api-boundaries-account-mail-caller",
    files: [
      "src/modules/auth/auth.service.ts",
      "src/modules/mail/mail.service.spec.ts",
    ],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...dynamicClientImports,
        ...enqueueRules({ mayCallAccountMail: true }),
      ],
    },
  },
  {
    // The second exemption, and only in the file that holds it: the billing
    // webhook's stored event, which has no tenant scope to follow.
    name: "acme/api-boundaries-billing-webhook",
    files: ["src/modules/billing/billing-webhook.service.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        ...dynamicClientImports,
        ...enqueueRules({ exempt: STORED_EVENT_EXEMPTION }),
      ],
    },
  },
  {
    // `OutboundHttp` itself: the one place a request is made.
    name: "acme/api-boundaries-outbound-http",
    files: [OUTBOUND_HTTP_MODULE],
    rules: {
      "@typescript-eslint/no-restricted-imports": "off",
      "no-restricted-globals": "off",
      "no-restricted-properties": restrictedProperties({ clients: false }),
      "no-restricted-syntax": ["error", ...enqueueRules()],
    },
  },
  {
    name: "acme/api-boundaries-outbound-http-specs",
    files: ["src/common/http/**/*.spec.ts"],
    rules: {
      "no-restricted-properties": restrictedProperties({
        seam: false,
        clients: false,
      }),
    },
  },
  {
    name: "acme/api-boundaries-pre-boot",
    files: PRE_BOOT_SCRIPTS,
    rules: { "no-restricted-properties": restrictedProperties({ env: false }) },
  },
  {
    // Core `no-restricted-imports`, which no other block sets, so its
    // exceptions are this block's `ignores` rather than a restated list.
    name: "acme/api-tenant-db",
    files: ["src/**/*.ts"],
    ignores: ROOT_POOL_EXCEPTIONS,
    rules: { "no-restricted-imports": rootPoolImports },
  },
  {
    // A line goes through pino, with its redaction; the OpenAPI CLI alone
    // reports to the terminal that ran it.
    name: "acme/api-no-console",
    files: ["**/*.ts"],
    ignores: ["src/openapi.ts"],
    rules: { "no-console": "error" },
  },
  {
    // The e2e suite drives our own server over loopback and reads the test
    // database URL directly; it is the harness, not application code.
    name: "acme/api-boundaries-e2e",
    files: ["test/**/*.ts"],
    rules: {
      "no-restricted-globals": "off",
      "no-restricted-properties": restrictedProperties({
        env: false,
        seam: false,
        clients: false,
      }),
    },
  },
]
