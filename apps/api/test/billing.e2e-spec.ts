import { randomUUID } from "node:crypto"

import { getQueueToken } from "@nestjs/bullmq"
import type { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test, type TestingModule } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
} from "@acme/shared/constants/app"
import type { MemberRole } from "@acme/shared/constants/enums"
import {
  billingRedirectSchema,
  billingSchema,
  envelopeSchema,
  sessionEnvelopeSchema,
} from "@acme/shared/schemas"
import {
  type ConnectionOptions,
  type Job,
  type PostgresPoolConfig,
  Worker,
} from "bullmq"
import { and, eq } from "drizzle-orm"
import request from "supertest"
import type { MockInstance } from "vitest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import {
  OutboundHttp,
  OutboundHttpError,
  type OutboundRequest,
  type OutboundResponse,
} from "../src/common/http/outbound-http.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { Env } from "../src/config/env.js"
import { CoreModule } from "../src/core.module.js"
import type { Database } from "../src/database/database.types.js"
import {
  auditEvents,
  billingEvents,
  members,
  workspaces,
} from "../src/database/schema/index.js"
import type { ApplyBillingEventJobData } from "../src/modules/billing/apply-billing-event.job.js"
import { BillingWorkerModule } from "../src/modules/billing/billing-worker.module.js"
import type { BillingQueue } from "../src/modules/billing/billing-webhook.service.js"
import { BillingProcessor } from "../src/modules/billing/billing.processor.js"
import { DodoPaymentsClient } from "../src/modules/billing/dodo-payments.client.js"
import { webhookSignature } from "../src/modules/billing/dodo-payments.webhook.js"
import { WorkspaceReferences } from "../src/modules/billing/workspace-references.js"
import { queueConfig } from "../src/queue/queue.config.js"
import { QUEUES } from "../src/queue/queue.constants.js"
import { uuidOf } from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * Billing (scope 06; architecture 11; ADR-011), over HTTP against the real
 * PostgreSQL from `DATABASE_URL`, with Dodo Payments stubbed at the
 * `OutboundHttp` boundary: every call the client makes is answered by
 * `provider` below, and nothing leaves the process.
 *
 * Every suite runs with billing unconfigured (`worker-database.ts`); this one
 * hands its `DodoPaymentsClient` the five variables itself, and takes them
 * away again to prove the unconfigured answers. Events are applied by the
 * real `BillingProcessor` of a `BillingWorkerModule` compiled beside the app
 * — never started, so no worker drains the queue — run on the very job each
 * delivery queued, or, where BullMQ's own handling of a failure is the
 * point, on a real `Worker` over the `billing` queue (`settle`).
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`.
 */

const PASSWORD = "correct horse battery staple"
const SECRET = `whsec_${Buffer.alloc(32, 5).toString("base64")}`
const PRO_MONTHLY = "pdt_e2e_monthly"
const PRO_YEARLY = "pdt_e2e_yearly"

const DODO: Partial<Env> = {
  DODO_PAYMENTS_API_KEY: "dodo_e2e_key",
  DODO_PAYMENTS_WEBHOOK_SECRET: SECRET,
  DODO_PAYMENTS_API_URL: "https://test.dodopayments.com",
  DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID: PRO_MONTHLY,
  DODO_PAYMENTS_PRO_ANNUAL_PRODUCT_ID: PRO_YEARLY,
}

/** Whether the client sees the five variables; a case turns them off. */
const billing = { configured: true }

/** The deployment's config, with the five variables as `billing` says. */
function withBilling(
  config: ConfigService<Env, true>
): ConfigService<Env, true> {
  return {
    get: (key: keyof Env, options?: unknown) =>
      key in DODO
        ? billing.configured
          ? DODO[key]
          : undefined
        : (config.get as (key: string, options?: unknown) => unknown)(
            key,
            options
          ),
  } as unknown as ConfigService<Env, true>
}

/** A stand-in for Dodo Payments' API: what it holds and what it was asked. */
const provider = {
  subscriptions: new Map<string, Record<string, unknown>>(),
  checkouts: [] as Array<Record<string, unknown>>,
  portals: [] as Array<{ customer: string; returnUrl: string | null }>,
}

function answer(body: unknown): OutboundResponse {
  const text = JSON.stringify(body)
  return {
    status: 200,
    headers: {},
    body: text,
    host: "test.dodopayments.com",
    bytes: text.length,
    durationMs: 1,
  }
}

const outbound = vi.fn(
  async (
    url: string,
    init: OutboundRequest = {}
  ): Promise<OutboundResponse> => {
    const { origin, pathname, searchParams } = new URL(url)
    expect(origin).toBe(DODO.DODO_PAYMENTS_API_URL)
    expect(init.headers?.["Authorization"]).toBe("Bearer dodo_e2e_key")
    if (init.method === "POST" && pathname === "/checkouts") {
      provider.checkouts.push(JSON.parse(init.body!) as Record<string, unknown>)
      const session = `cks_${randomUUID().replaceAll("-", "")}`
      return answer({
        session_id: session,
        checkout_url: `https://test.checkout.dodopayments.com/session/${session}`,
      })
    }
    const portal = /^\/customers\/([\w-]+)\/customer-portal\/session$/.exec(
      pathname
    )
    if (init.method === "POST" && portal) {
      provider.portals.push({
        customer: portal[1]!,
        returnUrl: searchParams.get("return_url"),
      })
      return answer({
        link: `https://test.customer.dodopayments.com/login/${portal[1]}`,
      })
    }
    const subscription = /^\/subscriptions\/([\w-]+)$/.exec(pathname)
    if ((init.method ?? "GET") === "GET" && subscription) {
      const held = provider.subscriptions.get(subscription[1]!)
      if (!held) {
        throw new OutboundHttpError(
          `GET test.dodopayments.com${pathname} answered 404`,
          false,
          {
            status: 404,
          }
        )
      }
      return answer(held)
    }
    throw new Error(
      `The stub has no answer for ${init.method ?? "GET"} ${pathname}`
    )
  }
)

let app: INestApplication
let worker: TestingModule
let processor: BillingProcessor
let db: Database
let origin: string
/** The web app's address, where both hosted pages return. */
let appUrl: string
let enqueued: MockInstance<BillingQueue["add"]>
let billingQueue: BillingQueue
let references: WorkspaceReferences

/** This Vitest worker's own database, as the queue module reaches it. */
const connection = {
  connectionString: process.env.DATABASE_URL,
  schema: queueConfig.schema,
  max: queueConfig.poolSize,
  migrate: false,
} satisfies PostgresPoolConfig as ConnectionOptions

const overrides = (module: ReturnType<typeof Test.createTestingModule>) =>
  module
    .overrideProvider(OutboundHttp)
    .useValue({ request: outbound })
    .overrideProvider(DodoPaymentsClient)
    .useFactory({
      factory: (config: ConfigService<Env, true>, http: OutboundHttp) =>
        new DodoPaymentsClient(withBilling(config), http),
      inject: [ConfigService, OutboundHttp],
    })

beforeAll(async () => {
  const fixture = await overrides(
    Test.createTestingModule({ imports: [AppModule] })
  ).compile()
  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await app.init()

  worker = await overrides(
    Test.createTestingModule({ imports: [CoreModule, BillingWorkerModule] })
  ).compile()
  // Compiling a second context puts Nest's console logger back; the app
  // ran with none, and so does this.
  worker.useLogger(false)
  processor = worker.get(BillingProcessor)

  db = fixtureDatabase()
  const config = app.get<ConfigService<Env, true>>(ConfigService)
  origin = config.get("CORS_ORIGIN", { infer: true }).split(",")[0]!.trim()
  // Read, not assumed: a setup that found port 3000 taken gave the web
  // another one.
  appUrl = config.get("APP_URL", { infer: true }).replace(/\/+$/, "")
  billingQueue = app.get<BillingQueue>(getQueueToken(QUEUES.BILLING))
  enqueued = vi.spyOn(billingQueue, "add")
  references = app.get(WorkspaceReferences)
}, 60_000)

afterAll(async () => {
  vi.restoreAllMocks()
  await worker?.close()
  await app?.close()
})

beforeEach(() => {
  billing.configured = true
})

/* ------------------------------------------------------------ helpers */

interface Account {
  cookie: string
  usr: string
  /** The Workspace sign-up made, by its `ws_` id and its UUID. */
  ws: string
  workspaceId: string
}

async function signUp(name = "Ada Lovelace"): Promise<Account> {
  const registered = await request(app.getHttpServer())
    .post(`${API_BASE_PATH}/auth/register`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
    .send({
      email: `e2e-${randomUUID()}@example.com`,
      password: PASSWORD,
      name,
    })
    .expect(201)
  const cookie = (registered.headers["set-cookie"] as unknown as string[])
    .find((line) => line.startsWith("acme_session="))!
    .split(";")[0]!
  const session = sessionEnvelopeSchema.parse(
    (
      await request(app.getHttpServer())
        .get(`${API_BASE_PATH}/auth/me`)
        .set("Cookie", cookie)
        .expect(200)
    ).body.data
  )
  const ws = session.workspaces[0]!.id
  return {
    cookie,
    usr: registered.body.data.user.id as string,
    ws,
    workspaceId: uuidOf(ws),
  }
}

/** Another account, joined to `home` in `role`. */
async function joined(home: Account, role: MemberRole): Promise<Account> {
  const account = await signUp(`A ${role}`)
  await db.insert(members).values({
    workspaceId: home.workspaceId,
    userId: uuidOf(account.usr),
    role,
  })
  return { ...account, ws: home.ws, workspaceId: home.workspaceId }
}

function read(path: string, cookie: string): request.Test {
  return request(app.getHttpServer())
    .get(`${API_BASE_PATH}${path}`)
    .set("Cookie", cookie)
}

function post(path: string, cookie: string): request.Test {
  return request(app.getHttpServer())
    .post(`${API_BASE_PATH}${path}`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
    .set("Cookie", cookie)
}

async function billingOf(account: Account) {
  return envelopeSchema(billingSchema).parse(
    (
      await read(`/workspaces/${account.ws}/billing`, account.cookie).expect(
        200
      )
    ).body
  ).data
}

/**
 * A subscription as the provider holds it, for `ws` unless a case says
 * else: its metadata carries the signed reference the app's checkout puts
 * there (`WorkspaceReferences`), as a subscription that checkout made does.
 */
function aSubscription(
  ws: string | null,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  const tag = randomUUID().replaceAll("-", "").slice(0, 12)
  return {
    subscription_id: `sub_${tag}`,
    status: "active",
    customer: {
      customer_id: `cus_${tag}`,
      email: "owner@example.com",
      name: "Owner",
    },
    product_id: PRO_MONTHLY,
    next_billing_date: "2026-10-28T12:00:00Z",
    previous_billing_date: "2026-09-28T12:00:00Z",
    cancel_at_next_billing_date: false,
    payment_frequency_interval: "Month",
    metadata: ws ? { ...references.sign(ws) } : {},
    ...overrides,
  }
}

/** The provider now holds `subscription` as it is. */
function held(subscription: Record<string, unknown>): Record<string, unknown> {
  provider.subscriptions.set(
    subscription["subscription_id"] as string,
    subscription
  )
  return subscription
}

/** An event as the provider sends one: `type`, with the subscription as `data`. */
function anEvent(type: string, subscription: Record<string, unknown>) {
  return {
    business_id: "bus_e2e",
    type,
    timestamp: new Date().toISOString(),
    data: { payload_type: "Subscription", ...subscription },
  }
}

/**
 * A delivery as the provider makes one: server to server, with no `Origin`,
 * no browser marker and no session, signed over the exact bytes sent.
 */
function deliver(
  event: object,
  {
    id = `msg_${randomUUID().replaceAll("-", "")}`,
    secret = SECRET,
    at = Date.now(),
    signed = JSON.stringify(event),
    sent = signed,
  }: {
    id?: string
    secret?: string
    at?: number
    /** The bytes signed; `sent`, when a case changes them after signing. */
    signed?: string
    sent?: string
  } = {}
): request.Test {
  const timestamp = String(Math.floor(at / 1000))
  return request(app.getHttpServer())
    .post(`${API_BASE_PATH}/webhooks/dodo`)
    .set("Content-Type", "application/json")
    .set("webhook-id", id)
    .set("webhook-timestamp", timestamp)
    .set("webhook-signature", webhookSignature(secret, id, timestamp, signed))
    .send(sent)
}

/** The job the last delivery queued, as BullMQ holds it. */
async function lastJob(): Promise<
  Job<ApplyBillingEventJobData, { items: number }, string>
> {
  const result = enqueued.mock.results.at(-1)
  if (!result) throw new Error("Nothing was queued")
  return (await result.value) as Job<
    ApplyBillingEventJobData,
    { items: number },
    string
  >
}

/**
 * Runs the `billing` queue on a real BullMQ worker until the job `jobId`
 * settles — as the worker process runs it: a job the processor discards is
 * moved to failed, and kept — then stops it, and answers the job's state.
 * Whatever else waits on the queue runs too: the jobs of events this spec
 * has already applied or left, each of which changes nothing now.
 */
async function settle(jobId: string): Promise<string> {
  const runner = new Worker<
    ApplyBillingEventJobData,
    { items: number },
    string
  >(QUEUES.BILLING, (job, token) => processor.process(job, token), {
    connection,
  })
  try {
    let state = ""
    await vi.waitFor(
      async () => {
        state = await billingQueue.getJobState(jobId)
        expect(["completed", "failed"]).toContain(state)
      },
      { timeout: 15_000, interval: 25 }
    )
    return state
  } finally {
    await runner.close()
  }
}

/** Delivers `event` and has the worker apply the job it queued. */
async function deliverAndApply(
  event: object,
  id?: string
): Promise<{ items: number }> {
  const before = enqueued.mock.calls.length
  await deliver(event, id ? { id } : {}).expect(200)
  expect(enqueued.mock.calls.length).toBe(before + 1)
  return processor.process(await lastJob(), "e2e-token")
}

async function planChanges(workspaceId: string) {
  return db
    .select({
      actorType: auditEvents.actorType,
      actorId: auditEvents.actorId,
      payload: auditEvents.payload,
    })
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.workspaceId, workspaceId),
        eq(auditEvents.event, "workspace.plan_changed")
      )
    )
    .orderBy(auditEvents.createdAt, auditEvents.id)
}

/** A Workspace's plan and billing columns, as the database holds them. */
async function workspaceBillingRow(workspaceId: string) {
  const [row] = await db
    .select({
      plan: workspaces.plan,
      customer: workspaces.billingCustomerId,
      subscription: workspaces.billingSubscriptionId,
      status: workspaces.billingStatus,
      interval: workspaces.billingInterval,
      periodEnd: workspaces.currentPeriodEnd,
    })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
  return row
}

async function storedEvent(id: string) {
  const [row] = await db
    .select()
    .from(billingEvents)
    .where(eq(billingEvents.id, id))
  return row
}

/* -------------------------------------------------------------- cases */

describe("GET /workspaces/:workspaceId/billing", () => {
  it("shows every Member a Workspace on Free, before any provider has heard of it", async () => {
    const owner = await signUp()
    const viewer = await joined(owner, "viewer")
    for (const account of [owner, viewer]) {
      expect(await billingOf(account)).toEqual({
        plan: "free",
        status: "none",
        interval: null,
        current_period_end: null,
        has_customer: false,
        configured: true,
      })
    }
  })

  it("says configured: false, and answers the owner's routes and the webhook 409, when billing is not set up", async () => {
    const owner = await signUp()
    const calls = outbound.mock.calls.length
    billing.configured = false
    expect((await billingOf(owner)).configured).toBe(false)
    for (const path of ["checkout", "portal"]) {
      const refused = await post(
        `/workspaces/${owner.ws}/billing/${path}`,
        owner.cookie
      )
        .send(path === "checkout" ? { plan: "pro", interval: "month" } : {})
        .expect(409)
      expect(refused.body).toMatchObject({
        code: "provider_unavailable",
        detail: "Billing isn't set up on this deployment.",
      })
    }
    const webhook = await deliver(
      anEvent("subscription.active", aSubscription(owner.ws))
    ).expect(409)
    expect(webhook.body.code).toBe("provider_unavailable")
    // Nothing was asked of the provider.
    expect(outbound.mock.calls.length).toBe(calls)
  })
})

describe("the owner's checkout and portal", () => {
  it("refuse every role below the owner, and let the owner through", async () => {
    const owner = await signUp()
    for (const role of ["admin", "member", "viewer"] as const) {
      const below = await joined(owner, role)
      for (const path of ["checkout", "portal"]) {
        const refused = await post(
          `/workspaces/${owner.ws}/billing/${path}`,
          below.cookie
        )
          .send(path === "checkout" ? { plan: "pro", interval: "month" } : {})
          .expect(403)
        expect(refused.body.detail).toBe(
          `Only the owner can do this. You're ${role === "admin" ? "an" : "a"} ${role}.`
        )
      }
    }
  })

  it("starts a hosted checkout that names the Workspace and returns to Settings → Billing", async () => {
    const owner = await signUp()
    const checkouts = provider.checkouts.length
    const response = await post(
      `/workspaces/${owner.ws}/billing/checkout`,
      owner.cookie
    )
      .send({ plan: "pro", interval: "year" })
      .expect(201)
    expect(response.headers["cache-control"]).toBe("no-store")
    const { url } = envelopeSchema(billingRedirectSchema).parse(
      response.body
    ).data
    expect(url).toMatch(
      /^https:\/\/test\.checkout\.dodopayments\.com\/session\/cks_/
    )
    expect(provider.checkouts.slice(checkouts)).toEqual([
      {
        product_cart: [{ product_id: PRO_YEARLY, quantity: 1 }],
        return_url: `${appUrl}/settings/billing?checkout=done&workspace=${owner.ws}`,
        metadata: {
          workspace_id: owner.ws,
          workspace_sig: references.sign(owner.ws).workspace_sig,
        },
      },
    ])
    // Nothing changed: the plan moves only on the provider's word.
    expect((await billingOf(owner)).plan).toBe("free")
  })

  it("refuses a body that is not Pro, monthly or yearly", async () => {
    const owner = await signUp()
    for (const body of [
      { plan: "enterprise", interval: "month" },
      { plan: "pro" },
      {},
    ]) {
      await post(`/workspaces/${owner.ws}/billing/checkout`, owner.cookie)
        .send(body)
        .expect(422)
    }
  })

  it("answers 503 when the provider does not, and hands on no empty link", async () => {
    const owner = await signUp()
    outbound.mockImplementationOnce(async () => {
      throw new OutboundHttpError(
        "POST test.dodopayments.com/checkouts answered 502",
        true,
        {
          status: 502,
        }
      )
    })
    const failed = await post(
      `/workspaces/${owner.ws}/billing/checkout`,
      owner.cookie
    )
      .send({ plan: "pro", interval: "month" })
      .expect(503)
    expect(failed.body).toMatchObject({ code: "upstream_unavailable" })
    expect(JSON.stringify(failed.body)).not.toContain("dodo_e2e_key")
  })

  it("opens the portal only once the provider knows the Workspace as a customer", async () => {
    const owner = await signUp()
    const refused = await post(
      `/workspaces/${owner.ws}/billing/portal`,
      owner.cookie
    ).expect(409)
    expect(refused.body.code).toBe("conflict")

    const subscription = held(aSubscription(owner.ws))
    await deliverAndApply(anEvent("subscription.active", subscription))
    expect((await billingOf(owner)).has_customer).toBe(true)

    const opened = await post(
      `/workspaces/${owner.ws}/billing/portal`,
      owner.cookie
    ).expect(200)
    expect(opened.headers["cache-control"]).toBe("no-store")
    const customer = (subscription["customer"] as { customer_id: string })
      .customer_id
    expect(
      envelopeSchema(billingRedirectSchema).parse(opened.body).data.url
    ).toBe(`https://test.customer.dodopayments.com/login/${customer}`)
    expect(provider.portals.at(-1)).toEqual({
      customer,
      returnUrl: `${appUrl}/settings/billing`,
    })
  })
})

describe("POST /webhooks/dodo", () => {
  it("refuses a delivery that is unsigned, tampered, stale or signed under another secret: 401, and stores nothing", async () => {
    const owner = await signUp()
    const event = anEvent("subscription.active", aSubscription(owner.ws))
    const body = JSON.stringify(event)
    // Each built when it is sent: supertest listens per request.
    const cases: Array<() => request.Test> = [
      () =>
        request(app.getHttpServer())
          .post(`${API_BASE_PATH}/webhooks/dodo`)
          .set("Content-Type", "application/json")
          .send(body),
      () =>
        deliver(event, {
          id: "msg_tampered",
          sent: body.replace('"active"', '"cancelled"'),
        }),
      () => deliver(event, { at: Date.now() - 10 * 60_000 }),
      () =>
        deliver(event, {
          secret: `whsec_${Buffer.alloc(32, 6).toString("base64")}`,
        }),
    ]
    const before = enqueued.mock.calls.length
    for (const delivery of cases) {
      const refused = await delivery().expect(401)
      expect(refused.body).toMatchObject({
        code: "unauthenticated",
        detail: "The webhook signature could not be verified.",
      })
    }
    expect(enqueued.mock.calls.length).toBe(before)
    expect(await storedEvent("msg_tampered")).toBeUndefined()
  })

  it("needs no Origin, browser marker or session, and answers 200 with the event it holds", async () => {
    const id = `msg_${randomUUID().replaceAll("-", "")}`
    const received = await deliver(
      anEvent("payment.succeeded", { payment_id: "pay_1" }),
      { id }
    ).expect(200)
    expect(received.body).toEqual({ data: { id, duplicate: false } })
    expect(await storedEvent(id)).toMatchObject({
      id,
      type: "payment.succeeded",
      workspaceId: null,
      processedAt: null,
    })
  })

  it("stores the ids an event names, and none of the customer's details", async () => {
    const owner = await signUp()
    const subscription = aSubscription(owner.ws)
    const id = `msg_${randomUUID().replaceAll("-", "")}`
    await deliver(anEvent("subscription.active", subscription), {
      id,
    }).expect(200)

    const stored = await storedEvent(id)
    expect(stored?.payload).toEqual({
      data: {
        subscription_id: subscription["subscription_id"],
        customer_id: (subscription["customer"] as { customer_id: string })
          .customer_id,
        metadata: references.sign(owner.ws),
      },
    })
    expect(JSON.stringify(stored?.payload)).not.toContain("owner@example.com")
  })

  it("refuses an authentic body that is no event: 422", async () => {
    const refused = await deliver({ not: "an event" }).expect(422)
    expect(refused.body.code).toBe("validation_failed")
  })

  it("refuses a body past its limit 413, before reading it", async () => {
    const refused = await deliver({
      type: "x",
      data: { padding: "x".repeat(300 * 1024) },
    }).expect(413)
    expect(refused.body).toMatchObject({
      code: "payload_too_large",
      detail: "The body is larger than the 256 KB limit.",
    })
  })

  it("stores a redelivery once, and applies it once", async () => {
    const owner = await signUp()
    const subscription = held(aSubscription(owner.ws))
    const event = anEvent("subscription.active", subscription)
    const id = `msg_${randomUUID().replaceAll("-", "")}`

    const before = enqueued.mock.calls.length
    const first = await deliver(event, { id }).expect(200)
    expect(first.body.data).toEqual({ id, duplicate: false })
    // Redelivered before the worker ran: nothing new, and the job already
    // waiting stays the one that applies it.
    const again = await deliver(event, { id }).expect(200)
    expect(again.body.data).toEqual({ id, duplicate: true })
    expect(
      enqueued.mock.calls
        .slice(before)
        .map(([, data, options]) => [data.eventId, options?.jobId])
    ).toEqual([[id, `billing-event/${id}`]])
    expect(await billingQueue.getJobState(`billing-event/${id}`)).toBe(
      "waiting"
    )
    expect(await processor.process(await lastJob(), "e2e-token")).toEqual({
      items: 1,
    })
    // The same job run again, and a redelivery once applied, change nothing.
    expect(await processor.process(await lastJob(), "e2e-token")).toEqual({
      items: 0,
    })
    const calls = enqueued.mock.calls.length
    const late = await deliver(event, { id }).expect(200)
    expect(late.body.data).toEqual({ id, duplicate: true })
    expect(enqueued.mock.calls.length).toBe(calls)

    expect(
      await db.select().from(billingEvents).where(eq(billingEvents.id, id))
    ).toHaveLength(1)
    expect(await planChanges(owner.workspaceId)).toHaveLength(1)
  })
})

describe("applying events (the worker)", () => {
  it("upgrades on payment and downgrades on cancellation, recording each plan change once, as the system", async () => {
    const owner = await signUp()
    const subscription = held(aSubscription(owner.ws))

    expect(
      await deliverAndApply(anEvent("subscription.active", subscription))
    ).toEqual({ items: 1 })
    expect(await billingOf(owner)).toEqual({
      plan: "pro",
      status: "active",
      interval: "month",
      current_period_end: "2026-10-28T12:00:00.000Z",
      has_customer: true,
      configured: true,
    })
    const [row] = await db
      .select({
        customer: workspaces.billingCustomerId,
        subscription: workspaces.billingSubscriptionId,
      })
      .from(workspaces)
      .where(eq(workspaces.id, owner.workspaceId))
    expect(row).toEqual({
      customer: (subscription["customer"] as { customer_id: string })
        .customer_id,
      subscription: subscription["subscription_id"],
    })

    // A renewal leaves the plan where it is: no second record.
    await deliverAndApply(anEvent("subscription.renewed", subscription))
    expect(await planChanges(owner.workspaceId)).toEqual([
      {
        actorType: "system",
        actorId: null,
        payload: { from_plan: "free", to_plan: "pro" },
      },
    ])

    // The owner cancels in the portal: Pro holds to the end of the period…
    held({ ...subscription, cancel_at_next_billing_date: true })
    await deliverAndApply(anEvent("subscription.updated", subscription))
    expect(await billingOf(owner)).toMatchObject({
      plan: "pro",
      status: "cancelled",
      current_period_end: "2026-10-28T12:00:00.000Z",
    })
    // …and ends when the provider says the cancellation took effect.
    held({
      ...subscription,
      status: "cancelled",
      cancel_at_next_billing_date: true,
    })
    await deliverAndApply(anEvent("subscription.cancelled", subscription))
    expect(await billingOf(owner)).toMatchObject({
      plan: "free",
      status: "cancelled",
    })
    expect(await planChanges(owner.workspaceId)).toEqual([
      {
        actorType: "system",
        actorId: null,
        payload: { from_plan: "free", to_plan: "pro" },
      },
      {
        actorType: "system",
        actorId: null,
        payload: { from_plan: "pro", to_plan: "free" },
      },
    ])

    // Assigned and applied, each event is its Workspace's now.
    const settled = await db
      .select({
        workspaceId: billingEvents.workspaceId,
        processedAt: billingEvents.processedAt,
      })
      .from(billingEvents)
      .where(eq(billingEvents.workspaceId, owner.workspaceId))
    expect(settled).toHaveLength(4)
    expect(settled.every((event) => event.processedAt !== null)).toBe(true)
  })

  it("applies what the provider holds now, not what a late delivery carried", async () => {
    const owner = await signUp()
    const subscription = held(aSubscription(owner.ws, { status: "cancelled" }))
    // An `active` delivered after the subscription was cancelled.
    await deliverAndApply(
      anEvent("subscription.active", { ...subscription, status: "active" })
    )
    expect(await billingOf(owner)).toMatchObject({
      plan: "free",
      status: "cancelled",
    })
    expect(await planChanges(owner.workspaceId)).toEqual([])
  })

  it("finds the Workspace by its customer when the subscription names none", async () => {
    const owner = await signUp()
    const first = held(aSubscription(owner.ws))
    await deliverAndApply(anEvent("subscription.active", first))
    held({ ...first, status: "expired" })
    await deliverAndApply(anEvent("subscription.expired", first))
    // A new subscription for the same customer, made outside the app's checkout.
    const second = held(
      aSubscription(null, {
        customer: first["customer"],
        product_id: PRO_YEARLY,
      })
    )
    await deliverAndApply(anEvent("subscription.active", second))
    expect(await billingOf(owner)).toMatchObject({
      plan: "pro",
      status: "active",
      interval: "year",
    })
  })

  it("settles an event no Workspace holds, unassigned, and applies nothing", async () => {
    const stray = held(aSubscription(null))
    const id = `msg_${randomUUID().replaceAll("-", "")}`
    expect(
      await deliverAndApply(anEvent("subscription.active", stray), id)
    ).toEqual({ items: 0 })
    expect(await storedEvent(id)).toMatchObject({
      workspaceId: null,
      processedAt: expect.any(Date),
    })
  })

  it("discards an event whose subscription the provider does not know, and applies it once the provider knows it and redelivers it", async () => {
    const owner = await signUp()
    const unknown = aSubscription(owner.ws)
    const id = `msg_${randomUUID().replaceAll("-", "")}`
    const jobId = `billing-event/${id}`
    await deliver(anEvent("subscription.active", unknown), { id }).expect(200)
    // The provider answers 404: the job is discarded, and the queue keeps it.
    expect(await settle(jobId)).toBe("failed")
    expect(await storedEvent(id)).toMatchObject({
      workspaceId: null,
      processedAt: null,
    })
    expect((await billingOf(owner)).plan).toBe("free")

    // Redelivered once the provider knows the subscription: the kept job is
    // put back, rather than added again under its id, which does nothing.
    held(unknown)
    const added = enqueued.mock.calls.length
    const again = await deliver(anEvent("subscription.active", unknown), {
      id,
    }).expect(200)
    expect(again.body.data).toEqual({ id, duplicate: true })
    expect(enqueued.mock.calls.length).toBe(added)
    expect(await settle(jobId)).toBe("completed")
    expect(await billingOf(owner)).toMatchObject({
      plan: "pro",
      status: "active",
    })
    expect(await storedEvent(id)).toMatchObject({
      workspaceId: owner.workspaceId,
      processedAt: expect.any(Date),
    })
    expect(await planChanges(owner.workspaceId)).toHaveLength(1)
  })

  it("attaches no subscription to a Workspace its metadata names without this deployment's signature", async () => {
    const owner = await signUp()
    const theirs = held(aSubscription(owner.ws))
    await deliverAndApply(anEvent("subscription.active", theirs))
    const standing = await workspaceBillingRow(owner.workspaceId)
    const planned = await billingOf(owner)

    // Anyone who pays can set metadata — a static payment link takes it from
    // its query string — unsigned, or with a signature made for another
    // Workspace (a checkout of the payer's own).
    const other = await signUp("Mallory")
    for (const metadata of [
      { workspace_id: owner.ws },
      {
        workspace_id: owner.ws,
        workspace_sig: references.sign(other.ws).workspace_sig,
      },
    ]) {
      const stranger = held(aSubscription(null, { metadata }))
      const id = `msg_${randomUUID().replaceAll("-", "")}`
      expect(
        await deliverAndApply(anEvent("subscription.active", stranger), id)
      ).toEqual({ items: 0 })
      // It names no Workspace this deployment knows: settled, unassigned.
      expect(await storedEvent(id)).toMatchObject({
        workspaceId: null,
        processedAt: expect.any(Date),
      })
      // And cancelling it later moves nothing either.
      held({ ...stranger, status: "cancelled" })
      await deliverAndApply(anEvent("subscription.cancelled", stranger))
    }

    // Even this deployment's own signature, replayed on another customer's
    // subscription, cannot take the place of the one the Workspace pays for.
    const replayed = held(
      aSubscription(null, { metadata: references.sign(owner.ws) })
    )
    expect(
      await deliverAndApply(anEvent("subscription.active", replayed))
    ).toEqual({ items: 0 })

    expect(await workspaceBillingRow(owner.workspaceId)).toEqual(standing)
    expect(await billingOf(owner)).toEqual(planned)
    expect(await planChanges(owner.workspaceId)).toHaveLength(1)
  })
})
