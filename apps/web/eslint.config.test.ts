// @vitest-environment node
import { fileURLToPath } from "node:url"

import { ESLint } from "eslint"
import { beforeAll, describe, expect, it } from "vitest"

/**
 * The fixtures the web's two custom lint rules reject (architecture 08 §
 * Invariants): fixtures stay out of the `(app)` and `(auth)` pages, the
 * shell and the feature modules they render, and no file in `apps/web` but
 * the two that name plans imports a plan constant (architecture 05 §
 * Invariants). Each case lints a
 * one-line file as if it lived at that path, so a glob that stops matching
 * fails here rather than letting a fixture or a plan constant back in quietly.
 */

const RULE = "no-restricted-imports"
const PLAN_RULES = [
  "@typescript-eslint/no-restricted-imports",
  "no-restricted-syntax",
]
const cwd = fileURLToPath(new URL(".", import.meta.url))

let eslint: ESLint

beforeAll(() => {
  eslint = new ESLint({ cwd })
})

async function fixtureImportFlagged(
  filePath: string,
  from: string
): Promise<boolean> {
  const [result] = await eslint.lintText(
    `import { memberFixtures } from "${from}"\n\nexport const rows = memberFixtures\n`,
    { filePath }
  )
  return (result?.messages ?? []).some((message) => message.ruleId === RULE)
}

/** The rule ids the plan rule reported for `code` linted as `filePath`. */
async function planRulesReported(
  filePath: string,
  code: string
): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath })
  return (result?.messages ?? [])
    .filter(
      (message) =>
        message.ruleId !== null &&
        PLAN_RULES.includes(message.ruleId) &&
        message.message.includes("session envelope")
    )
    .map((message) => message.ruleId as string)
}

describe("the fixture rule", () => {
  it.each([
    ["app/(app)/layout.tsx", "@/features/members/fixtures"],
    ["app/(app)/dashboard/page.tsx", "@/features/members/fixtures"],
    ["app/(app)/ai/page.tsx", "@/features/auth/fixtures"],
    ["app/(app)/settings/page.tsx", "@/features/auth/fixtures"],
    ["app/(auth)/sign-in/page.tsx", "@/features/auth/fixtures"],
    ["components/app-shell.tsx", "@/features/members/fixtures"],
    ["hooks/use-session.ts", "@/features/auth/fixtures"],
    ["lib/active-workspace.ts", "@/features/auth/fixtures"],
    ["features/projects/hooks/use-projects.ts", "../fixtures"],
    [
      "features/dashboard/components/recent-projects.tsx",
      "@/features/projects/fixtures",
    ],
    [
      "features/audit-log/components/audit-log.tsx",
      "@/features/members/fixtures",
    ],
    ["features/auth/components/sign-in.tsx", "../fixtures"],
    ["app/(app)/settings/members/page.tsx", "@/features/auth/fixtures"],
    [
      "app/(app)/projects/[projectId]/settings/page.tsx",
      "@/features/projects/fixtures",
    ],
    ["features/members/components/members.tsx", "@/features/auth/fixtures"],
    [
      "features/settings/components/workspace-settings.tsx",
      "@/features/auth/fixtures",
    ],
    ["app/(app)/account/security/page.tsx", "@/features/auth/fixtures"],
    [
      "features/account/components/account-settings.tsx",
      "@/features/auth/fixtures",
    ],
  ])("rejects a fixture in %s", { timeout: 30_000 }, async (file, from) => {
    expect(await fixtureImportFlagged(file, from)).toBe(true)
  })

  it.each([
    ["components/app-sidebar.test.tsx", "@/features/members/fixtures"],
    ["features/projects/components/project-list.test.tsx", "../fixtures"],
    ["features/projects/fixtures.ts", "@/features/auth/fixtures"],
    ["app/design-system/samples.ts", "@/features/members/fixtures"],
    ["features/marketing/content.ts", "@/features/auth/fixtures"],
  ])(
    "leaves a test, a fixture file, the gallery and the marketing site alone: %s",
    { timeout: 30_000 },
    async (file, from) => {
      expect(await fixtureImportFlagged(file, from)).toBe(false)
    }
  )
})

describe("the plan rule", () => {
  const STATIC = "@typescript-eslint/no-restricted-imports"
  const DYNAMIC = "no-restricted-syntax"

  it.each([
    [
      "features/members/seats.ts",
      `import { PLAN_LIMITS } from "@acme/shared/constants/plans"\n\nexport const seats = PLAN_LIMITS.free.seats\n`,
      STATIC,
    ],
    [
      "components/workspace-switcher.tsx",
      `import { PLAN_FEATURES } from "@acme/shared"\n\nexport const features = PLAN_FEATURES\n`,
      STATIC,
    ],
    [
      "features/projects/components/new-project-dialog.tsx",
      `import { withinLimit } from "@acme/shared/constants"\n\nexport const room = withinLimit(2, 1)\n`,
      STATIC,
    ],
    [
      "app/(app)/settings/members/page.tsx",
      `import { hasFeature } from "@acme/shared"\n\nexport const gated = hasFeature("free", "audit_log")\n`,
      STATIC,
    ],
    [
      "lib/api.ts",
      `import type { PlanLimits } from "@acme/shared/constants/plans"\n\nexport type Limits = PlanLimits\n`,
      STATIC,
    ],
    [
      "hooks/use-session.ts",
      `import * as shared from "@acme/shared"\n\nexport const limits = shared.PLAN_LIMITS\n`,
      STATIC,
    ],
    [
      "features/members/read.ts",
      `export { PLAN_LIMITS } from "@acme/shared/constants"\n`,
      STATIC,
    ],
    [
      "app/(app)/settings/billing/page.tsx",
      `import { PLAN_LIMITS } from "@acme/shared"\n\nexport const limits = PLAN_LIMITS\n`,
      STATIC,
    ],
    [
      "app/design-system/samples.ts",
      `import { PLAN_LIMITS } from "@acme/shared"\n\nexport const limits = PLAN_LIMITS.pro\n`,
      STATIC,
    ],
    [
      "features/members/components/members-view.test.tsx",
      `import { PLAN_LIMITS } from "@acme/shared"\n\nexport const seats = PLAN_LIMITS.free.seats\n`,
      STATIC,
    ],
    [
      "features/auth/fixtures.ts",
      `import { PLAN_FEATURES } from "@acme/shared/constants"\n\nexport const features = PLAN_FEATURES.free\n`,
      STATIC,
    ],
    [
      "next.config.ts",
      `import { PLAN_LIMITS } from "@acme/shared"\n\nexport default { env: { SEATS: String(PLAN_LIMITS.free.seats) } }\n`,
      STATIC,
    ],
    [
      "lib/session.ts",
      `export const plans = () => import("@acme/shared/constants/plans")\n`,
      DYNAMIC,
    ],
    [
      "components/app-shell.tsx",
      `export const shared = () => import("@acme/shared")\n`,
      DYNAMIC,
    ],
  ])(
    "rejects a plan constant in %s",
    { timeout: 30_000 },
    async (file, code, rule) => {
      expect(await planRulesReported(file, code)).toContain(rule)
    }
  )

  it.each([
    [
      "features/members/components/members.tsx",
      `import { FEATURES, PLAN } from "@acme/shared/constants"\nimport type { SessionEnvelope } from "@acme/shared"\n\nexport const names = [PLAN, FEATURES]\nexport type Envelope = SessionEnvelope\n`,
    ],
    [
      "components/plan-limit-notice.tsx",
      `import { isPlanLimitProblem } from "@acme/shared/types/problem"\n\nexport const isLimit = isPlanLimitProblem\n`,
    ],
    [
      "instrumentation.ts",
      `export const logging = () => import("@acme/shared/logging")\n`,
    ],
    [
      "features/marketing/plans.ts",
      `import { PLAN_FEATURES, PLAN_LIMITS } from "@acme/shared/constants/plans"\n\nexport const tiers = [PLAN_LIMITS, PLAN_FEATURES]\n`,
    ],
    [
      "components/plan-feature-notice.tsx",
      `import { PLAN_FEATURES } from "@acme/shared/constants/plans"\n\nexport const features = PLAN_FEATURES\n`,
    ],
  ])(
    "leaves the envelope's types, the plan names, the two plan namers and other modules alone: %s",
    { timeout: 30_000 },
    async (file, code) => {
      expect(await planRulesReported(file, code)).toEqual([])
    }
  )

  it(
    "keeps the fixture rule beside it in a file both cover",
    { timeout: 30_000 },
    async () => {
      const file = "features/members/components/members.tsx"
      const code = `import { PLAN_LIMITS } from "@acme/shared"\nimport { memberFixtures } from "../fixtures"\n\nexport const rows = [PLAN_LIMITS, memberFixtures]\n`
      const [result] = await eslint.lintText(code, { filePath: file })
      const rules = (result?.messages ?? []).map((message) => message.ruleId)
      expect(rules).toContain(RULE)
      expect(await planRulesReported(file, code)).toEqual([
        "@typescript-eslint/no-restricted-imports",
      ])
    }
  )
})

describe("the AI icon rule", () => {
  // AI has one icon, BrainCircuitIcon, everywhere: never sparkles, a
  // sparkling wand or a robot — in the app, the gallery or the marketing site.
  async function iconFlagged(filePath: string, icon: string): Promise<boolean> {
    const [result] = await eslint.lintText(
      `import { ${icon} } from "lucide-react"\n\nexport const Icon = ${icon}\n`,
      { filePath }
    )
    return (result?.messages ?? []).some(
      (message) =>
        message.ruleId === "@typescript-eslint/no-restricted-imports" &&
        message.message.includes("BrainCircuitIcon")
    )
  }

  it.each([
    ["components/app-nav.ts", "SparklesIcon"],
    ["features/ai/components/generation-list.tsx", "Sparkles"],
    ["features/marketing/content.ts", "SparklesIcon"],
    ["components/plan-feature-notice.tsx", "WandSparklesIcon"],
    ["app/design-system/sections/ai.tsx", "BotIcon"],
    ["components/command-palette-view.tsx", "LucideBotMessageSquare"],
  ])("rejects %s importing %s", { timeout: 30_000 }, async (file, icon) => {
    expect(await iconFlagged(file, icon)).toBe(true)
  })

  it(
    "lets AI be drawn with BrainCircuitIcon",
    { timeout: 30_000 },
    async () => {
      expect(
        await iconFlagged("features/marketing/content.ts", "BrainCircuitIcon")
      ).toBe(false)
      expect(
        await iconFlagged("components/app-nav.ts", "BrainCircuitIcon")
      ).toBe(false)
    }
  )
})

describe("the no-console rule", () => {
  // Scope 10, Observability: a server line goes through `lib/logger.ts`,
  // redacted and shaped as the API's, and nothing else writes the console.
  async function consoleFlagged(filePath: string): Promise<boolean> {
    const [result] = await eslint.lintText(
      `export function f(): void {\n  console.log("rendered")\n}\n`,
      { filePath }
    )
    return (result?.messages ?? []).some(
      (message) => message.ruleId === "no-console"
    )
  }

  it.each([
    "app/(app)/dashboard/page.tsx",
    "components/app-shell.tsx",
    "features/marketing/components/hero.tsx",
    "lib/session.ts",
    "instrumentation.ts",
    "components/app-shell.test.tsx",
  ])("rejects console in %s", { timeout: 30_000 }, async (file) => {
    expect(await consoleFlagged(file)).toBe(true)
  })

  it("lets the logger write to its sink", { timeout: 30_000 }, async () => {
    expect(await consoleFlagged("lib/logger.ts")).toBe(false)
  })
})
