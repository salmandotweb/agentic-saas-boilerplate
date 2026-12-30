import { describe, expect, it } from "vitest"

import { isCallbackPath, isCredentialPath, scrubUrl } from "./scrub-url.js"

describe("scrubUrl", () => {
  it("keeps an ordinary path and its harmless query", () => {
    expect(
      scrubUrl(
        "/api/v1/workspaces/ws_1/projects?limit=50&include_archived=true"
      )
    ).toBe("/api/v1/workspaces/ws_1/projects?limit=50&include_archived=true")
  })

  it("redacts the invitation token on both routes that carry it", () => {
    expect(scrubUrl("/api/v1/invitations/one-time-token")).toBe(
      "/api/v1/invitations/[redacted]"
    )
    expect(scrubUrl("/api/v1/invitations/one-time-token/accept")).toBe(
      "/api/v1/invitations/[redacted]"
    )
    expect(
      scrubUrl("/api/v1/workspaces/ws_1/invitations/inv_1/resend?x=1")
    ).toBe("/api/v1/workspaces/ws_1/invitations/inv_1/resend?x=1")
  })

  it("redacts the token of the web's invitation landing page", () => {
    expect(scrubUrl("/invite/one-time-token")).toBe("/invite/[redacted]")
    expect(scrubUrl("/invite/one-time-token?_rsc=1a2b")).toBe(
      "/invite/[redacted]?_rsc=1a2b"
    )
    expect(scrubUrl("/invitations")).toBe("/invitations")
    expect(scrubUrl("/settings/members")).toBe("/settings/members")
  })

  it("redacts the invitation token carried back to it in next", () => {
    const token = "k3Jd8s0aQ1v7mZrT2pX9yB4nW6cE5fH0gL1iU8oR3tY"
    for (const [url, scrubbed] of [
      [
        `/sign-in?next=%2Finvite%2F${token}`,
        "/sign-in?next=%2Finvite%2F[redacted]",
      ],
      [
        `/sign-up?next=%2Finvite%2F${token}&_rsc=1a2b`,
        "/sign-up?next=%2Finvite%2F[redacted]&_rsc=1a2b",
      ],
      [`/sign-in?next=/invite/${token}`, "/sign-in?next=/invite/[redacted]"],
      [
        `/sign-in?next=https%3A%2F%2Fapp.example%2Finvite%2F${token}`,
        "/sign-in?next=https%3A%2F%2Fapp.example%2Finvite%2F[redacted]",
      ],
    ] as const) {
      expect(scrubUrl(url)).toBe(scrubbed)
      expect(scrubUrl(url)).not.toContain(token)
    }
  })

  it("scrubs the query of a URL carried in next", () => {
    expect(scrubUrl("/sign-in?next=%2Fverify%3Ftoken%3Dabc%26next%3D%2F")).toBe(
      "/sign-in?next=%2Fverify%3Ftoken%3D[redacted]%26next%3D%2F"
    )
  })

  it("leaves a harmless next exactly as it was sent", () => {
    for (const url of [
      "/sign-in?next=%2Fsettings%2Fmembers",
      "/sign-in?next=/projects?project=proj_1",
      "/sign-in?next=%2F%2Fevil.example",
      "/x?q=hello%20world&page=2",
    ]) {
      expect(scrubUrl(url)).toBe(url)
    }
  })

  it("redacts a URL nested past the depth it follows", () => {
    const nested = "/a?next=/b?next=/c?next=/d?next=/e"
    expect(scrubUrl(nested)).toBe("/a?next=/b?next=/c?next=/d?next=[redacted]")
    expect(() => scrubUrl(`/a${"?next=/a".repeat(5_000)}`)).not.toThrow()
  })

  it("redacts the credential path of an absolute URL", () => {
    expect(scrubUrl("https://app.example/invite/one-time-token?x=1")).toBe(
      "https://app.example/invite/[redacted]?x=1"
    )
  })

  it("keeps the provider segment but redacts its query credentials", () => {
    expect(
      scrubUrl("/api/v1/auth/oauth/github/callback?code=abc&state=xyz&next=/")
    ).toBe(
      "/api/v1/auth/oauth/github/callback?code=[redacted]&state=[redacted]&next=/"
    )
  })

  it("keeps the state filter a list endpoint is read for", () => {
    expect(scrubUrl("/api/v1/workspaces/ws_1/invitations?state=pending")).toBe(
      "/api/v1/workspaces/ws_1/invitations?state=pending"
    )
    // `code` is a credential only on a callback path, too.
    expect(
      scrubUrl("/api/v1/workspaces/ws_1/projects?state=archived&code=launch")
    ).toBe("/api/v1/workspaces/ws_1/projects?state=archived&code=launch")
  })

  it("redacts sensitive query names case-insensitively", () => {
    expect(scrubUrl("/x?ApiKey=live&Token=t&page=2")).toBe(
      "/x?ApiKey=[redacted]&Token=[redacted]&page=2"
    )
  })

  it("redacts the userinfo of an absolute URL", () => {
    expect(scrubUrl("postgres://acme:hunter2@db:5432/acme")).toBe(
      "postgres://[redacted]@db:5432/acme"
    )
  })

  it("does not throw on invalid percent encoding", () => {
    expect(scrubUrl("/api/v1/%E0%A4%A/projects?token=t")).toBe(
      "/api/v1/%E0%A4%A/projects?token=[redacted]"
    )
  })

  it("sees through an encoded credential path", () => {
    expect(scrubUrl("/api/v1/%69nvitations/one-time-token")).toBe(
      "/api/v1/invitations/[redacted]"
    )
  })
})

describe("isCredentialPath", () => {
  it("matches only the prefixes whose tail is the credential", () => {
    expect(isCredentialPath("/api/v1/invitations")).toBe(false)
    expect(isCredentialPath("/api/v1/invitations/abc/accept")).toBe(true)
    expect(isCredentialPath("/api/v1/workspaces/ws_1/invitations")).toBe(false)
    expect(isCredentialPath("/invite/abc")).toBe(true)
    expect(isCredentialPath("/invite")).toBe(false)
    expect(isCredentialPath("https://app.example/invite/abc")).toBe(true)
    expect(isCredentialPath("/api/v1/auth/oauth/github/callback")).toBe(false)
  })
})

describe("isCallbackPath", () => {
  it("matches a provider callback and nothing that merely filters", () => {
    expect(isCallbackPath("/api/v1/auth/oauth/github/callback")).toBe(true)
    expect(isCallbackPath("/api/v1/auth/oauth/google/callback/")).toBe(true)
    expect(isCallbackPath("/api/v1/workspaces/ws_1/projects")).toBe(false)
  })
})
