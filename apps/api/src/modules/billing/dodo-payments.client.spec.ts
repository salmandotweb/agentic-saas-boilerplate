import type { Server } from "node:http"

import type { ConfigService } from "@nestjs/config"
import express from "express"

import {
  OutboundHttp,
  OutboundHttpError,
  type OutboundResponse,
} from "../../common/http/outbound-http.js"
import { ProblemException } from "../../common/problems/problem.exception.js"
import type { Env } from "../../config/env.js"
import { DodoPaymentsClient } from "./dodo-payments.client.js"
import { DodoPaymentsError } from "./dodo-payments.types.js"
import { webhookSignature } from "./dodo-payments.webhook.js"

/**
 * The Dodo Payments client (architecture 11) at its provider boundary:
 * `OutboundHttp` mocked for what each call sends and how each answer is
 * read, and once over a real `OutboundHttp` (its loopback test seam) to a
 * server this spec starts, for the bytes on the wire.
 */

const ORIGIN = "https://test.dodopayments.com"
const CONFIGURED: Partial<Env> = {
  APP_URL: "http://localhost:3000",
  DODO_PAYMENTS_API_KEY: "dodo_test_key",
  DODO_PAYMENTS_WEBHOOK_SECRET: `whsec_${Buffer.alloc(32, 3).toString("base64")}`,
  DODO_PAYMENTS_API_URL: ORIGIN,
  DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID: "pdt_monthly",
  DODO_PAYMENTS_PRO_ANNUAL_PRODUCT_ID: "pdt_annual",
}

function configOf(values: Partial<Env>): ConfigService<Env, true> {
  return {
    get: (key: keyof Env) => values[key],
  } as unknown as ConfigService<Env, true>
}

function answer(status: number, body: unknown): OutboundResponse {
  return {
    status,
    headers: {},
    body: typeof body === "string" ? body : JSON.stringify(body),
    host: "test.dodopayments.com",
    bytes: 0,
    durationMs: 1,
  }
}

function clientWith(
  respond: (url: string) => OutboundResponse | Promise<OutboundResponse>,
  values: Partial<Env> = CONFIGURED
) {
  const request = vi.fn(async (url: string) => respond(url))
  const http = { request } as unknown as OutboundHttp
  return { client: new DodoPaymentsClient(configOf(values), http), request }
}

/** A signed Workspace reference, as `WorkspaceReferences.sign` makes one. */
const REFERENCE = {
  workspace_id: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
  workspace_sig: "c2lnbmVkLWJ5LXRoaXMtZGVwbG95bWVudC1ub3QtcmVhbA",
}

const SUBSCRIPTION = {
  subscription_id: "sub_123",
  status: "active",
  customer: { customer_id: "cus_9", email: "ada@example.com", name: "Ada" },
  product_id: "pdt_monthly",
  next_billing_date: "2026-10-28T12:00:00.123456Z",
  previous_billing_date: "2026-09-28T12:00:00Z",
  cancel_at_next_billing_date: false,
  payment_frequency_interval: "Month",
  metadata: { workspace_id: "ws_01j9xk3m4np6q7r8s9t0v1w2x3" },
  recurring_pre_tax_amount: 2900,
}

describe("DodoPaymentsClient — set up or not", () => {
  it("is configured only with all five variables", () => {
    expect(clientWith(() => answer(200, {})).client.configured()).toBe(true)
    for (const key of Object.keys(CONFIGURED).filter((key) =>
      key.startsWith("DODO_")
    )) {
      const values = { ...CONFIGURED, [key]: undefined }
      expect(
        clientWith(() => answer(200, {}), values).client.configured(),
        key
      ).toBe(false)
    }
  })

  it("answers every call 409 provider_unavailable without them, and sends nothing", async () => {
    const { client, request } = clientWith(() => answer(200, {}), {
      APP_URL: CONFIGURED.APP_URL,
    })
    const calls = [
      () =>
        client.createCheckout({
          interval: "month",
          metadata: REFERENCE,
          customerId: null,
          returnUrl: "http://localhost:3000/settings/billing",
        }),
      () => client.createPortal("cus_9", "http://localhost:3000"),
      () => client.retrieveSubscription("sub_123"),
      async () => client.verifyWebhook(Buffer.from("{}"), {}),
    ]
    for (const call of calls) {
      const refused = await call().catch((error: unknown) => error)
      expect(refused).toBeInstanceOf(ProblemException)
      expect(refused).toMatchObject({
        code: "provider_unavailable",
        detail: "Billing isn't set up on this deployment.",
      })
    }
    expect(request).not.toHaveBeenCalled()
    expect(
      clientWith(() => answer(200, {}), {}).client.intervalOf("pdt_monthly")
    ).toBeNull()
  })
})

describe("DodoPaymentsClient — checkout", () => {
  const input = {
    interval: "year" as const,
    metadata: REFERENCE,
    customerId: null,
    returnUrl: "http://localhost:3000/settings/billing?checkout=done",
  }

  it("asks for one Pro subscription at the interval, carrying the signed Workspace reference in its metadata", async () => {
    const { client, request } = clientWith(() =>
      answer(200, {
        session_id: "cks_1",
        checkout_url: "https://test.checkout.dodopayments.com/session/cks_1",
      })
    )
    await expect(client.createCheckout(input)).resolves.toEqual({
      sessionId: "cks_1",
      url: "https://test.checkout.dodopayments.com/session/cks_1",
    })
    const [url, init] = request.mock.calls[0] as unknown as [
      string,
      { method: string; headers: Record<string, string>; body: string },
    ]
    expect(url).toBe(`${ORIGIN}/checkouts`)
    expect(init.method).toBe("POST")
    expect(init.headers).toMatchObject({
      Authorization: "Bearer dodo_test_key",
      "Content-Type": "application/json",
    })
    expect(JSON.parse(init.body)).toEqual({
      product_cart: [{ product_id: "pdt_annual", quantity: 1 }],
      return_url: input.returnUrl,
      metadata: REFERENCE,
    })
  })

  it("keeps a customer the provider already knows", async () => {
    const { client, request } = clientWith(() =>
      answer(200, {
        session_id: "cks_2",
        checkout_url: "https://checkout.dodopayments.com/session/cks_2",
      })
    )
    await client.createCheckout({
      ...input,
      interval: "month",
      customerId: "cus_9",
    })
    const body = JSON.parse(
      (request.mock.calls[0] as unknown as [string, { body: string }])[1].body
    ) as Record<string, unknown>
    expect(body).toMatchObject({
      product_cart: [{ product_id: "pdt_monthly", quantity: 1 }],
      customer: { customer_id: "cus_9" },
    })
  })

  it.each([
    "https://checkout.evil.example/session/cks_1",
    "https://dodopayments.com.evil.example/session",
    "http://test.checkout.dodopayments.com/session/cks_1",
    "https://user:pass@checkout.dodopayments.com/session",
    "https://checkout.dodopayments.com:8443/session",
  ])("refuses a checkout link off the provider's domain: %s", async (link) => {
    const { client } = clientWith(() =>
      answer(200, { session_id: "cks_1", checkout_url: link })
    )
    const refused = await client
      .createCheckout(input)
      .catch((error: unknown) => error)
    expect(refused).toBeInstanceOf(DodoPaymentsError)
    expect(refused).toMatchObject({
      kind: "invalid_response",
      retryable: false,
    })
    expect(String((refused as Error).message)).not.toContain(link)
  })

  it("tells an outage, which may pass, from a refusal and an answer it cannot read", async () => {
    const outage = clientWith(() => {
      throw new OutboundHttpError(
        "POST test.dodopayments.com/checkouts answered 503",
        true,
        {
          status: 503,
          retryAfterMs: 30_000,
        }
      )
    })
    await expect(outage.client.createCheckout(input)).rejects.toMatchObject({
      kind: "unavailable",
      retryable: true,
      status: 503,
      retryAfterMs: 30_000,
    })

    const refusal = clientWith(() => {
      throw new OutboundHttpError(
        "POST test.dodopayments.com/checkouts answered 422",
        false,
        {
          status: 422,
          body: '{"message":"product not found","key":"dodo_test_key"}',
        }
      )
    })
    const refused = await refusal.client
      .createCheckout(input)
      .catch((error: unknown) => error)
    expect(refused).toMatchObject({
      kind: "rejected",
      retryable: false,
      status: 422,
    })
    expect((refused as Error).message).toBe(
      "The billing provider did not complete POST /checkouts: it answered 422."
    )

    const garbled = clientWith(() => answer(200, "<html>not json</html>"))
    await expect(garbled.client.createCheckout(input)).rejects.toMatchObject({
      kind: "invalid_response",
    })
  })
})

describe("DodoPaymentsClient — portal and subscriptions", () => {
  it("opens a portal session that emails nothing and returns to the app", async () => {
    const { client, request } = clientWith(() =>
      answer(200, { link: "https://test.customer.dodopayments.com/login/abc" })
    )
    await expect(
      client.createPortal("cus_9", "http://localhost:3000/settings/billing")
    ).resolves.toBe("https://test.customer.dodopayments.com/login/abc")
    const url = new URL(request.mock.calls[0]![0])
    expect(url.pathname).toBe("/customers/cus_9/customer-portal/session")
    expect(url.searchParams.get("return_url")).toBe(
      "http://localhost:3000/settings/billing"
    )
    expect(url.searchParams.get("send_email")).toBe("false")
  })

  it("reads a subscription as the provider holds it now", async () => {
    const { client, request } = clientWith(() => answer(200, SUBSCRIPTION))
    await expect(client.retrieveSubscription("sub_123")).resolves.toEqual({
      id: "sub_123",
      status: "active",
      customerId: "cus_9",
      productId: "pdt_monthly",
      nextBillingDate: new Date("2026-10-28T12:00:00.123Z"),
      cancelAtNextBillingDate: false,
      paymentFrequency: "Month",
      metadata: { workspace_id: "ws_01j9xk3m4np6q7r8s9t0v1w2x3" },
    })
    expect(request).toHaveBeenCalledWith(
      `${ORIGIN}/subscriptions/sub_123`,
      expect.objectContaining({ method: "GET" })
    )
  })

  it("refuses a subscription in a state it does not know", async () => {
    const { client } = clientWith(() =>
      answer(200, { ...SUBSCRIPTION, status: "trialing" })
    )
    await expect(client.retrieveSubscription("sub_123")).rejects.toMatchObject({
      kind: "invalid_response",
    })
  })

  it("puts no id that could leave its path segment into a request", async () => {
    const { client, request } = clientWith(() => answer(200, SUBSCRIPTION))
    for (const id of ["../customers", "sub_1?x=1", "sub 1", ""]) {
      await expect(client.retrieveSubscription(id)).rejects.toBeInstanceOf(
        DodoPaymentsError
      )
    }
    expect(request).not.toHaveBeenCalled()
  })

  it("knows Pro's two products, and nothing else, by interval", () => {
    const { client } = clientWith(() => answer(200, {}))
    expect(client.intervalOf("pdt_monthly")).toBe("month")
    expect(client.intervalOf("pdt_annual")).toBe("year")
    expect(client.intervalOf("pdt_addon")).toBeNull()
  })

  it("verifies a webhook under this deployment's secret", () => {
    const { client } = clientWith(() => answer(200, {}))
    const body = Buffer.from(
      JSON.stringify({ type: "payment.succeeded", data: {} })
    )
    const timestamp = String(Math.floor(Date.now() / 1000))
    const headers = {
      "webhook-id": "msg_1",
      "webhook-timestamp": timestamp,
      "webhook-signature": webhookSignature(
        CONFIGURED.DODO_PAYMENTS_WEBHOOK_SECRET!,
        "msg_1",
        timestamp,
        body
      ),
    }
    expect(client.verifyWebhook(body, headers)).toMatchObject({
      id: "msg_1",
      type: "payment.succeeded",
    })
  })
})

describe("DodoPaymentsClient — over a real OutboundHttp", () => {
  let server: Server
  let origin = ""
  const received: Array<{
    path: string
    authorization?: string
    body: string
  }> = []

  beforeAll(async () => {
    const app = express()
    app.post("/checkouts", express.text({ type: "*/*" }), (req, res) => {
      received.push({
        path: req.path,
        ...(req.headers.authorization
          ? { authorization: req.headers.authorization }
          : {}),
        body: String(req.body),
      })
      res.json({
        session_id: "cks_wire",
        checkout_url: "https://test.checkout.dodopayments.com/session/cks_wire",
      })
    })
    server = await new Promise<Server>((resolve) => {
      const started = app.listen(0, "127.0.0.1", () => resolve(started))
    })
    const address = server.address()
    origin = `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}`
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it("sends the checkout as JSON with the key as a bearer", async () => {
    const client = new DodoPaymentsClient(
      // The loopback server stands in for the provider's origin, which
      // `env.ts` otherwise holds to the two it has.
      configOf({
        ...CONFIGURED,
        DODO_PAYMENTS_API_URL: origin as Env["DODO_PAYMENTS_API_URL"],
      }),
      OutboundHttp.forTests({ loopback: true, http: true })
    )
    await expect(
      client.createCheckout({
        interval: "month",
        metadata: REFERENCE,
        customerId: null,
        returnUrl: "http://localhost:3000/settings/billing?checkout=done",
      })
    ).resolves.toEqual({
      sessionId: "cks_wire",
      url: "https://test.checkout.dodopayments.com/session/cks_wire",
    })
    expect(received).toHaveLength(1)
    expect(received[0]).toMatchObject({
      path: "/checkouts",
      authorization: "Bearer dodo_test_key",
    })
    expect(JSON.parse(received[0]!.body)).toMatchObject({
      product_cart: [{ product_id: "pdt_monthly", quantity: 1 }],
      metadata: REFERENCE,
    })
  })
})
