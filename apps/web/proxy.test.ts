import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server"
import { NextRequest } from "next/server"
import { describe, expect, it } from "vitest"

import { config, proxy } from "./proxy"

const ORIGIN = "http://localhost:3000"

function run(path: string, cookie?: string) {
  return proxy(
    new NextRequest(`${ORIGIN}${path}`, {
      headers: cookie ? { cookie } : {},
    })
  )
}

describe("proxy", () => {
  it("sends a signed-out visit to an app route to sign-in, carrying the path", () => {
    // Scope 01's Web auth boundary row, verbatim.
    const response = run("/settings/members")
    expect(response.status).toBe(307)
    expect(response.headers.get("location")).toBe(
      `${ORIGIN}/sign-in?next=%2Fsettings%2Fmembers`
    )
  })

  it("gates the account's pages like any app route", () => {
    expect(run("/account/security").headers.get("location")).toBe(
      `${ORIGIN}/sign-in?next=%2Faccount%2Fsecurity`
    )
  })

  it("gates every app section and what is nested under it", () => {
    // A signed-out visit to any `(app)` path signs in first, even one no
    // page answers yet, so an unknown path never reveals what exists.
    for (const path of [
      "/ai",
      "/settings/billing",
      "/projects/proj_1",
      "/settings/nowhere",
    ]) {
      expect(run(path).headers.get("location"), path).toBe(
        `${ORIGIN}/sign-in?next=${encodeURIComponent(path)}`
      )
    }
  })

  it("keeps the query on the way back", () => {
    expect(run("/projects?project=proj_1").headers.get("location")).toBe(
      `${ORIGIN}/sign-in?next=%2Fprojects%3Fproject%3Dproj_1`
    )
  })

  it("does not count an empty cookie as a session", () => {
    expect(run("/dashboard", "acme_session=").status).toBe(307)
  })

  it("lets a request with a cookie through and records its path for the layout", () => {
    const response = run("/settings/members?tab=pending", "acme_session=opaque")
    expect(response.headers.get("location")).toBeNull()
    expect(response.headers.get("x-middleware-request-x-pathname")).toBe(
      "/settings/members?tab=pending"
    )
  })

  it("replaces a path header the browser sent", () => {
    const response = proxy(
      new NextRequest(`${ORIGIN}/projects`, {
        headers: {
          cookie: "acme_session=opaque",
          "x-pathname": "//evil.example",
        },
      })
    )
    expect(response.headers.get("x-middleware-request-x-pathname")).toBe(
      "/projects"
    )
  })

  it("leaves the public and the auth pages, and the gallery, alone, with or without a cookie", () => {
    for (const path of [
      "/",
      "/pricing",
      "/terms",
      "/privacy",
      "/design-system",
      "/sign-in?next=%2Fdashboard",
      "/sign-up",
      "/verify?token=t",
      "/reset",
      "/invite/one-time-token",
    ]) {
      for (const cookie of [undefined, "acme_session=opaque"]) {
        const response = run(path, cookie)
        expect(response.headers.get("location"), path).toBeNull()
        expect(response.headers.get("x-middleware-next"), path).toBe("1")
      }
    }
  })

  it("runs on every page route and skips the Next internals and files", () => {
    const matches = (url: string) =>
      unstable_doesMiddlewareMatch({ config, nextConfig: {}, url })
    expect(matches("/settings/members")).toBe(true)
    expect(matches("/dashboard")).toBe(true)
    expect(matches("/invite/one-time-token")).toBe(true)
    expect(matches("/_next/static/chunks/app.js")).toBe(false)
    expect(matches("/favicon.ico")).toBe(false)
    expect(matches("/api/v1/auth/me")).toBe(false)
  })
})
