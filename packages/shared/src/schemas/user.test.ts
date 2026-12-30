import { describe, expect, it } from "vitest"

import { PLAN } from "../constants/enums.js"
import { PLAN_FEATURES, PLAN_LIMITS } from "../constants/plans.js"
import { newId, newUuid } from "../types/ids.js"
import {
  accountSessionSchema,
  loginSchema,
  registerSchema,
  sessionEnvelopeSchema,
  updateUserPreferencesSchema,
  updateUserSchema,
  userPreferencesSchema,
} from "./user.js"

const USER = {
  id: newId("usr"),
  email: "ada@example.com",
  name: "Ada Lovelace",
  avatar_url: null,
  email_verified_at: null,
  created_at: "2026-09-23T00:56:25.700Z",
}

const DEFAULT_PREFERENCES = {
  theme: "system",
  timezone: null,
  sidebar_collapsed: false,
  last_workspace_id: null,
  onboarding_dismissed_at: null,
} as const

const WORKSPACE = {
  id: newId("ws"),
  name: "Ada's workspace",
  slug: "adas-workspace",
  role: "owner",
  plan: "free",
  limits: PLAN_LIMITS.free,
  features: [...PLAN_FEATURES.free],
} as const

describe("sessionEnvelopeSchema", () => {
  it.each([...PLAN])(
    "carries the %s plan's limits and features verbatim",
    (plan) => {
      const envelope = {
        user: USER,
        preferences: DEFAULT_PREFERENCES,
        workspaces: [
          {
            ...WORKSPACE,
            plan,
            limits: PLAN_LIMITS[plan],
            features: [...PLAN_FEATURES[plan]],
          },
        ],
      }
      expect(sessionEnvelopeSchema.parse(envelope)).toEqual(envelope)
    }
  )

  // The web reads what the API computed and nothing else, so a limit or a
  // feature the plan tables do not name is a malformed envelope, not a hint.
  it("refuses a limit or a feature the plan tables do not name", () => {
    const envelope = { user: USER, preferences: DEFAULT_PREFERENCES }
    for (const workspace of [
      { ...WORKSPACE, limits: { ...PLAN_LIMITS.free, storage_gb: 5 } },
      { ...WORKSPACE, features: ["single_sign_on"] },
    ]) {
      expect(
        sessionEnvelopeSchema.safeParse({
          ...envelope,
          workspaces: [workspace],
        }).success
      ).toBe(false)
    }
  })

  it("refuses a field the envelope does not carry", () => {
    expect(
      sessionEnvelopeSchema.safeParse({
        user: USER,
        preferences: DEFAULT_PREFERENCES,
        workspaces: [],
        member: {},
      }).success
    ).toBe(false)
  })
})

describe("userPreferencesSchema", () => {
  it("accepts the defaults a User with no stored row gets", () => {
    expect(userPreferencesSchema.parse(DEFAULT_PREFERENCES)).toEqual(
      DEFAULT_PREFERENCES
    )
  })

  it("accepts an IANA zone and refuses a made-up one", () => {
    const base = { ...DEFAULT_PREFERENCES }
    expect(
      userPreferencesSchema.safeParse({ ...base, timezone: "Europe/Berlin" })
        .success
    ).toBe(true)
    expect(
      userPreferencesSchema.safeParse({ ...base, timezone: "Mars/Olympus" })
        .success
    ).toBe(false)
  })
})

describe("updateUserPreferencesSchema", () => {
  it("takes any subset, the empty one included", () => {
    expect(updateUserPreferencesSchema.parse({})).toEqual({})
    expect(updateUserPreferencesSchema.parse({ theme: "dark" })).toEqual({
      theme: "dark",
    })
  })

  it("clears a nullable field with null, and refuses null elsewhere", () => {
    const cleared = {
      timezone: null,
      last_workspace_id: null,
      onboarding_dismissed_at: null,
    }
    expect(updateUserPreferencesSchema.parse(cleared)).toEqual(cleared)
    for (const key of ["theme", "sidebar_collapsed"]) {
      expect(
        updateUserPreferencesSchema.safeParse({ [key]: null }).success,
        key
      ).toBe(false)
    }
  })

  it("refuses a key it does not know", () => {
    expect(
      updateUserPreferencesSchema.safeParse({ language: "de" }).success
    ).toBe(false)
  })
})

describe("prefixed ids on the wire", () => {
  it("refuses a raw UUID, or another entity's id, where a ws_ id belongs", () => {
    expect(
      updateUserPreferencesSchema.safeParse({ last_workspace_id: newId("ws") })
        .success
    ).toBe(true)
    for (const last_workspace_id of [newUuid(), newId("proj")]) {
      expect(
        updateUserPreferencesSchema.safeParse({ last_workspace_id }).success,
        last_workspace_id
      ).toBe(false)
    }
  })
})

describe("registerSchema and loginSchema", () => {
  it("lower-cases the address and leaves the password's rules to the API", () => {
    expect(
      registerSchema.parse({
        email: "Ada@Example.COM",
        password: "short",
        name: "Ada Lovelace",
      })
    ).toEqual({
      email: "ada@example.com",
      password: "short",
      name: "Ada Lovelace",
    })
  })

  it("refuses a field it does not know, and an empty password", () => {
    expect(
      registerSchema.safeParse({
        email: "ada@example.com",
        password: "correct horse battery staple",
        name: "Ada",
        role: "owner",
      }).success
    ).toBe(false)
    expect(
      loginSchema.safeParse({ email: "ada@example.com", password: "" }).success
    ).toBe(false)
  })
})

describe("updateUserSchema", () => {
  it("takes any subset of the name and avatar, null clearing the avatar", () => {
    expect(updateUserSchema.parse({})).toEqual({})
    expect(updateUserSchema.parse({ name: "  Ada King " })).toEqual({
      name: "Ada King",
    })
    expect(updateUserSchema.parse({ avatar_url: null })).toEqual({
      avatar_url: null,
    })
    expect(
      updateUserSchema.parse({ avatar_url: "https://example.com/ada.png" })
    ).toEqual({ avatar_url: "https://example.com/ada.png" })
  })

  it("refuses an avatar that is not an https address", () => {
    for (const avatar_url of [
      "http://example.com/ada.png",
      "javascript:alert(1)",
      "data:image/png;base64,AAAA",
      "not a url",
    ]) {
      const refused = updateUserSchema.safeParse({ avatar_url })
      expect(refused.success, avatar_url).toBe(false)
      expect(refused.error?.issues[0]?.path).toEqual(["avatar_url"])
    }
  })

  it("takes a new password only with the current one, and names the one missing", () => {
    expect(
      updateUserSchema.parse({
        password: "a brand new passphrase",
        current_password: "correct horse battery staple",
      })
    ).toEqual({
      password: "a brand new passphrase",
      current_password: "correct horse battery staple",
    })

    const withoutCurrent = updateUserSchema.safeParse({
      password: "a brand new passphrase",
    })
    expect(withoutCurrent.error?.issues.map((issue) => issue.path)).toEqual([
      ["current_password"],
    ])

    const withoutNew = updateUserSchema.safeParse({
      current_password: "correct horse battery staple",
    })
    expect(withoutNew.error?.issues.map((issue) => issue.path)).toEqual([
      ["password"],
    ])
  })

  it("refuses the email, which it never changes, and any other key", () => {
    expect(
      updateUserSchema.safeParse({ email: "ada@example.com" }).success
    ).toBe(false)
    expect(updateUserSchema.safeParse({ theme: "dark" }).success).toBe(false)
  })
})

describe("accountSessionSchema", () => {
  const SESSION = {
    id: newId("sess"),
    current: true,
    ip: "203.0.113.7",
    user_agent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) Gecko/20100101 Firefox/131.0",
    last_seen_at: "2026-09-23T08:00:00.000Z",
    created_at: "2026-09-20T08:00:00.000Z",
    expires_at: "2026-10-23T08:00:00.000Z",
  }

  it("reads a session as GET /auth/sessions lists it", () => {
    expect(accountSessionSchema.parse(SESSION)).toEqual(SESSION)
    expect(
      accountSessionSchema.parse({ ...SESSION, ip: null, user_agent: null })
    ).toMatchObject({ ip: null, user_agent: null })
  })

  it("refuses a session id of another prefix, and the secret it never carries", () => {
    expect(
      accountSessionSchema.safeParse({ ...SESSION, id: newId("usr") }).success
    ).toBe(false)
    expect(
      accountSessionSchema.safeParse({ ...SESSION, secret_hash: "ab" }).success
    ).toBe(false)
  })
})
