// First, as Next's own server imports it: it puts `AsyncLocalStorage` on the
// global, which the handlers below report through from Next 16.5 on.
import "next/dist/server/node-environment-baseline"

import {
  createHTMLErrorHandler,
  createReactServerErrorHandler,
  type DigestedError,
} from "next/dist/server/app-render/create-error-handler"
import { describe, expect, it } from "vitest"

import { ApiError } from "./api"
import { carryRefusal, failureOf } from "./failure"

/**
 * What a boundary shows of a failure (scope 08's "Skeletons, error
 * boundaries, 404, 403" row): the reference to quote, and for a `403` the
 * API's sentence, which names the role — including a `403` a Server
 * Component's read met, which Next hands to `error.tsx` stripped to its
 * digest. That trip runs through Next's own server error handlers here, the
 * ones that decide the digest a production boundary receives, so the day
 * Next stops keeping a digest the error carries, this fails.
 */

const SENTENCE = "Only admins and the owner can do this. You're a viewer."

/**
 * A Server Component's error as its `error.tsx` receives it in production:
 * the payload's digest from Next's handler for Server Components, the same
 * digest from its handler for the page's HTML, and in the browser a bare
 * `Error` carrying that digest and nothing else of the original.
 */
function asDelivered(thrown: unknown): Error & { digest: string } {
  const serverErrors = new Map<string, DigestedError>()
  const digest = createReactServerErrorHandler(
    false,
    false,
    serverErrors,
    () => {}
  )(thrown)
  const html = createHTMLErrorHandler(
    false,
    false,
    // Not a client-side-rendering bailout: an ordinary server render.
    false,
    serverErrors,
    [],
    () => {}
  )(Object.assign(new Error("Server Components render failed."), { digest }))
  expect(html).toBe(digest)
  return Object.assign(
    new Error(
      "An error occurred in the Server Components render. The specific message is omitted in production builds to avoid leaking sensitive details."
    ),
    { digest: digest! }
  )
}

describe("failureOf", () => {
  it("quotes the API's request id for an ApiError the browser caught", () => {
    expect(
      failureOf(new ApiError(503, "upstream_unavailable", "Down.", "req_503"))
    ).toEqual({ reference: "req_503", refusal: null })
  })

  it("reads a browser-side 403 as its sentence, which names the role", () => {
    expect(
      failureOf(new ApiError(403, "forbidden", SENTENCE, "req_403"))
    ).toEqual({ reference: "req_403", refusal: SENTENCE })
  })

  it("quotes the digest of any other failure a Server Component threw", () => {
    const delivered = asDelivered(new Error("fetch failed"))

    expect(failureOf(delivered)).toEqual({
      reference: delivered.digest,
      refusal: null,
    })
  })

  it("keeps a digest that only looks like a carried refusal as a plain reference", () => {
    const digest = "ACME_REFUSAL;only-one-part"
    expect(failureOf(Object.assign(new Error("x"), { digest }))).toEqual({
      reference: digest,
      refusal: null,
    })
  })
})

describe("a 403 a Server Component's read met (carryRefusal)", () => {
  it("reaches the boundary naming the role, with the API's request id to quote", () => {
    const refused = carryRefusal(
      new ApiError(403, "forbidden", SENTENCE, "req_403")
    )

    expect(failureOf(asDelivered(refused))).toEqual({
      reference: "req_403",
      refusal: SENTENCE,
    })
  })

  it("stays the ApiError it was for a reader on the server", () => {
    const error = new ApiError(403, "forbidden", SENTENCE, "req_403")
    const refused = carryRefusal(error)

    expect(refused).toBe(error)
    expect(failureOf(refused)).toEqual({
      reference: "req_403",
      refusal: SENTENCE,
    })
  })

  it("still has a reference to quote when the API sent no request id", () => {
    const refused = carryRefusal(new ApiError(403, "forbidden", SENTENCE))

    const failure = failureOf(asDelivered(refused))
    expect(failure.refusal).toBe(SENTENCE)
    expect(failure.reference).toMatch(/^[0-9a-f-]{36}$/)
    // The server's error line logs the digest, so the reference finds it.
    expect(refused.digest).toContain(failure.reference)
  })
})
