import { Global, Logger, Module } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"

import { OutboundHttp } from "../../common/http/outbound-http.js"

import { MailWorkerModule } from "./mail-worker.module.js"
import {
  LogTransport,
  MAIL_TRANSPORT,
  type MailTransport,
  ResendTransport,
} from "./mail.transport.js"

/**
 * Which transport the worker delivers through, decided once from the
 * environment: Resend's, over the module's own `OutboundHttp`, when
 * `RESEND_API_KEY` is set, and the log transport otherwise — with links
 * only in development. The environment is stubbed at `ConfigService`.
 */

async function transportFor(env: Record<string, string | undefined>) {
  @Global()
  @Module({
    providers: [
      {
        provide: ConfigService,
        useValue: { get: (key: string) => env[key] },
      },
    ],
    exports: [ConfigService],
  })
  class StubConfig {}

  const module = await Test.createTestingModule({
    imports: [StubConfig, MailWorkerModule],
  }).compile()
  return {
    transport: module.get<MailTransport>(MAIL_TRANSPORT),
    http: module.get(OutboundHttp),
  }
}

const verifyEmail = {
  to: ["ada@example.com"],
  template: "verify-email" as const,
  props: { name: "Ada", token: "t0ken" },
  idempotencyKey: "verify-email/1",
}

beforeEach(() => {
  vi.spyOn(Logger.prototype, "log").mockImplementation(() => undefined)
  vi.spyOn(Logger.prototype, "warn").mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("MailWorkerModule", () => {
  it("delivers through Resend over the module's OutboundHttp when the key is set", async () => {
    const { transport, http } = await transportFor({
      NODE_ENV: "production",
      RESEND_API_KEY: "re_live",
      APP_URL: "https://acme.com",
    })
    const request = vi.spyOn(http, "request").mockResolvedValue({
      status: 200,
      headers: {},
      body: '{"id":"re-1"}',
      host: "api.resend.com",
      bytes: 13,
      durationMs: 5,
    })

    await transport.deliver(verifyEmail)

    expect(transport).toBeInstanceOf(ResendTransport)
    expect(request).toHaveBeenCalledWith(
      "https://api.resend.com/emails",
      expect.objectContaining({ method: "POST" })
    )
    const body = JSON.parse(request.mock.calls[0]?.[1]?.body ?? "{}") as {
      html: string
      text: string
    }
    expect(body.html).toContain('href="https://acme.com/verify?token=t0ken"')
    expect(body.text).toContain("https://acme.com/verify?token=t0ken")
  })

  it("logs the link instead of sending in development without the key", async () => {
    const log = vi.spyOn(Logger.prototype, "log")
    const { transport, http } = await transportFor({
      NODE_ENV: "development",
      APP_URL: "http://localhost:3000",
    })
    const request = vi.spyOn(http, "request")

    await transport.deliver(verifyEmail)

    expect(transport).toBeInstanceOf(LogTransport)
    expect(request).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({
        link: "http://localhost:3000/verify?token=t0ken",
      }),
      "mail logged, not sent"
    )
  })

  it("keeps the link out of the log anywhere but development", async () => {
    const log = vi.spyOn(Logger.prototype, "log")
    const { transport } = await transportFor({
      NODE_ENV: "test",
      APP_URL: "http://localhost:3000",
    })

    await transport.deliver(verifyEmail)

    expect(transport).toBeInstanceOf(LogTransport)
    expect(JSON.stringify(log.mock.calls)).not.toContain("t0ken")
  })
})
