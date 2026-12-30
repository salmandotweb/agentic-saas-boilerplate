import { Logger } from "@nestjs/common"

import {
  OutboundHttp,
  OutboundHttpError,
  type OutboundRequest,
  type OutboundResponse,
} from "../../common/http/outbound-http.js"

import { mailConfig } from "./mail.config.js"
import {
  LogTransport,
  MailDeliveryError,
  type OutboundEmail,
  ResendTransport,
} from "./mail.transport.js"

/**
 * Mail reaches Resend only through `OutboundHttp` (scope 10's Outbound HTTP
 * policy row). `ResendTransport` is given the client and posts through it;
 * the client is stubbed at that boundary, except where the real one proves
 * that an address it refuses stops the mail before a byte is sent. Name
 * resolution is mocked at its own boundary for that.
 */

const { lookup } = vi.hoisted(() => ({ lookup: vi.fn() }))
vi.mock("node:dns/promises", () => ({ lookup }))

const APP_URL = "https://acme.test"
const API_KEY = "re_test_key"

const verifyEmail: OutboundEmail = {
  to: ["ada@example.com"],
  template: "verify-email",
  props: { name: "Ada", token: "t0ken" },
  idempotencyKey: "verify-email/01990000-0000-7000-8000-000000000001",
}

const answered = (body: string): OutboundResponse => ({
  status: 200,
  headers: {},
  body,
  host: "api.resend.com",
  bytes: body.length,
  durationMs: 12,
})

function stubHttp() {
  const request =
    vi.fn<(url: string, init?: OutboundRequest) => Promise<OutboundResponse>>()
  request.mockResolvedValue(
    answered('{"id":"49a3999c-0ce1-4ea6-ab68-afcd6dc2e794"}')
  )
  return { http: { request } as unknown as OutboundHttp, request }
}

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error("expected the delivery to fail")
    },
    (error: unknown) => error as MailDeliveryError
  )

let log: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  lookup.mockReset()
  log = vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined)
  vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined)
  vi.spyOn(Logger.prototype, "debug").mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("ResendTransport", () => {
  it("posts the mail to Resend through OutboundHttp, keyed by its job", async () => {
    const { http, request } = stubHttp()

    await new ResendTransport(http, {
      apiKey: API_KEY,
      appUrl: APP_URL,
    }).deliver(verifyEmail)

    expect(request).toHaveBeenCalledTimes(1)
    const [url, init] = request.mock.calls[0] ?? []
    expect(url).toBe(mailConfig.resendEmailsUrl)
    expect(url).toBe("https://api.resend.com/emails")
    expect(init?.method).toBe("POST")
    expect(init?.headers).toEqual({
      authorization: `Bearer ${API_KEY}`,
      "content-type": "application/json",
      "idempotency-key": verifyEmail.idempotencyKey,
    })
    const sent = JSON.parse(init?.body ?? "{}") as Record<string, unknown>
    expect(Object.keys(sent)).toEqual([
      "from",
      "to",
      "subject",
      "html",
      "text",
      "reply_to",
    ])
    expect(sent).toMatchObject({
      from: mailConfig.fromAddress,
      to: ["ada@example.com"],
      subject: "Confirm your email address for Acme",
      reply_to: mailConfig.replyToAddress,
    })
  })

  it("sends both parts @acme/email renders, each carrying the mail's link", async () => {
    const { http, request } = stubHttp()

    await new ResendTransport(http, {
      apiKey: API_KEY,
      appUrl: `${APP_URL}/`,
    }).deliver(verifyEmail)

    const sent = JSON.parse(request.mock.calls[0]?.[1]?.body ?? "{}") as {
      html: string
      text: string
    }
    expect(sent.html).toMatch(/^<!DOCTYPE html/)
    expect(sent.html).toContain('href="https://acme.test/verify?token=t0ken"')
    expect(sent.text).toContain(
      "Confirm email address https://acme.test/verify?token=t0ken"
    )
    expect(sent.text).not.toContain("<")
  })

  it("logs Resend's id for a sent mail, never the address", async () => {
    const { http } = stubHttp()

    await new ResendTransport(http, {
      apiKey: API_KEY,
      appUrl: APP_URL,
    }).deliver(verifyEmail)

    expect(log).toHaveBeenCalledWith(
      {
        template: "verify-email",
        recipients: 1,
        resend_id: "49a3999c-0ce1-4ea6-ab68-afcd6dc2e794",
      },
      "mail sent"
    )
    expect(JSON.stringify(log.mock.calls)).not.toContain("ada@example.com")
  })

  it("sends no idempotency key it was not given", async () => {
    const { http, request } = stubHttp()

    await new ResendTransport(http, {
      apiKey: API_KEY,
      appUrl: APP_URL,
    }).deliver({ ...verifyEmail, idempotencyKey: undefined })

    expect(request.mock.calls[0]?.[1]?.headers).not.toHaveProperty(
      "idempotency-key"
    )
  })

  it.each([
    ["10.0.0.7", "private"],
    ["169.254.169.254", "the cloud metadata address"],
    ["127.0.0.1", "loopback"],
  ])(
    "stops the mail for good when Resend's name resolves to %s",
    async (address, reason) => {
      lookup.mockResolvedValue([{ address, family: 4 }])
      const transport = new ResendTransport(new OutboundHttp(), {
        apiKey: API_KEY,
        appUrl: APP_URL,
      })

      const error = await failure(transport.deliver(verifyEmail))

      expect(error).toBeInstanceOf(MailDeliveryError)
      expect(error.retryable).toBe(false)
      expect(error.message).toContain(reason)
      expect(lookup).toHaveBeenCalledWith("api.resend.com", { all: true })
    }
  )

  it("stops the mail for good on a redirect, which OutboundHttp never follows", async () => {
    const { http, request } = stubHttp()
    request.mockRejectedValue(
      new OutboundHttpError(
        "POST api.resend.com/emails is refused: it answered 307, and redirects are not followed",
        false,
        { status: 307 }
      )
    )

    const error = await failure(
      new ResendTransport(http, { apiKey: API_KEY, appUrl: APP_URL }).deliver(
        verifyEmail
      )
    )

    expect(error.retryable).toBe(false)
    expect(error.message).toContain("redirects are not followed")
  })

  it.each([
    [429, '{"name":"rate_limit_exceeded","message":"Too many requests"}', true],
    [500, '{"name":"application_error","message":"Oops"}', true],
    [409, '{"name":"concurrent_idempotent_requests","message":"Busy"}', true],
    [409, '{"name":"invalid_idempotent_request","message":"Reused"}', false],
    [401, '{"name":"missing_api_key","message":"Missing"}', false],
    [403, '{"name":"invalid_api_key","message":"Invalid"}', false],
  ])("reads a %i (%s) as retryable: %s", async (status, body, retryable) => {
    const { http, request } = stubHttp()
    request.mockRejectedValue(
      new OutboundHttpError(
        `POST api.resend.com/emails answered ${status}`,
        status === 429 || status >= 500,
        { status, body }
      )
    )

    const error = await failure(
      new ResendTransport(http, { apiKey: API_KEY, appUrl: APP_URL }).deliver(
        verifyEmail
      )
    )

    expect(error.retryable).toBe(retryable)
    expect(error.message).toContain((JSON.parse(body) as { name: string }).name)
  })

  it("retries a mail whose call timed out", async () => {
    const { http, request } = stubHttp()
    request.mockRejectedValue(
      new OutboundHttpError(
        "POST api.resend.com/emails failed: no complete answer within 10000 ms",
        true
      )
    )

    const error = await failure(
      new ResendTransport(http, { apiKey: API_KEY, appUrl: APP_URL }).deliver(
        verifyEmail
      )
    )

    expect(error.retryable).toBe(true)
    expect(error.retryAfterMs).toBeUndefined()
  })

  it("says how long to wait when Resend's circuit is open and nothing was sent", async () => {
    const { http, request } = stubHttp()
    request.mockRejectedValue(
      new OutboundHttpError(
        "POST api.resend.com/emails is not attempted: api.resend.com failed its last calls, so its circuit is open",
        true,
        { retryAfterMs: 21_000 }
      )
    )

    const error = await failure(
      new ResendTransport(http, { apiKey: API_KEY, appUrl: APP_URL }).deliver(
        verifyEmail
      )
    )

    expect(error.retryable).toBe(true)
    expect(error.retryAfterMs).toBe(21_000)
  })

  it("names Resend's error code, never its message, the address or the key", async () => {
    const { http, request } = stubHttp()
    request.mockRejectedValue(
      new OutboundHttpError("POST api.resend.com/emails answered 422", false, {
        status: 422,
        body: '{"name":"validation_error","message":"Invalid `to` field: ada@example.com"}',
      })
    )

    const error = await failure(
      new ResendTransport(http, { apiKey: API_KEY, appUrl: APP_URL }).deliver(
        verifyEmail
      )
    )

    expect(error.retryable).toBe(false)
    expect(error.message).toContain("validation_error")
    expect(error.message).not.toContain("ada@example.com")
    expect(error.message).not.toContain(API_KEY)
  })

  it("stops a mail it cannot render before any request", async () => {
    const { http, request } = stubHttp()

    const error = await failure(
      new ResendTransport(http, { apiKey: API_KEY, appUrl: APP_URL }).deliver({
        ...verifyEmail,
        props: { name: "Ada", secret: "s3cret-value" },
      })
    )

    expect(error).toBeInstanceOf(MailDeliveryError)
    expect(error.retryable).toBe(false)
    // The field it lacks, never a value it was given.
    expect(error.message).toContain("verify-email")
    expect(error.message).toContain("token")
    expect(error.message).not.toContain("s3cret-value")
    expect(request).not.toHaveBeenCalled()
  })
})

describe("LogTransport", () => {
  it("in development, logs the link with the masked recipient and sends nothing", async () => {
    await new LogTransport({ appUrl: APP_URL, showLinks: true }).deliver(
      verifyEmail
    )

    expect(log).toHaveBeenCalledWith(
      {
        template: "verify-email",
        to: ["a•••@example.com"],
        link: "https://acme.test/verify?token=t0ken",
      },
      "mail logged, not sent"
    )
    const logged = JSON.stringify(log.mock.calls)
    expect(logged).not.toContain("ada@example.com")
    // The line names the mail; it never holds what the mail says.
    expect(logged).not.toContain("<!DOCTYPE")
    expect(logged).not.toContain("Confirm email address")
  })

  it("elsewhere, logs neither the link nor the address", async () => {
    await new LogTransport({ appUrl: APP_URL, showLinks: false }).deliver(
      verifyEmail
    )

    expect(log).toHaveBeenCalledWith(
      { template: "verify-email", to: ["a•••@example.com"] },
      "mail logged, not sent"
    )
    const logged = JSON.stringify(log.mock.calls)
    expect(logged).not.toContain("t0ken")
    expect(logged).not.toContain("ada@example.com")
  })

  it("logs an invitation's accept link in development", async () => {
    await new LogTransport({ appUrl: APP_URL, showLinks: true }).deliver({
      to: ["grace@example.com"],
      template: "workspace-invitation",
      props: {
        workspaceName: "Acme",
        inviterName: "Ada",
        role: "viewer",
        acceptUrl: "https://acme.test/invite/inv-t0ken",
        expiresAt: "2026-10-02T09:30:00.000Z",
      },
    })

    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        link: "https://acme.test/invite/inv-t0ken",
      }),
      "mail logged, not sent"
    )
  })

  it("fails a mail it cannot render, as Resend's transport would", async () => {
    const error = await failure(
      new LogTransport({ appUrl: APP_URL, showLinks: true }).deliver({
        ...verifyEmail,
        props: {},
      })
    )

    expect(error.retryable).toBe(false)
  })
})
