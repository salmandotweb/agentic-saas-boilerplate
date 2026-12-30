import { billingConfig } from "./billing.config.js"
import {
  DodoWebhookError,
  verifyDodoWebhook,
  type WebhookHeaders,
  webhookSignature,
} from "./dodo-payments.webhook.js"

/**
 * The webhook's signature check (architecture 11, § The webhook), as
 * Standard Webhooks defines it: the bytes that arrived, a timestamp within
 * the tolerance, a `v1` HMAC under the endpoint's secret, and only then an
 * event read from the body.
 */

const SECRET = `whsec_${Buffer.alloc(32, 7).toString("base64")}`
const NOW = Date.parse("2026-09-28T12:00:00Z")
const SECONDS = String(Math.floor(NOW / 1000))

const EVENT = {
  business_id: "bus_acme",
  type: "subscription.active",
  timestamp: "2026-09-28T12:00:00Z",
  data: {
    payload_type: "Subscription",
    subscription_id: "sub_1",
    status: "active",
    metadata: { workspace_id: "ws_01j9xk3m4np6q7r8s9t0v1w2x3" },
  },
}
const BODY = Buffer.from(JSON.stringify(EVENT))

function signed(
  body: Buffer | string = BODY,
  {
    id = "msg_2Kx7Y9q",
    timestamp = SECONDS,
    secret = SECRET,
  }: { id?: string; timestamp?: string; secret?: string } = {}
): WebhookHeaders {
  return {
    "webhook-id": id,
    "webhook-timestamp": timestamp,
    "webhook-signature": webhookSignature(secret, id, timestamp, body),
  }
}

function refusal(run: () => unknown): DodoWebhookError {
  try {
    run()
  } catch (error) {
    if (error instanceof DodoWebhookError) return error
    throw error
  }
  throw new Error("The delivery was accepted")
}

describe("webhookSignature", () => {
  it("signs as the Standard Webhooks reference vector does", () => {
    expect(
      webhookSignature(
        "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
        "msg_p5jXN8AQM9LWM0D4loKWxJek",
        "1614265330",
        '{"test": 2432232314}'
      )
    ).toBe("v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=")
  })
})

describe("verifyDodoWebhook", () => {
  it("accepts a delivery signed over its bytes, and names the event by its webhook-id", () => {
    expect(verifyDodoWebhook(SECRET, BODY, signed(), NOW)).toEqual({
      id: "msg_2Kx7Y9q",
      type: "subscription.active",
      payload: EVENT,
    })
  })

  it("verifies each redelivery to the same id, which is what stores it once", () => {
    const first = verifyDodoWebhook(SECRET, BODY, signed(), NOW)
    const again = verifyDodoWebhook(
      SECRET,
      BODY,
      signed(BODY, { timestamp: String(Number(SECONDS) + 60) }),
      NOW + 60_000
    )
    expect(again.id).toBe(first.id)
  })

  it("refuses a tampered body, and the same JSON serialised again", () => {
    const tampered = Buffer.from(
      JSON.stringify(EVENT).replace('"active"', '"cancelled"')
    )
    expect(
      refusal(() => verifyDodoWebhook(SECRET, tampered, signed(), NOW)).kind
    ).toBe("signature")
    const reserialised = Buffer.from(JSON.stringify(EVENT, null, 2))
    expect(
      refusal(() => verifyDodoWebhook(SECRET, reserialised, signed(), NOW)).kind
    ).toBe("signature")
  })

  it("refuses a delivery signed under another secret", () => {
    const other = `whsec_${Buffer.alloc(32, 9).toString("base64")}`
    expect(
      refusal(() =>
        verifyDodoWebhook(SECRET, BODY, signed(BODY, { secret: other }), NOW)
      ).message
    ).toBe("No webhook-signature matches the body.")
  })

  it("refuses a stale delivery and one from the future, past the tolerance either way", () => {
    const tolerance = billingConfig.webhookToleranceSeconds
    for (const offset of [-(tolerance + 1), tolerance + 1]) {
      const timestamp = String(Number(SECONDS) + offset)
      expect(
        refusal(() =>
          verifyDodoWebhook(SECRET, BODY, signed(BODY, { timestamp }), NOW)
        ).message
      ).toBe("The webhook-timestamp is outside the tolerance.")
    }
    // At the edge it still passes.
    const edge = String(Number(SECONDS) - tolerance)
    expect(
      verifyDodoWebhook(SECRET, BODY, signed(BODY, { timestamp: edge }), NOW).id
    ).toBe("msg_2Kx7Y9q")
  })

  it("refuses a signature whose timestamp or id was swapped after signing", () => {
    const headers = signed()
    expect(
      refusal(() =>
        verifyDodoWebhook(
          SECRET,
          BODY,
          { ...headers, "webhook-timestamp": String(Number(SECONDS) - 1) },
          NOW
        )
      ).kind
    ).toBe("signature")
    expect(
      refusal(() =>
        verifyDodoWebhook(
          SECRET,
          BODY,
          { ...headers, "webhook-id": "msg_other" },
          NOW
        )
      ).kind
    ).toBe("signature")
  })

  it.each<[string, WebhookHeaders]>([
    ["a missing id", { ...signed(), "webhook-id": undefined }],
    [
      "a repeated signature",
      { ...signed(), "webhook-signature": ["v1,a", "v1,b"] },
    ],
    [
      "a timestamp that is not seconds",
      { ...signed(), "webhook-timestamp": "2026-09-28" },
    ],
    ["an id no job may carry", signed(BODY, { id: "msg:with:colons" })],
    [
      "a signature of another version",
      { ...signed(), "webhook-signature": "v2,abc" },
    ],
    [
      "an overlong header",
      { ...signed(), "webhook-signature": "v1,".padEnd(3_000, "a") },
    ],
  ])("refuses %s", (_what, headers) => {
    expect(
      refusal(() => verifyDodoWebhook(SECRET, BODY, headers, NOW)).kind
    ).toBe("signature")
  })

  it("accepts one good signature among several, as a sender rotating its secret sends them", () => {
    const headers = signed()
    const rotated = {
      ...headers,
      "webhook-signature": `v1,bm90LXRoaXMtb25l ${String(headers["webhook-signature"])}`,
    }
    expect(verifyDodoWebhook(SECRET, BODY, rotated, NOW).type).toBe(
      "subscription.active"
    )
  })

  it("reads the body only once it is authentic, and refuses one that is no event", () => {
    for (const body of [
      "not json",
      "[]",
      JSON.stringify({ data: {} }),
      JSON.stringify({ type: "subscription.active", data: [] }),
      JSON.stringify({ type: "", data: {} }),
    ]) {
      const bytes = Buffer.from(body)
      expect(
        refusal(() => verifyDodoWebhook(SECRET, bytes, signed(bytes), NOW))
          .kind,
        body
      ).toBe("payload")
      // The same body unsigned is a signature refusal: nothing is read first.
      expect(
        refusal(() => verifyDodoWebhook(SECRET, bytes, signed(), NOW)).kind,
        body
      ).toBe("signature")
    }
  })

  it("keys a secret with or without its whsec_ label the same", () => {
    const bare = SECRET.slice("whsec_".length)
    expect(verifyDodoWebhook(bare, BODY, signed(), NOW).id).toBe("msg_2Kx7Y9q")
  })
})
