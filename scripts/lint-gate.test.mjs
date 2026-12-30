/**
 * Scope 10's tooling gate, "a pull request fails on a lint error", held for
 * every workspace `pnpm lint` runs — found, not listed, so a new package is
 * held to it the day it is added. `@acme/eslint-config`
 * loads `eslint-plugin-only-warn`, which reports every rule as a warning, so
 * a workspace's `lint` script fails on a finding only with
 * `--max-warnings 0`. This lints a file with two findings through each
 * workspace's own script and config, and fails if the script would pass it.
 *
 * Run with `node --test scripts/lint-gate.test.mjs` (CI runs it beside
 * `check-shared-helpers.test.mjs`).
 */
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

/** `pnpm-workspace.yaml`'s globs: every directory under `apps/` and `packages/`. */
const WORKSPACE_PARENTS = ["apps", "packages"]

/** Two findings the shared config reports: `no-explicit-any` and `no-debugger`. */
const PROBE = "export const probe: any = 1\ndebugger\n"
const PROBE_RULES = ["@typescript-eslint/no-explicit-any", "no-debugger"]

function workspaces() {
  return WORKSPACE_PARENTS.flatMap((parent) =>
    readdirSync(join(ROOT, parent), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(ROOT, parent, entry.name))
      .filter((dir) => existsSync(join(dir, "package.json")))
      .map((dir) => ({
        dir,
        name: `${parent}/${dir.split(/[\\/]/).at(-1)}`,
        manifest: JSON.parse(readFileSync(join(dir, "package.json"), "utf8")),
      }))
  )
}

const linted = workspaces().filter(({ manifest }) => manifest.scripts?.lint)

/** Where the probe pretends to live: inside what the workspace lints. */
function probePath(dir) {
  return existsSync(join(dir, "src"))
    ? "src/lint-gate-probe.ts"
    : "lib/lint-gate-probe.ts"
}

/** The workspace's own ESLint, as `pnpm lint` would run it there. */
function eslintBin(dir) {
  const require = createRequire(join(dir, "package.json"))
  const manifestPath = require.resolve("eslint/package.json")
  const { bin } = JSON.parse(readFileSync(manifestPath, "utf8"))
  return join(dirname(manifestPath), typeof bin === "string" ? bin : bin.eslint)
}

/** Directories that hold a workspace's own code, as opposed to its config. */
const CODE_DIRS = ["src", "app", "emails"]

test("finds every workspace with code, and each one has a lint script", () => {
  const withCode = workspaces().filter(({ dir }) =>
    CODE_DIRS.some((code) => existsSync(join(dir, code)))
  )
  // The two apps and at least the shared and UI packages: a glob that
  // stopped matching would otherwise pass with nothing to check.
  assert.ok(withCode.length >= 4, withCode.map(({ name }) => name).join(", "))
  for (const { name, manifest } of withCode) {
    assert.ok(manifest.scripts?.lint, `${name} has code but no lint script`)
  }
})

for (const { dir, name, manifest } of linted) {
  test(`${name}: its lint script fails on a lint error`, () => {
    const script = manifest.scripts.lint
    const [command, ...args] = script.trim().split(/\s+/)
    assert.equal(command, "eslint", `${name} lints with ESLint`)
    assert.match(
      script,
      /--max-warnings[ =]0\b/,
      `${name}: only-warn makes every error a warning, so its lint script needs --max-warnings 0`
    )

    const result = spawnSync(
      process.execPath,
      [
        eslintBin(dir),
        ...args,
        "--stdin",
        "--stdin-filename",
        probePath(dir),
        "--format",
        "json",
      ],
      { cwd: dir, input: PROBE, encoding: "utf8" }
    )

    // The findings are the probe's own, not a parse or config failure.
    const [report] = JSON.parse(result.stdout)
    const rules = report.messages.map((message) => message.ruleId)
    for (const rule of PROBE_RULES) {
      assert.ok(rules.includes(rule), `${name} reports ${rule}: ${rules}`)
    }
    assert.equal(result.status, 1, `${name}: ${result.stderr}`)
  })
}
