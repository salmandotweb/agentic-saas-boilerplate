import { beforeEach, describe, expect, it, vi } from "vitest"

import { sessionFixture } from "@/features/auth/fixtures"

import { ApiError } from "./api"
import { failureOf } from "./failure"

/**
 * The `(app)` gate (architecture 05 § Invariants: an `(app)` route never
 * renders without a live session). The request and the API are stubbed at
 * their boundary — `next/headers` and `apiData` — and `redirect` throws as
 * Next's does, so what is asserted is the gate's decision.
 */

const request = vi.hoisted(() => ({
  cookie: undefined as string | undefined,
  path: null as string | null,
}))
const apiData = vi.hoisted(() => vi.fn())

vi.mock("server-only", () => ({}))
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  // Per-request memoisation is React's; each test is its own request here.
  cache: <T>(fn: T) => fn,
}))
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "acme_session" && request.cookie !== undefined
        ? { name, value: request.cookie }
        : undefined,
  }),
  headers: async () => ({
    get: (name: string) => (name === "x-pathname" ? request.path : null),
  }),
}))
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Redirected(to)
  },
}))
vi.mock("./api", async (original) => ({
  ...(await original<typeof import("./api")>()),
  apiData,
}))

class Redirected extends Error {
  constructor(readonly to: string) {
    super(`redirect ${to}`)
  }
}

const {
  hasLiveSession,
  holdsEndedSession,
  readSession,
  requireSession,
  withSession,
} = await import("./session")

beforeEach(() => {
  request.cookie = undefined
  request.path = null
  apiData.mockReset()
})

describe("requireSession", () => {
  it("returns the envelope for a live session, forwarding only its cookie", async () => {
    request.cookie = "opaque"
    apiData.mockResolvedValue(sessionFixture)

    await expect(requireSession()).resolves.toBe(sessionFixture)
    expect(apiData).toHaveBeenCalledWith("/auth/me", {
      headers: { cookie: "acme_session=opaque" },
    })
  })

  it("sends a revoked or expired session to sign-in, back to this path, saying it ended", async () => {
    request.cookie = "revoked"
    request.path = "/settings/members"
    apiData.mockRejectedValue(
      new ApiError(401, "unauthenticated", "Sign in to continue.")
    )

    await expect(requireSession()).rejects.toMatchObject({
      to: "/sign-in?next=%2Fsettings%2Fmembers&left=ended",
    })
  })

  it("asks the API nothing when there is no cookie, and gives no reason", async () => {
    request.path = "/ai"

    await expect(requireSession()).rejects.toMatchObject({
      to: "/sign-in?next=%2Fai",
    })
    expect(apiData).not.toHaveBeenCalled()
  })

  it("never carries an unsafe path into next", async () => {
    request.path = "//evil.example"

    await expect(requireSession()).rejects.toMatchObject({ to: "/sign-in" })
  })

  it("lets an API outage reach the error boundary rather than signing out", async () => {
    request.cookie = "opaque"
    apiData.mockRejectedValue(new ApiError(503, "upstream_unavailable", "Down"))

    await expect(requireSession()).rejects.toBeInstanceOf(ApiError)
  })
})

describe("readSession and hasLiveSession", () => {
  it("read a dead session as none, and an outage as signed out on the auth pages", async () => {
    request.cookie = "revoked"
    apiData.mockRejectedValueOnce(new ApiError(401, "unauthenticated", "No"))
    await expect(readSession()).resolves.toBeNull()

    apiData.mockRejectedValueOnce(
      new ApiError(503, "upstream_unavailable", "Down")
    )
    await expect(hasLiveSession()).resolves.toBe(false)

    apiData.mockResolvedValueOnce(sessionFixture)
    await expect(hasLiveSession()).resolves.toBe(true)
  })
})

describe("holdsEndedSession", () => {
  it("is so for a cookie the API refuses", async () => {
    request.cookie = "revoked"
    apiData.mockRejectedValue(new ApiError(401, "unauthenticated", "No"))

    await expect(holdsEndedSession()).resolves.toBe(true)
  })

  it("is not so with no cookie, a live session, or an API that cannot say", async () => {
    await expect(holdsEndedSession()).resolves.toBe(false)
    expect(apiData).not.toHaveBeenCalled()

    request.cookie = "opaque"
    apiData.mockResolvedValueOnce(sessionFixture)
    await expect(holdsEndedSession()).resolves.toBe(false)

    apiData.mockRejectedValueOnce(
      new ApiError(503, "upstream_unavailable", "Down")
    )
    await expect(holdsEndedSession()).resolves.toBe(false)
  })
})

describe("withSession", () => {
  it("sends a session that ended mid-visit to sign-in", async () => {
    request.cookie = "opaque"
    request.path = "/projects"

    await expect(
      withSession(async () => {
        throw new ApiError(401, "unauthenticated", "Sign in to continue.")
      })
    ).rejects.toMatchObject({ to: "/sign-in?next=%2Fprojects&left=ended" })
  })

  it("gives no reason to a visitor with no cookie", async () => {
    request.path = "/projects"

    await expect(withSession(async () => "read")).rejects.toMatchObject({
      to: "/sign-in?next=%2Fprojects",
    })
  })

  it("hands the read the cookie, and passes any other failure on", async () => {
    request.cookie = "opaque"

    await expect(withSession(async (init) => init)).resolves.toEqual({
      headers: { cookie: "acme_session=opaque" },
    })
    const notFound = new ApiError(404, "not_found", "Gone")
    await expect(
      withSession(async () => {
        throw notFound
      })
    ).rejects.toBe(notFound)
  })

  it("carries a 403's sentence and request id to the route's boundary", async () => {
    request.cookie = "opaque"
    const sentence = "Only admins and the owner can do this. You're a viewer."
    const refused = new ApiError(403, "forbidden", sentence, "req_403")

    const thrown: unknown = await withSession(async () => {
      throw refused
    }).catch((error: unknown) => error)

    // Still the ApiError on the server; the digest is what Next hands on.
    expect(thrown).toBe(refused)
    const digest = (thrown as { digest?: unknown }).digest
    expect(typeof digest).toBe("string")
    expect(failureOf(Object.assign(new Error("stripped"), { digest }))).toEqual(
      { reference: "req_403", refusal: sentence }
    )
  })
})
