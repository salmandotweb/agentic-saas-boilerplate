import { ConfigModule, ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"

import { outboundHttpConfig } from "../common/http/outbound-http.config.js"

import { validateEnv } from "./env.js"

const base = {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://localhost/acme",
}

/** A production environment that boots: what the deployment runbook sets. */
const production = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://acme_runtime:secret@db.internal:5432/acme",
  RESEND_API_KEY: "re_live_key",
  APP_ENCRYPTION_KEY: `k1:${Buffer.alloc(32, 7).toString("base64")}`,
  CORS_ORIGIN: "https://app.example.com",
  TRUSTED_PROXY_HOPS: "1",
  APP_URL: "https://app.example.com",
  API_URL: "https://app.example.com",
}

describe("public origins and proxy hops", () => {
  it.each(["development", "test"])(
    "stand in a local checkout's when NODE_ENV=%s sets none",
    (NODE_ENV) => {
      expect(validateEnv({ ...base, NODE_ENV })).toMatchObject({
        CORS_ORIGIN: "http://localhost:3000",
        TRUSTED_PROXY_HOPS: 0,
        APP_URL: "http://localhost:3000",
        API_URL: "http://localhost:4000",
      })
    }
  )

  it("boots in production on what the deployment set", () => {
    expect(validateEnv(production)).toMatchObject({
      CORS_ORIGIN: "https://app.example.com",
      TRUSTED_PROXY_HOPS: 1,
      APP_URL: "https://app.example.com",
      API_URL: "https://app.example.com",
    })
  })

  it.each(["CORS_ORIGIN", "TRUSTED_PROXY_HOPS", "APP_URL", "API_URL"])(
    "refuses production without %s, unset or blank, rather than fall back to localhost",
    (name) => {
      const required = `${name} is required when NODE_ENV=production`
      expect(() => validateEnv({ ...production, [name]: undefined })).toThrow(
        required
      )
      expect(() => validateEnv({ ...production, [name]: "" })).toThrow(required)
    }
  )

  it("names every one that is missing in a single refusal", () => {
    const { CORS_ORIGIN, TRUSTED_PROXY_HOPS, APP_URL, API_URL, ...rest } =
      production
    const refusal = () => validateEnv(rest)

    for (const name of Object.keys({
      CORS_ORIGIN,
      TRUSTED_PROXY_HOPS,
      APP_URL,
      API_URL,
    })) {
      expect(refusal).toThrow(`${name} is required when NODE_ENV=production`)
    }
  })

  it("takes TRUSTED_PROXY_HOPS=0 in production as an answer, not as unset", () => {
    expect(
      validateEnv({ ...production, TRUSTED_PROXY_HOPS: "0" }).TRUSTED_PROXY_HOPS
    ).toBe(0)
  })
})

describe("where the session cookie can reach, in production", () => {
  const split = {
    ...production,
    APP_URL: "https://app.example.com",
    CORS_ORIGIN: "https://app.example.com",
    API_URL: "https://api.example.com",
  }

  it("boots behind the web app's proxy: one origin, a host-only cookie", () => {
    expect(validateEnv(production).SESSION_COOKIE_DOMAIN).toBeUndefined()
  })

  it("refuses an API on another host with no shared cookie domain, and says what to set", () => {
    const refusal = () => validateEnv(split)

    expect(refusal).toThrow(
      "API_URL and APP_URL name different hosts and SESSION_COOKIE_DOMAIN is unset"
    )
    expect(refusal).toThrow("set API_URL to the same origin as APP_URL")
    expect(refusal).toThrow("set SESSION_COOKIE_DOMAIN to the parent domain")
  })

  it("refuses two platform-generated hosts the same way", () => {
    expect(() =>
      validateEnv({
        ...production,
        APP_URL: "https://web-production-1a2b.up.railway.app",
        CORS_ORIGIN: "https://web-production-1a2b.up.railway.app",
        API_URL: "https://api-production-3c4d.up.railway.app",
      })
    ).toThrow("API_URL and APP_URL name different hosts")
  })

  it("boots with the API on its own subdomain once the parent domain is shared", () => {
    expect(
      validateEnv({ ...split, SESSION_COOKIE_DOMAIN: ".example.com" })
    ).toMatchObject({
      API_URL: "https://api.example.com",
      SESSION_COOKIE_DOMAIN: ".example.com",
    })
  })

  it("treats one host on two ports as one host: cookies ignore the port", () => {
    expect(() =>
      validateEnv({ ...production, API_URL: "https://app.example.com:8443" })
    ).not.toThrow()
  })

  it.each([".other.com", ".api.example.com", "ample.com"])(
    "refuses the cookie domain %j, which does not hold both hosts",
    (SESSION_COOKIE_DOMAIN) => {
      expect(() => validateEnv({ ...split, SESSION_COOKIE_DOMAIN })).toThrow(
        "SESSION_COOKIE_DOMAIN must be a parent domain of both API_URL and APP_URL"
      )
    }
  )

  it.each([
    "https://other.example.com",
    "https://app.example.com/",
    "http://app.example.com",
  ])("refuses CORS_ORIGIN=%j, which is not APP_URL's origin", (CORS_ORIGIN) => {
    expect(() => validateEnv({ ...production, CORS_ORIGIN })).toThrow(
      "CORS_ORIGIN must list APP_URL's origin exactly"
    )
  })

  it("accepts APP_URL's origin among several, spaces and all", () => {
    expect(() =>
      validateEnv({
        ...production,
        CORS_ORIGIN: "https://admin.example.com, https://app.example.com",
      })
    ).not.toThrow()
  })

  it("leaves development and test alone: localhost's two ports are one host", () => {
    expect(() =>
      validateEnv({
        ...base,
        APP_URL: "http://localhost:3000",
        API_URL: "http://127.0.0.1:4000",
        CORS_ORIGIN: "http://elsewhere.test",
      })
    ).not.toThrow()
  })
})

describe("model provider environment", () => {
  afterEach(() => vi.unstubAllEnvs())

  it("returns the validated provider list ahead of raw process environment", async () => {
    vi.stubEnv("MODEL_PROVIDERS_CONFIGURED", "anthropic,openai")
    const fixture = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          ignoreEnvFile: true,
          validate: (values) => validateEnv({ ...values, ...base }),
        }),
      ],
    }).compile()
    try {
      expect(
        fixture.get(ConfigService).get("MODEL_PROVIDERS_CONFIGURED")
      ).toEqual(["anthropic", "openai"])
    } finally {
      await fixture.close()
    }
  })

  it("defaults to no configured providers and a two-minute deadline", () => {
    const config = validateEnv(base)

    expect(config.MODEL_PROVIDERS_CONFIGURED).toEqual([])
    expect(config.AI_PROVIDER_TIMEOUT_MS).toBe(120000)
  })

  it("accepts a trimmed provider list without provisioning keys to the API", () => {
    const config = validateEnv({
      ...base,
      MODEL_PROVIDERS_CONFIGURED: " anthropic, openai ",
      AI_PROVIDER_TIMEOUT_MS: "90000",
    })

    expect(config.MODEL_PROVIDERS_CONFIGURED).toEqual(["anthropic", "openai"])
    expect(config.AI_PROVIDER_TIMEOUT_MS).toBe(90000)
    expect(config.ANTHROPIC_API_KEY).toBeUndefined()
    expect(config.OPENAI_API_KEY).toBeUndefined()
  })

  it.each(["", "   "])("treats %j as an empty provider list", (value) => {
    expect(
      validateEnv({ ...base, MODEL_PROVIDERS_CONFIGURED: value })
        .MODEL_PROVIDERS_CONFIGURED
    ).toEqual([])
  })

  it.each(["google", "anthropic,", "ANTHROPIC", "anthropic,,openai"])(
    "refuses an invalid provider list %j",
    (value) => {
      expect(() =>
        validateEnv({ ...base, MODEL_PROVIDERS_CONFIGURED: value })
      ).toThrow("MODEL_PROVIDERS_CONFIGURED")
    }
  )

  it("accepts the whole-stream ceiling as the largest silence budget", () => {
    expect(
      validateEnv({
        ...base,
        AI_PROVIDER_TIMEOUT_MS: String(outboundHttpConfig.streamMaxTimeoutMs),
      }).AI_PROVIDER_TIMEOUT_MS
    ).toBe(outboundHttpConfig.streamMaxTimeoutMs)
  })

  it.each([
    "0",
    "-1",
    "1.5",
    "not-a-number",
    String(outboundHttpConfig.streamMaxTimeoutMs + 1),
    "2147483648",
  ])("refuses an invalid provider deadline %j", (value) => {
    expect(() =>
      validateEnv({ ...base, AI_PROVIDER_TIMEOUT_MS: value })
    ).toThrow("AI_PROVIDER_TIMEOUT_MS")
  })
})

describe("billing environment", () => {
  const dodo = {
    DODO_PAYMENTS_API_KEY: "dodo_test_key",
    DODO_PAYMENTS_WEBHOOK_SECRET: `whsec_${Buffer.alloc(32, 1).toString("base64")}`,
    DODO_PAYMENTS_API_URL: "https://test.dodopayments.com",
    DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID: "pdt_monthly",
    DODO_PAYMENTS_PRO_ANNUAL_PRODUCT_ID: "pdt_annual",
  }

  it("leaves billing unconfigured with none of the five, and boots", () => {
    const config = validateEnv(base)
    expect(config.DODO_PAYMENTS_API_KEY).toBeUndefined()
    expect(config.DODO_PAYMENTS_API_URL).toBeUndefined()
  })

  it("accepts all five together, blank placeholders counting as unset", () => {
    expect(validateEnv({ ...base, ...dodo })).toMatchObject(dodo)
    expect(
      validateEnv({
        ...base,
        ...Object.fromEntries(Object.keys(dodo).map((key) => [key, ""])),
      }).DODO_PAYMENTS_API_KEY
    ).toBeUndefined()
  })

  it.each(Object.keys(dodo))("refuses the other four without %s", (key) => {
    expect(() => validateEnv({ ...base, ...dodo, [key]: undefined })).toThrow(
      "Set all five DODO_PAYMENTS_* variables together"
    )
  })

  it("refuses an origin that is not the provider's test or live one", () => {
    expect(() =>
      validateEnv({
        ...base,
        ...dodo,
        DODO_PAYMENTS_API_URL: "https://dodopayments.example.com",
      })
    ).toThrow("DODO_PAYMENTS_API_URL")
  })

  it("refuses one product for both intervals, and a product id that is not one", () => {
    expect(() =>
      validateEnv({
        ...base,
        ...dodo,
        DODO_PAYMENTS_PRO_ANNUAL_PRODUCT_ID: "pdt_monthly",
      })
    ).toThrow("must be two products")
    expect(() =>
      validateEnv({
        ...base,
        ...dodo,
        DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID: "pdt/../monthly",
      })
    ).toThrow("DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID")
  })

  it("refuses a webhook secret that is no signing secret", () => {
    expect(() =>
      validateEnv({
        ...base,
        ...dodo,
        DODO_PAYMENTS_WEBHOOK_SECRET: "whsec_ not base64",
      })
    ).toThrow("DODO_PAYMENTS_WEBHOOK_SECRET")
  })
})
