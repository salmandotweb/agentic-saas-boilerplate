import { fileURLToPath } from "node:url"

import { ESLint } from "eslint"

/**
 * The fixtures `eslint.config.js`'s rules must reject and accept
 * (architecture 08 § Lint rules). The enqueue rule (architecture 06 §
 * Invariants): no `queue.add` outside an `afterTenantCommit(...)` callback,
 * no queue injected under a name that rule cannot see, and the two
 * exemptions, each in one file: `MailService.sendAccountMail` — the auth
 * module's `verify-email`, `password-reset` and `welcome` — defined in the
 * mail service and called from the auth service alone, and
 * `enqueueStoredEvent`, the billing webhook's stored event. The outbound
 * HTTP rule (architecture 07 § Outbound requests): no HTTP client or SDK
 * that makes its own requests (`resend`, `openai`, `@anthropic-ai/sdk`),
 * `node:http`, `node:https` or `node:http2` — by a static import, a subpath
 * or `import()` — and no `fetch` or `WebSocket`, bare or through
 * `globalThis`, outside `src/common/http`, and `OutboundHttp.forTests` only
 * in a spec or the e2e harness. Each case lints a snippet as if it lived at
 * that path, so a glob or a selector that stops matching fails here rather
 * than letting an inline enqueue or a second HTTP client back in quietly.
 */

const RULE = "no-restricted-syntax"
const cwd = fileURLToPath(new URL(".", import.meta.url))

let eslint: ESLint

beforeAll(async () => {
  eslint = new ESLint({ cwd })
  // Loading the TypeScript parser/config is fixture setup, not a rule's
  // execution time. Warm it once before individual rejection assertions.
  await eslint.lintText("export {}", {
    filePath: "src/modules/projects/projects.service.ts",
  })
}, 20_000)

async function messages(filePath: string, code: string, rule = RULE) {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? []).filter((message) => message.ruleId === rule)
}

async function flaggedWith(
  filePath: string,
  code: string,
  text: string,
  rule = RULE
) {
  return (await messages(filePath, code, rule)).some((message) =>
    message.message.includes(text)
  )
}

async function enqueueFlagged(filePath: string, code: string) {
  return flaggedWith(filePath, code, "afterTenantCommit")
}

const inline = `
export class Producer {
  constructor(private readonly queue: { add(name: string, data: object): Promise<unknown> }) {}
  async start(): Promise<void> {
    await this.queue.add("send-report", {})
  }
}
`

const deferred = `
import { afterTenantCommit } from "../../common/tenant/tenant.storage.js"
export class Producer {
  constructor(private readonly reportsQueue: { add(name: string, data: object): Promise<unknown> }) {}
  start(): void {
    afterTenantCommit(async () => {
      await this.reportsQueue.add("send-report", {})
    })
  }
}
`

describe("the enqueue-after-commit rule", () => {
  it.each([
    "src/modules/projects/projects.service.ts",
    "src/modules/mail/mail.service.ts",
    "src/modules/workspaces/workspaces.service.ts",
    "src/modules/workspaces/workspaces.service.ts",
    "src/modules/tasks/tasks.service.ts",
  ])("refuses queue.add outside afterTenantCommit in %s", async (path) => {
    expect(await enqueueFlagged(path, inline)).toBe(true)
  })

  it("refuses a bare queue, addBulk, and a callback built outside the call", async () => {
    const path = "src/modules/projects/projects.service.ts"
    expect(
      await enqueueFlagged(
        path,
        `export async function f(queue: { add(n: string): Promise<void> }) { await queue.add("x") }`
      )
    ).toBe(true)
    expect(
      await enqueueFlagged(
        path,
        `export async function f(this: { mailQueue: { addBulk(n: unknown[]): Promise<void> } }) { await this.mailQueue.addBulk([]) }`
      )
    ).toBe(true)
    expect(
      await enqueueFlagged(
        path,
        `import { afterTenantCommit } from "x"
export function f(queue: { add(n: string): Promise<void> }) {
  const later = () => queue.add("x")
  afterTenantCommit(later)
}`
      )
    ).toBe(true)
  })

  it.each([
    "src/modules/projects/projects.service.ts",
    "src/modules/workspaces/workspaces.service.ts",
  ])("accepts queue.add inside afterTenantCommit in %s", async (path) => {
    expect(await enqueueFlagged(path, deferred)).toBe(false)
  })

  it("leaves an add on anything but a queue alone", async () => {
    expect(
      await enqueueFlagged(
        "src/modules/projects/projects.service.ts",
        `export function f(seen: Set<string>) { seen.add("x") }`
      )
    ).toBe(false)
  })

  const accountMail = `
export class MailService {
  constructor(private readonly queue: { add(name: string, data: object): Promise<unknown> }) {}
  async sendAccountMail(): Promise<void> {
    await this.queue.add("send-mail", {})
  }
}
`

  it("exempts MailService.sendAccountMail, the auth module's two mails", async () => {
    expect(
      await enqueueFlagged("src/modules/mail/mail.service.ts", accountMail)
    ).toBe(false)
  })

  it("exempts that method name in the mail service alone", async () => {
    expect(
      await enqueueFlagged(
        "src/modules/projects/projects.service.ts",
        accountMail
      )
    ).toBe(true)
    expect(
      await enqueueFlagged("src/modules/auth/auth.service.ts", accountMail)
    ).toBe(true)
  })

  const storedEvent = `
export class BillingWebhookService {
  constructor(private readonly queue: { add(name: string, data: object): Promise<unknown> }) {}
  private async enqueueStoredEvent(): Promise<void> {
    await this.queue.add("apply-billing-event", {})
  }
}
`

  it("exempts the billing webhook's enqueueStoredEvent, in its service alone", async () => {
    const webhook = "src/modules/billing/billing-webhook.service.ts"
    expect(await enqueueFlagged(webhook, storedEvent)).toBe(false)
    expect(await enqueueFlagged(webhook, inline)).toBe(true)
    for (const path of [
      "src/modules/billing/billing.service.ts",
      "src/modules/billing/billing-events.service.ts",
      "src/modules/mail/mail.service.ts",
    ]) {
      expect(await enqueueFlagged(path, storedEvent), path).toBe(true)
    }
  })

  const QUEUE_NAMED = "Name an injected queue"

  it.each([
    [
      "a parameter property",
      `@InjectQueue(QUEUES.MAIL) private readonly reports: ReportsQueue`,
    ],
    ["a plain parameter", `@InjectQueue(QUEUES.MAIL) reports: ReportsQueue`],
  ])(
    "refuses a queue injected as %s under a name the rule cannot see",
    async (_, parameter) => {
      const hidden = `
import { InjectQueue } from "@nestjs/bullmq"
export class Producer {
  constructor(${parameter}) {}
}
`
      expect(
        await flaggedWith(
          "src/modules/workspaces/workspaces.service.ts",
          hidden,
          QUEUE_NAMED
        )
      ).toBe(true)
    }
  )

  it("refuses a queue property injected under a name the rule cannot see", async () => {
    const property = `
import { InjectQueue } from "@nestjs/bullmq"
export class Producer {
  @InjectQueue(QUEUES.MAIL) private readonly reports!: ReportsQueue
}
`
    expect(
      await flaggedWith(
        "src/modules/workspaces/workspaces.service.ts",
        property,
        QUEUE_NAMED
      )
    ).toBe(true)
  })

  it("accepts an injected queue whose name ends in queue", async () => {
    const named = `
import { InjectQueue } from "@nestjs/bullmq"
export class Producer {
  constructor(
    @InjectQueue(QUEUES.MAIL) private readonly queue: ReportsQueue,
    @InjectQueue(QUEUES.MAIL) private readonly mailQueue: MailQueue
  ) {}
}
`
    for (const path of [
      "src/modules/projects/projects.service.ts",
      "src/modules/mail/mail.service.ts",
      "src/modules/auth/auth.service.ts",
    ]) {
      expect(await flaggedWith(path, named, QUEUE_NAMED)).toBe(false)
    }
  })

  const ACCOUNT_MAIL_CALLER = "only the auth module's root-pool mails"

  const callsAccountMail = `
export class Caller {
  constructor(private readonly mail: { sendAccountMail(m: object): Promise<void> }) {}
  async notify(): Promise<void> {
    await this.mail.sendAccountMail({})
  }
}
`

  it.each([
    "src/modules/workspaces/workspaces.service.ts",
    "src/modules/workspaces/workspaces.service.ts",
    "src/modules/mail/mail.service.ts",
    "src/modules/auth/auth.controller.ts",
  ])("refuses a call of sendAccountMail in %s", async (path) => {
    expect(await flaggedWith(path, callsAccountMail, ACCOUNT_MAIL_CALLER)).toBe(
      true
    )
  })

  it("lets the auth service alone call sendAccountMail", async () => {
    expect(
      await messages("src/modules/auth/auth.service.ts", callsAccountMail)
    ).toEqual([])
  })
})

describe("the outbound HTTP rule", () => {
  const OUTBOUND = "OutboundHttp (src/common/http)"

  async function outboundFlagged(filePath: string, code: string) {
    const [result] = await eslint.lintText(code, { filePath })
    return (result?.messages ?? []).some((message) =>
      message.message.includes(OUTBOUND)
    )
  }

  const MAIL = "src/modules/mail/mail.transport.ts"

  it.each([
    [
      "global fetch",
      `export const send = () => fetch("https://api.resend.com/emails")`,
    ],
    [
      "node:https",
      `import { request } from "node:https"
export const r = request`,
    ],
    [
      "node:http",
      `import http from "node:http"
export const h = http`,
    ],
    [
      "https",
      `import * as https from "https"
export const h = https`,
    ],
    [
      "axios",
      `import axios from "axios"
export const a = axios`,
    ],
    [
      "undici",
      `import { request } from "undici"
export const u = request`,
    ],
    [
      "the Resend SDK",
      `import { Resend } from "resend"
export const r = new Resend("re_x")`,
    ],
    [
      "the Anthropic SDK",
      `import Anthropic from "@anthropic-ai/sdk"
export const a = new Anthropic()`,
    ],
    [
      "a client's subpath",
      `import axios from "axios/unsafe/axios.js"
export const a = axios`,
    ],
    [
      "node:http2",
      `import { connect } from "node:http2"
export const c = () => connect("https://x.example")`,
    ],
    [
      "http2",
      `import * as http2 from "http2"
export const h = http2`,
    ],
    [
      "globalThis.fetch",
      `export const f = () => globalThis.fetch("https://x.example")`,
    ],
    [
      "global.fetch",
      `export const f = () => global.fetch("https://x.example")`,
    ],
    [
      "fetch taken off globalThis",
      `const { fetch: get } = globalThis
export const f = () => get("https://x.example")`,
    ],
    [
      "global WebSocket",
      `export const s = () => new WebSocket("wss://x.example")`,
    ],
    [
      "globalThis.WebSocket",
      `export const s = () => new globalThis.WebSocket("wss://x.example")`,
    ],
    [
      "a dynamic import of node:https",
      `export const h = () => import("node:https")`,
    ],
    ["a dynamic import of a client", `export const a = () => import("axios")`],
    [
      "the OpenAI SDK",
      `import OpenAI from "openai"; export const client = OpenAI`,
    ],
    [
      "the Anthropic SDK",
      `import Anthropic from "@anthropic-ai/sdk"; export const client = Anthropic`,
    ],
    [
      "a dynamic Anthropic SDK import",
      `export const client = () => import("@anthropic-ai/sdk")`,
    ],
    [
      "an Anthropic SDK subpath",
      `export const client = () => import("@anthropic-ai/sdk/resources/messages")`,
    ],
  ])("refuses %s outside src/common/http", async (_, code) => {
    expect(await outboundFlagged(MAIL, code)).toBe(true)
    expect(
      await outboundFlagged("src/modules/projects/projects.service.ts", code)
    ).toBe(true)
  })

  it("lets a type from node:http through, which makes no request", async () => {
    expect(
      await outboundFlagged(
        MAIL,
        `import type { IncomingHttpHeaders } from "node:http"
export type H = IncomingHttpHeaders`
      )
    ).toBe(false)
  })

  it("refuses a dynamic import of a client in a feature and the mail module too", async () => {
    const code = `export const h = () => import("node:http")`
    for (const path of [
      "src/modules/workspaces/workspaces.service.ts",
      "src/modules/mail/mail.service.ts",
      "src/modules/auth/auth.service.ts",
      "test/mail.e2e-spec.ts",
    ]) {
      expect(await outboundFlagged(path, code)).toBe(true)
    }
  })

  it("leaves a dynamic import of anything else alone", async () => {
    expect(
      await outboundFlagged(
        MAIL,
        `export const z = () => import("zod")
export const g = () => import("got-unrelated")`
      )
    ).toBe(false)
  })

  it("lets OutboundHttp itself use node:https, fetch and import()", async () => {
    const client = `import { request } from "node:https"
export const r = request
export const f = () => fetch("https://example.test")
export const g = () => globalThis.fetch("https://example.test")
export const h = () => import("node:http2")`
    for (const path of [
      "src/common/http/outbound-http.ts",
      "src/common/http/outbound-http.spec.ts",
    ]) {
      expect(await outboundFlagged(path, client)).toBe(false)
    }
  })

  it("lets the e2e harness reach our own server with fetch", async () => {
    expect(
      await outboundFlagged(
        "test/health.e2e-spec.ts",
        `export const f = () => globalThis.fetch("http://127.0.0.1:4000/api/v1/health")`
      )
    ).toBe(false)
  })

  const SEAM = "OutboundHttp.forTests relaxes the public-address policy"

  const seam = `import { OutboundHttp } from "../../common/http/outbound-http.js"
export const http = OutboundHttp.forTests({ loopback: true })`

  it.each([
    MAIL,
    "src/modules/mail/mail-worker.module.ts",
    "src/common/http/outbound-http.module.ts",
    "src/config/env.ts",
  ])("refuses the test seam in %s", async (path) => {
    expect(
      await flaggedWith(path, seam, SEAM, "no-restricted-properties")
    ).toBe(true)
  })

  it.each([
    "src/modules/mail/mail.transport.spec.ts",
    "src/common/http/outbound-http.spec.ts",
    "test/mail.e2e-spec.ts",
  ])("lets %s build the test seam", async (path) => {
    expect(
      await flaggedWith(path, seam, SEAM, "no-restricted-properties")
    ).toBe(false)
  })
})

describe("the tenant transaction rule", () => {
  // Architecture 02 § Invariants: a repository reads tenantDb(), and only
  // the named root-pool exceptions take the root Database or the pool.
  const ROOT_POOL = "architecture 02's root-pool exceptions"
  const RULE = "no-restricted-imports"

  const decorated = `import type { Database } from "../../database/index.js"
import { InjectDatabase } from "../../database/inject-database.decorator.js"
export class ProjectsRepository {
  constructor(@InjectDatabase() private readonly db: Database) {}
}`

  it.each([
    ["the decorator", decorated],
    [
      "the token, for @Inject(DATABASE)",
      `import { DATABASE } from "../../database/inject-database.decorator.js"
export const token = DATABASE`,
    ],
    [
      "the pool",
      `import { InjectPool, PG_POOL } from "../../database/index.js"
export const pool = [InjectPool, PG_POOL]`,
    ],
    [
      "the barrel, without its index",
      `import { InjectDatabase } from "../../database"
export const inject = InjectDatabase`,
    ],
  ])("refuses %s in a repository", async (_what, code) => {
    for (const path of [
      "src/modules/projects/projects.repository.ts",
      "src/modules/projects/projects.service.ts",
      "src/common/idempotency/idempotency.repository.ts",
      "src/modules/workspaces/workspaces.config.ts",
    ]) {
      expect(await flaggedWith(path, code, ROOT_POOL, RULE), path).toBe(true)
    }
  })

  it("leaves the Database type, which injects nothing, alone", async () => {
    expect(
      await flaggedWith(
        "src/modules/projects/projects.repository.ts",
        `import type { Database, TenantDb } from "../../database/index.js"
export type Handle = Database | TenantDb`,
        ROOT_POOL,
        RULE
      )
    ).toBe(false)
  })

  it.each([
    "src/database/database.module.ts",
    "src/common/tenant/tenant-scopes.ts",
    "src/common/rate-limit/rate-limit-storage.repository.ts",
    "src/modules/auth/auth.repository.ts",
    "src/modules/workspaces/workspaces.repository.ts",
    "src/modules/billing/billing-events.repository.ts",
    "src/modules/maintenance/maintenance.repository.ts",
    "src/health/database.health.ts",
    "src/health/health.controller.spec.ts",
  ])("lets the root-pool exception %s take it", async (path) => {
    expect(await flaggedWith(path, decorated, ROOT_POOL, RULE)).toBe(false)
  })
})

describe("the no-console rule", () => {
  // Scope 10, Observability: every line goes through pino, with its
  // redaction; the OpenAPI CLI alone reports to its terminal.
  const RULE = "no-console"
  const logged = `export function f(): void { console.log("applied") }`

  it.each([
    "src/database/migrate.ts",
    "src/main.ts",
    "src/modules/projects/projects.service.ts",
    "src/modules/projects/projects.service.spec.ts",
    "test/idempotency.e2e-spec.ts",
  ])("refuses console in %s", async (path) => {
    expect((await messages(path, logged, RULE)).length).toBeGreaterThan(0)
  })

  it("lets the OpenAPI CLI report to its terminal", async () => {
    expect(await messages("src/openapi.ts", logged, RULE)).toEqual([])
  })
})
