import { describe, expect, it } from "vitest"

import { contentSecurityPolicy, securityHeaders } from "./security-headers"

const production = { apiUrl: "https://api.acme.example/", development: false }
const development = { apiUrl: "http://localhost:4000", development: true }

function directives(policy: string): Map<string, string> {
  return new Map(
    policy.split("; ").map((directive) => {
      const [name = "", ...values] = directive.split(" ")
      return [name, values.join(" ")]
    })
  )
}

describe("contentSecurityPolicy (architecture 07)", () => {
  it("lets the browser talk to this origin and the API's alone", () => {
    const policy = directives(contentSecurityPolicy(production))
    expect(policy.get("connect-src")).toBe("'self' https://api.acme.example")
    expect(policy.get("default-src")).toBe("'self'")
  })

  it("forbids framing, plugins, a <base> and cross-origin form posts", () => {
    const policy = directives(contentSecurityPolicy(production))
    expect(policy.get("frame-ancestors")).toBe("'none'")
    expect(policy.get("object-src")).toBe("'none'")
    expect(policy.get("base-uri")).toBe("'self'")
    expect(policy.get("form-action")).toBe("'self'")
    expect(policy.has("upgrade-insecure-requests")).toBe(true)
  })

  it("allows eval and the dev server's socket in development only", () => {
    expect(
      directives(contentSecurityPolicy(production)).get("script-src")
    ).toBe("'self' 'unsafe-inline'")
    const dev = directives(contentSecurityPolicy(development))
    expect(dev.get("script-src")).toBe("'self' 'unsafe-inline' 'unsafe-eval'")
    expect(dev.get("connect-src")).toBe("'self' http://localhost:4000 ws:")
    expect(dev.has("upgrade-insecure-requests")).toBe(false)
  })
})

describe("securityHeaders", () => {
  it("sends HSTS once deployed, and never on a local HTTP origin", () => {
    const keys = (headers: { key: string }[]) => headers.map(({ key }) => key)
    expect(keys(securityHeaders(production))).toContain(
      "Strict-Transport-Security"
    )
    expect(keys(securityHeaders(development))).not.toContain(
      "Strict-Transport-Security"
    )
    for (const key of [
      "Content-Security-Policy",
      "X-Content-Type-Options",
      "Referrer-Policy",
      "X-Frame-Options",
      "Permissions-Policy",
      "Cross-Origin-Opener-Policy",
    ]) {
      expect(keys(securityHeaders(development))).toContain(key)
    }
  })
})
