import { describe, expect, it } from "vitest"

import { PLAN, type Plan } from "./enums.js"
import {
  FEATURES,
  PLAN_FEATURES,
  PLAN_LIMITS,
  PLAN_ORDER,
  hasFeature,
  withinLimit,
  type Feature,
  type PlanLimits,
} from "./plans.js"

// The plan matrix, restated rather than imported: a change to a limit or to
// what a plan unlocks has to change this table too, so it cannot happen by
// accident.
const MATRIX = {
  free: {
    limits: {
      seats: 3,
      projects: 3,
      generationsPerMonth: 50,
      chatMessagesPerMonth: 100,
    },
    features: [],
  },
  pro: {
    limits: {
      seats: null,
      projects: null,
      generationsPerMonth: 2_000,
      chatMessagesPerMonth: 5_000,
    },
    features: ["audit_log", "service_tokens"],
  },
  enterprise: {
    limits: {
      seats: null,
      projects: null,
      generationsPerMonth: null,
      chatMessagesPerMonth: null,
    },
    features: ["audit_log", "service_tokens"],
  },
} satisfies Record<Plan, { limits: PlanLimits; features: Feature[] }>

const LIMIT_KEYS = [
  "seats",
  "projects",
  "generationsPerMonth",
  "chatMessagesPerMonth",
] as const

/** Each plan beside the one above it: free and pro, then pro and enterprise. */
const UPGRADES = PLAN_ORDER.slice(1).map((higher, i): [Plan, Plan] => [
  PLAN_ORDER[i]!,
  higher,
])

describe("PLAN_ORDER", () => {
  it("lists every plan once, cheapest first", () => {
    expect([...PLAN_ORDER]).toEqual(["free", "pro", "enterprise"])
    expect([...PLAN_ORDER].sort()).toEqual([...PLAN].sort())
  })
})

describe("PLAN_LIMITS", () => {
  it("covers every plan and nothing else", () => {
    expect(Object.keys(PLAN_LIMITS).sort()).toEqual([...PLAN].sort())
  })

  it.each([...PLAN])(
    "limits seats, projects, monthly generations and chat messages, and nothing else, on %s",
    (plan) => {
      expect(Object.keys(PLAN_LIMITS[plan]).sort()).toEqual(
        [...LIMIT_KEYS].sort()
      )
    }
  )

  it.each([...PLAN])("holds the matrix's numbers on %s", (plan) => {
    expect(PLAN_LIMITS[plan]).toStrictEqual(MATRIX[plan].limits)
  })

  it.each(UPGRADES)("never lowers a limit from %s to %s", (lower, higher) => {
    for (const key of LIMIT_KEYS) {
      const high = PLAN_LIMITS[higher][key]
      if (high === null) continue
      const low = PLAN_LIMITS[lower][key]
      expect(low, key).not.toBeNull()
      expect(high, key).toBeGreaterThanOrEqual(low ?? Infinity)
    }
  })
})

describe("FEATURES", () => {
  it("names what a plan can unlock, in presentation order", () => {
    expect([...FEATURES]).toEqual(["audit_log", "service_tokens"])
  })
})

describe("PLAN_FEATURES", () => {
  it("covers every plan and nothing else", () => {
    expect(Object.keys(PLAN_FEATURES).sort()).toEqual([...PLAN].sort())
  })

  it.each([...PLAN])("grants the matrix's features on %s", (plan) => {
    expect([...PLAN_FEATURES[plan]]).toEqual(MATRIX[plan].features)
  })

  it("only grants features that exist, each once", () => {
    for (const plan of PLAN) {
      const features = PLAN_FEATURES[plan]
      expect(new Set(features).size, plan).toBe(features.length)
      for (const feature of features) {
        expect(FEATURES).toContain(feature)
      }
    }
  })

  it.each(UPGRADES)(
    "never takes a feature away from %s to %s",
    (lower, higher) => {
      for (const feature of PLAN_FEATURES[lower]) {
        expect(PLAN_FEATURES[higher]).toContain(feature)
      }
    }
  )
})

describe("hasFeature", () => {
  it("answers from the plan's features, so free unlocks neither", () => {
    for (const feature of FEATURES) {
      expect(hasFeature("free", feature), feature).toBe(false)
      expect(hasFeature("pro", feature), feature).toBe(true)
    }
  })
})

describe("withinLimit", () => {
  it("treats null as unlimited", () => {
    expect(withinLimit(null, 10_000)).toBe(true)
  })

  it("allows one more item only while under the limit", () => {
    expect(withinLimit(3, 2)).toBe(true)
    expect(withinLimit(3, 3)).toBe(false)
    expect(withinLimit(0, 0)).toBe(false)
  })

  it("lets a free Workspace create its third Project and refuses a fourth", () => {
    // `current` is how many it holds before the one being created.
    expect(withinLimit(PLAN_LIMITS.free.projects, 2)).toBe(true)
    expect(withinLimit(PLAN_LIMITS.free.projects, 3)).toBe(false)
    expect(withinLimit(PLAN_LIMITS.pro.projects, 3)).toBe(true)
  })
})
