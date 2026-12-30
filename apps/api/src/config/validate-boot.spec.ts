import {
  isLoopbackOrigin,
  placeholderMailNotice,
  validateBoot,
} from "./validate-boot.js"

const placeholder = {
  fromAddress: "Acme <no-reply@acme.test>",
  supportEmail: "support@acme.test",
}

const real = {
  fromAddress: "Acme <no-reply@mail.acme.io>",
  supportEmail: "support@acme.io",
}

/** A deployment the internet can reach. */
const production = {
  NODE_ENV: "production",
  DATABASE_URL: "postgresql://acme_runtime:secret@db.internal:5432/acme",
  RESEND_API_KEY: "re_live_key",
  APP_ENCRYPTION_KEY: `k1:${Buffer.alloc(32, 7).toString("base64")}`,
  CORS_ORIGIN: "https://app.acme.io",
  TRUSTED_PROXY_HOPS: "1",
  APP_URL: "https://app.acme.io",
  API_URL: "https://app.acme.io",
}

/**
 * The production images started on the machine itself, as the Compose file
 * and CI's image job start them: plain http, one loopback origin for the web
 * app and the API behind it, a host-only cookie, a stand-in mail key.
 */
function rehearsalAt(origin: string) {
  return {
    ...production,
    RESEND_API_KEY: "re_placeholder",
    CORS_ORIGIN: origin,
    APP_URL: origin,
    API_URL: origin,
  }
}

describe("isLoopbackOrigin", () => {
  it.each([
    "http://localhost:3000",
    "http://LOCALHOST",
    "http://127.0.0.1:3000",
    "http://[::1]:3000",
    "https://localhost",
  ])("takes %s as this machine", (origin) => {
    expect(isLoopbackOrigin(origin)).toBe(true)
  })

  it.each([
    "https://app.acme.io",
    "http://localhost.acme.io",
    "http://app.localhost:3000",
    "http://127.0.0.2:3000",
    "http://10.0.0.5:3000",
    "http://0.0.0.0:3000",
    "not a url",
    "",
    undefined,
    3000,
  ])("takes %j as somewhere else", (origin) => {
    expect(isLoopbackOrigin(origin)).toBe(false)
  })
})

describe("validateBoot", () => {
  it.each(["development", "test"])(
    "boots NODE_ENV=%s on the placeholder addresses a fresh checkout has",
    (NODE_ENV) => {
      expect(
        validateBoot(
          { NODE_ENV, DATABASE_URL: "postgresql://localhost/acme" },
          placeholder
        ).NODE_ENV
      ).toBe(NODE_ENV)
    }
  )

  it.each([
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "http://[::1]:3000",
  ])("boots a production rehearsal at %s on the placeholders", (origin) => {
    expect(validateBoot(rehearsalAt(origin), placeholder)).toMatchObject({
      NODE_ENV: "production",
      APP_URL: origin,
      API_URL: origin,
      CORS_ORIGIN: origin,
      TRUSTED_PROXY_HOPS: 1,
    })
  })

  it("boots a public deployment once both addresses are on a real domain", () => {
    expect(validateBoot(production, real).APP_URL).toBe("https://app.acme.io")
  })

  it("refuses a public deployment on a placeholder, naming the two files to edit", () => {
    const refusal = () => validateBoot(production, placeholder)

    expect(refusal).toThrow("apps/api/src/modules/mail/mail.config.ts")
    expect(refusal).toThrow("packages/shared/src/constants/app.ts")
    expect(refusal).toThrow('the sender is "Acme <no-reply@acme.test>"')
    expect(refusal).toThrow('the support address is "support@acme.test"')
  })

  it("refuses a public deployment when only one of the two is a placeholder", () => {
    expect(() =>
      validateBoot(production, { ...real, supportEmail: "support@acme.test" })
    ).toThrow('the support address is "support@acme.test"')
    expect(() =>
      validateBoot(production, {
        ...real,
        fromAddress: "no-reply@acme.example",
      })
    ).toThrow('the sender is "no-reply@acme.example"')
  })

  it("reports a bad environment and the placeholder in one refusal", () => {
    const { RESEND_API_KEY: _, ...withoutResend } = production
    const refusal = () => validateBoot(withoutResend, placeholder)

    expect(refusal).toThrow(
      "RESEND_API_KEY is required when NODE_ENV=production"
    )
    expect(refusal).toThrow("Account mail cannot go out under a placeholder")
  })

  it("holds production with no APP_URL at all to the public rule", () => {
    const { APP_URL: _, ...withoutAppUrl } = production
    const refusal = () => validateBoot(withoutAppUrl, placeholder)

    expect(refusal).toThrow("APP_URL is required when NODE_ENV=production")
    expect(refusal).toThrow("Account mail cannot go out under a placeholder")
  })

  it("reports a bad rehearsal environment without the placeholder", () => {
    const { RESEND_API_KEY: _, ...withoutResend } = rehearsalAt(
      "http://localhost:3000"
    )
    const refusal = () => validateBoot(withoutResend, placeholder)

    expect(refusal).toThrow(
      "RESEND_API_KEY is required when NODE_ENV=production"
    )
    expect(refusal).not.toThrow("placeholder address")
  })

  it("reports a bad environment alone as validateEnv does", () => {
    expect(() => validateBoot({ NODE_ENV: "test" }, placeholder)).toThrow(
      /^Invalid environment variables:\n/
    )
  })
})

describe("placeholderMailNotice", () => {
  const rehearsal = {
    NODE_ENV: "production",
    APP_URL: "http://localhost:3000",
  } as const

  it("names both addresses and both files for a rehearsal on placeholders", () => {
    expect(placeholderMailNotice(rehearsal, placeholder)).toEqual({
      fields: {
        from_address: "Acme <no-reply@acme.test>",
        support_email: "support@acme.test",
        set_in: [
          "apps/api/src/modules/mail/mail.config.ts",
          "packages/shared/src/constants/app.ts",
        ],
      },
      message: expect.stringContaining("before real customers"),
    })
  })

  it("says nothing once the addresses are real", () => {
    expect(placeholderMailNotice(rehearsal, real)).toBeNull()
  })

  it.each(["development", "test"] as const)(
    "says nothing when NODE_ENV=%s, where placeholders are how a checkout runs",
    (NODE_ENV) => {
      expect(
        placeholderMailNotice({ ...rehearsal, NODE_ENV }, placeholder)
      ).toBeNull()
    }
  )

  it("says nothing for a public deployment, which never boots on them", () => {
    expect(
      placeholderMailNotice(
        { NODE_ENV: "production", APP_URL: "https://app.acme.io" },
        placeholder
      )
    ).toBeNull()
  })
})
