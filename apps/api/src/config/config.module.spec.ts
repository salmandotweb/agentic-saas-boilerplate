import { Logger } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"

import { mailIdentityProblem } from "../modules/mail/core/sender.js"

import type { Env } from "./env.js"
import { builtMailIdentity } from "./validate-boot.js"

/**
 * The module as a process loads it: `forRoot` validates when the file is
 * imported, from the process environment, with this build's own mail
 * addresses. The template ships placeholders and a product replaces them, so
 * each case states what must hold on either side of that edit.
 */
const onPlaceholders = mailIdentityProblem(builtMailIdentity) !== null

const production = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://acme_runtime:secret@db.internal:5432/acme",
  RESEND_API_KEY: "re_placeholder",
  APP_ENCRYPTION_KEY: `k1:${Buffer.alloc(32, 7).toString("base64")}`,
  TRUSTED_PROXY_HOPS: "1",
  // A developer's own `.env` must not decide these cases.
  SESSION_COOKIE_DOMAIN: "",
}

function origins(origin: string) {
  return { CORS_ORIGIN: origin, APP_URL: origin, API_URL: origin }
}

async function boot(env: Record<string, string>) {
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value)
  vi.resetModules()
  const { ConfigModule } = await import("./config.module.js")
  const fixture = await Test.createTestingModule({
    imports: [ConfigModule],
  }).compile()
  await fixture.init()
  return fixture
}

describe("ConfigModule at boot", () => {
  let logged: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    logged = vi.spyOn(Logger.prototype, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it("boots the production images' rehearsal on loopback, as Compose and CI start them", async () => {
    const fixture = await boot({
      ...production,
      ...origins("http://localhost:3000"),
    })
    try {
      const config = fixture.get<ConfigService<Env, true>>(ConfigService)
      expect(config.get("APP_URL", { infer: true })).toBe(
        "http://localhost:3000"
      )
      expect(config.get("TRUSTED_PROXY_HOPS", { infer: true })).toBe(1)

      if (onPlaceholders) {
        expect(logged).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            from_address: builtMailIdentity.fromAddress,
            support_email: builtMailIdentity.supportEmail,
            set_in: [
              "apps/api/src/modules/mail/mail.config.ts",
              "packages/shared/src/constants/app.ts",
            ],
          }),
          expect.stringContaining("before real customers")
        )
      } else {
        expect(logged).not.toHaveBeenCalled()
      }
    } finally {
      await fixture.close()
    }
  })

  it("holds a public production boot to mail addresses on a real domain", async () => {
    const env = { ...production, ...origins("https://app.acme.io") }

    if (onPlaceholders) {
      await expect(boot(env)).rejects.toThrow(
        "Account mail cannot go out under a placeholder address"
      )
      return
    }
    const fixture = await boot(env)
    try {
      expect(logged).not.toHaveBeenCalled()
    } finally {
      await fixture.close()
    }
  })

  it("says nothing in development, where the placeholders are how a checkout runs", async () => {
    const fixture = await boot({
      NODE_ENV: "development",
      DATABASE_URL: "postgresql://localhost/acme",
      SESSION_COOKIE_DOMAIN: "",
    })
    try {
      expect(logged).not.toHaveBeenCalled()
    } finally {
      await fixture.close()
    }
  })
})
