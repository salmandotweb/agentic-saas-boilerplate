import { describe, expect, it } from "vitest"

import { ApiError } from "@/lib/api"

import {
  BROWSER_TIME_ZONE,
  passwordFailure,
  preferencesPatch,
  preferencesValues,
  profilePatch,
  profileValues,
  timeZoneLabel,
  timeZoneOffset,
  timeZoneOptions,
} from "./account-form"

describe("profilePatch", () => {
  const saved = profileValues({ name: "Ada Lovelace", avatar_url: null })

  it("sends nothing when nothing changed", () => {
    expect(profilePatch(saved, { ...saved, name: " Ada Lovelace " })).toEqual(
      {}
    )
  })

  it("sends only the fields that changed, trimmed", () => {
    expect(
      profilePatch(saved, {
        name: "Ada King ",
        avatarUrl: " https://images.example.com/ada.png",
      })
    ).toEqual({
      name: "Ada King",
      avatar_url: "https://images.example.com/ada.png",
    })
  })

  it("clears the avatar with null when its field is emptied", () => {
    const withAvatar = profileValues({
      name: "Ada",
      avatar_url: "https://images.example.com/ada.png",
    })
    expect(profilePatch(withAvatar, { ...withAvatar, avatarUrl: "" })).toEqual({
      avatar_url: null,
    })
  })
})

describe("preferencesPatch", () => {
  const saved = preferencesValues({ timezone: null, theme: "system" })

  it("reads no zone as the browser's own", () => {
    expect(saved.timezone).toBe(BROWSER_TIME_ZONE)
  })

  it("sends a chosen zone and theme, and null for the browser's zone", () => {
    expect(
      preferencesPatch(saved, { timezone: "Europe/London", theme: "dark" })
    ).toEqual({ timezone: "Europe/London", theme: "dark" })

    const london = preferencesValues({
      timezone: "Europe/London",
      theme: "dark",
    })
    expect(
      preferencesPatch(london, { ...london, timezone: BROWSER_TIME_ZONE })
    ).toEqual({ timezone: null })
    expect(preferencesPatch(london, london)).toEqual({})
  })
})

describe("timeZoneOptions", () => {
  it("sorts the zones and keeps a saved one the list lacks", () => {
    expect(
      timeZoneOptions(["Europe/London", "Asia/Tokyo"], "US/Pacific")
    ).toEqual(["Asia/Tokyo", "Europe/London", "US/Pacific"])
    expect(timeZoneOptions(["Europe/London"], "Europe/London")).toEqual([
      "Europe/London",
    ])
  })

  it("labels a zone as a person reads it", () => {
    expect(timeZoneLabel("America/Argentina/Buenos_Aires")).toBe(
      "America / Argentina / Buenos Aires"
    )
  })

  it("adds the zone's offset from UTC at the moment given", () => {
    const summer = new Date("2026-07-01T12:00:00.000Z")
    const winter = new Date("2026-01-15T12:00:00.000Z")
    expect(timeZoneLabel("Europe/London", summer)).toBe(
      "Europe / London (GMT+01:00)"
    )
    expect(timeZoneLabel("Europe/London", winter)).toBe("Europe / London (GMT)")
    expect(timeZoneLabel("Asia/Kolkata", winter)).toBe(
      "Asia / Kolkata (GMT+05:30)"
    )
    expect(timeZoneLabel("America/Argentina/Buenos_Aires", winter)).toBe(
      "America / Argentina / Buenos Aires (GMT-03:00)"
    )
  })

  it("shows a zone this runtime does not know bare, never failing the list", () => {
    const at = new Date("2026-07-01T12:00:00.000Z")
    expect(timeZoneOffset("Mars/Olympus_Mons", at)).toBe("")
    expect(timeZoneLabel("Mars/Olympus_Mons", at)).toBe("Mars / Olympus Mons")
  })
})

describe("passwordFailure", () => {
  it("leaves a refusal of either field to the field", () => {
    const wrong = new ApiError(
      422,
      "validation_failed",
      "That is not your current password.",
      null,
      [
        {
          path: "current_password",
          message: "That is not your current password.",
          code: "incorrect",
        },
      ]
    )
    expect(passwordFailure(wrong)).toBeNull()
  })

  it("says a lockout's wait above the form", () => {
    const locked = new ApiError(
      429,
      "rate_limited",
      "Slow down.",
      null,
      [],
      600
    )
    expect(passwordFailure(locked)).toBe(
      "Too many attempts. Try again in 10 minutes."
    )
  })

  it("says anything else in the API's words", () => {
    expect(
      passwordFailure(new ApiError(500, "internal", "Something went wrong."))
    ).toBe("Something went wrong.")
    expect(passwordFailure(null)).toBeNull()
  })
})
