import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api"

const toast = vi.hoisted(() => ({ error: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const { makeQueryClient, toastFailure } = await import("./query-client")

beforeEach(() => {
  toast.error.mockReset()
})

describe("toastFailure", () => {
  it("names what failed, with the API's own sentence beneath", () => {
    toastFailure(
      "The workspace was not switched.",
      new ApiError(500, "internal", "Something went wrong on our side.")
    )

    expect(toast.error).toHaveBeenCalledWith(
      "The workspace was not switched.",
      { description: "Something went wrong on our side." }
    )
  })

  it("says the API could not be reached when no answer came back", () => {
    toastFailure("Sign-out failed.", new TypeError("Failed to fetch"))

    expect(toast.error).toHaveBeenCalledWith("Sign-out failed.", {
      description:
        "Acme could not be reached. Check your connection and try again.",
    })
  })

  it("leaves an ended session and a 429 to the central handler", () => {
    toastFailure("x", new ApiError(401, "unauthenticated", "Sign in."))
    toastFailure("x", new ApiError(429, "rate_limited", "Slow down."))

    expect(toast.error).not.toHaveBeenCalled()
  })
})

describe("a session that ended mid-visit", () => {
  const ended = new ApiError(401, "unauthenticated", "Sign in to continue.")
  const assign = vi.fn()

  beforeEach(() => {
    assign.mockReset()
    vi.stubGlobal("location", {
      pathname: "/projects",
      search: "?state=archived",
      assign,
    })
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  async function failWith(meta?: Record<string, unknown>) {
    const client = makeQueryClient()
    await client
      .getMutationCache()
      .build(client, {
        mutationFn: () => Promise.reject(ended),
        ...(meta ? { meta } : {}),
      })
      .execute(undefined)
      .catch(() => {})
  }

  it("goes to sign-in with the way back and the reason", async () => {
    await failWith()
    expect(assign).toHaveBeenCalledWith(
      "/sign-in?next=%2Fprojects%3Fstate%3Darchived&left=ended"
    )
  })

  it("stays put for a request that answers a 401 itself", async () => {
    await failWith({ skipAuthRedirect: true })
    expect(assign).not.toHaveBeenCalled()
  })
})

describe("the central 429 toast", () => {
  const limited = new ApiError(
    429,
    "rate_limited",
    "Too many failed sign-ins for this address. Try again in 12 minutes.",
    null,
    [],
    700
  )

  async function failWith(meta?: Record<string, unknown>) {
    const client = makeQueryClient()
    await client
      .getMutationCache()
      .build(client, {
        mutationFn: () => Promise.reject(limited),
        ...(meta ? { meta } : {}),
      })
      .execute(undefined)
      .catch(() => {})
  }

  it("says a 429 once, for a write whose form does not, with the wait in minutes", async () => {
    await failWith()
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(
      "Too many attempts. Try again in 12 minutes."
    )
  })

  it("leaves a 429 to a form that says it in place", async () => {
    await failWith({ skipRateLimitToast: true })
    expect(toast.error).not.toHaveBeenCalled()
  })
})
