import { cookieOptions, cookieSettingsFor } from "./cookies.js"

describe("cookieSettingsFor", () => {
  it("marks the cookie secure only over https", () => {
    expect(cookieSettingsFor("https://api.acme.dev", undefined).secure).toBe(
      true
    )
    expect(cookieSettingsFor("http://localhost:4000", undefined).secure).toBe(
      false
    )
  })

  it("carries the configured domain through", () => {
    expect(cookieSettingsFor("https://api.acme.dev", ".acme.dev").domain).toBe(
      ".acme.dev"
    )
  })
})

describe("cookieOptions", () => {
  const secure = { domain: ".acme.dev", secure: true }
  const local = { domain: undefined, secure: false }

  it("is always httpOnly, lax and rooted at /", () => {
    const options = cookieOptions(local)
    expect(options.httpOnly).toBe(true)
    expect(options.sameSite).toBe("lax")
    expect(options.path).toBe("/")
  })

  it("omits the domain entirely on localhost so the ports share the cookie", () => {
    expect("domain" in cookieOptions(local)).toBe(false)
    expect(cookieOptions(secure).domain).toBe(".acme.dev")
  })

  it("converts the max age to milliseconds", () => {
    expect(cookieOptions(local, 60).maxAge).toBe(60_000)
  })

  it("produces a session cookie when no max age is given", () => {
    expect("maxAge" in cookieOptions(local)).toBe(false)
  })

  it("clears with the same attributes it set with", () => {
    const set = cookieOptions(secure, 3600)
    const cleared = cookieOptions(secure)

    expect(cleared.httpOnly).toBe(set.httpOnly)
    expect(cleared.secure).toBe(set.secure)
    expect(cleared.sameSite).toBe(set.sameSite)
    expect(cleared.path).toBe(set.path)
    expect(cleared.domain).toBe(set.domain)
  })
})
