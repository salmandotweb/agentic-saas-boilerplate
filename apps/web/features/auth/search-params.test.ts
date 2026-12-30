import { describe, expect, it } from "vitest"

import {
  sessionEndedNotice,
  signedOutNotice,
  singleParam,
} from "./search-params"

describe("singleParam", () => {
  it("takes the first value when a link repeats the parameter", () => {
    expect(singleParam(["first", "second"])).toBe("first")
  })

  it("reads a blank value as none", () => {
    expect(singleParam("")).toBeNull()
    expect(singleParam("   ")).toBeNull()
    expect(singleParam(undefined)).toBeNull()
  })

  it("trims what an email client padded", () => {
    expect(singleParam(" tok_abc ")).toBe("tok_abc")
  })
})

describe("signedOutNotice", () => {
  it("says why the account landed the browser on sign-in", () => {
    expect(signedOutNotice("deleted", "deleted")).toBe(
      "Your account was deleted."
    )
    expect(signedOutNotice("everywhere", "everywhere")).toBe(
      "You were signed out on every browser."
    )
  })

  it("says nothing for any other visit or a reason it does not know", () => {
    expect(signedOutNotice(undefined, null)).toBeNull()
    expect(signedOutNotice("", "")).toBeNull()
    expect(signedOutNotice("expired", "expired")).toBeNull()
    // A session that ended is `sessionEndedNotice`'s, whatever the mark.
    expect(signedOutNotice("ended", "ended")).toBeNull()
  })

  it("says nothing for a link the account did not send, whatever its query", () => {
    // No mark: a link to /sign-in?left=deleted from anywhere else.
    expect(signedOutNotice("deleted", null)).toBeNull()
    expect(signedOutNotice("deleted", undefined)).toBeNull()
    // A mark for another reason.
    expect(signedOutNotice("deleted", "everywhere")).toBeNull()
  })
})

describe("sessionEndedNotice", () => {
  it("says the session ended, and that signing in resumes the work", () => {
    expect(sessionEndedNotice("ended", true)).toBe(
      "Your session ended. Sign in to pick up where you left off."
    )
  })

  it("says nothing to a browser that holds no ended session", () => {
    // A link to /sign-in?left=ended from anywhere else.
    expect(sessionEndedNotice("ended", false)).toBeNull()
  })

  it("says nothing without the reason, or for another one", () => {
    expect(sessionEndedNotice(undefined, true)).toBeNull()
    expect(sessionEndedNotice("deleted", true)).toBeNull()
  })
})
