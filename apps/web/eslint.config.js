import { nextJsConfig } from "@acme/eslint-config/next-js"

/**
 * The files that render the product: every page under `(app)` and
 * `(auth)`, the shell, the app-wide hooks and `lib`, and every feature
 * module but the marketing site's and the docs'. A fixture reaching one of
 * them would render sample data to a signed-in Member.
 * `eslint.config.test.ts` is the fixture the rule rejects.
 */
const FIXTURE_FREE_FILES = [
  "app/(app)/**/*.{ts,tsx}",
  "app/(auth)/**/*.{ts,tsx}",
  "components/**/*.{ts,tsx}",
  "hooks/**/*.{ts,tsx}",
  "lib/**/*.{ts,tsx}",
  "features/!(marketing|docs)/**/*.{ts,tsx}",
]

const PLAN_FREE =
  "Plan logic lives in the API: read limits and features from the session envelope, never a plan constant (architecture 05 § Invariants, scope 06)."

/**
 * The two places that name plans rather than decide anything: the public
 * price list, and the notice on a page whose feature the Workspace's plan
 * leaves out, which names the plan that has it. What either shows never
 * changes what the app offers; the envelope's `features` and `limits` do.
 */
const PLAN_NAMERS = [
  "features/marketing/**",
  "components/plan-feature-notice.tsx",
]

/** The plan values and the two checks that read them. */
const planNames = ["PLAN_LIMITS", "PLAN_FEATURES", "withinLimit", "hasFeature"]

/**
 * The module that holds the plan values, whole, and those four names from
 * the barrels that re-export it. `FEATURES`, `PLAN` and the envelope's types
 * decide nothing and stay importable from the barrels.
 */
const planImports = [
  { name: "@acme/shared/constants/plans", message: PLAN_FREE },
  ...["@acme/shared", "@acme/shared/constants"].map((name) => ({
    name,
    importNames: planNames,
    message: PLAN_FREE,
  })),
]

const AI_ICON =
  "Draw AI with BrainCircuitIcon from lucide-react: never sparkles, a sparkling wand or a robot."

/**
 * AI has one icon, `BrainCircuitIcon`, so the sidebar, the palette, the
 * marketing site and the AI page's own states say it the same way — and
 * never with sparkles, a sparkling wand or a robot, which say "magic" rather
 * than what the feature does. Lucide names each icon three ways.
 */
const aiClicheIcons = [
  "Sparkle",
  "Sparkles",
  "WandSparkles",
  "Wand2",
  "Bot",
  "BotMessageSquare",
  "BotOff",
].flatMap((icon) => [icon, `${icon}Icon`, `Lucide${icon}`])

const aiIconImports = [
  { name: "lucide-react", importNames: aiClicheIcons, message: AI_ICON },
]

/** `import()` of those three modules, which the import rule cannot see. */
const planDynamicImports = [
  {
    selector:
      "ImportExpression[source.value=/^@acme\\u002Fshared(\\u002Fconstants(\\u002Fplans)?)?$/]",
    message: PLAN_FREE,
  },
]

/** @type {import("eslint").Linter.Config[]} */
export default [
  ...nextJsConfig,
  {
    // `apps/web` decides nothing by plan (architecture 05 § Invariants,
    // scope 06): `limits` and `features` reach it only through the
    // `GET /auth/me` envelope, so the UI shows only what the API enforces.
    // All of it — pages, components, tests, fixtures and the gallery — but
    // `PLAN_NAMERS`. The TypeScript variant of the rule keeps these paths
    // apart from the fixture rule's below, since a later block replaces a
    // rule's options, not merges them.
    // The same rule carries the AI icon ban, `aiIconImports`, for every file:
    // here, and in the block after this one for the two that name plans.
    name: "acme/web-plan-free",
    files: ["**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
    ignores: PLAN_NAMERS,
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { paths: [...planImports, ...aiIconImports] },
      ],
      "no-restricted-syntax": ["error", ...planDynamicImports],
    },
  },
  {
    // The AI icon ban for the files the plan rule leaves out, which the
    // block above never reaches, so it replaces nothing there.
    name: "acme/web-ai-icon",
    files: PLAN_NAMERS.map((glob) =>
      glob.endsWith("/**") ? `${glob}/*.{ts,tsx}` : glob
    ),
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        { paths: aiIconImports },
      ],
    },
  },
  {
    // A server line goes through `lib/logger.ts`, redacted and shaped as the
    // API's (scope 10, Observability: no `console` in either app); the
    // logger is the one file that writes to the console, as its sink.
    name: "acme/web-no-console",
    files: ["**/*.{js,jsx,mjs,cjs,ts,tsx,mts,cts}"],
    ignores: ["lib/logger.ts"],
    rules: { "no-console": "error" },
  },
  {
    // Fixtures are test and gallery input only: the shell and the pages it
    // reaches render from the session and the API (architecture 05 §
    // Invariants). `lint` runs with `--max-warnings 0`, so the shared
    // config's warn-only level still fails.
    files: FIXTURE_FREE_FILES,
    ignores: ["**/*.test.{ts,tsx}", "**/fixtures.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/features/*/fixtures", "**/fixtures"],
              message:
                "Fixtures are test and gallery input only; the shell reads the session and the API.",
            },
          ],
        },
      ],
    },
  },
]
