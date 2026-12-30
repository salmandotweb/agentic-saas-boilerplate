// A skill is a playbook an agent follows file by file, and the launch
// checklist is one a builder follows the same way. A path either names that
// no longer exists sends its reader looking for something that is not there,
// so every repository path they write out in full has to exist.
//
// Run by `pnpm guards` (node --test scripts/*.test.mjs).

import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const SKILLS = join(ROOT, ".agents", "skills")

/** Top-level folders a playbook may point into. */
const ROOTS = [
  "apps",
  "packages",
  "scripts",
  "docs",
  "deploy",
  ".github",
  ".agents",
]

/** The playbooks outside `.agents/skills` held to the same rule. */
const CHECKLISTS = ["docs/LAUNCH.md"]

/** A path written out in full: no placeholder, glob or ellipsis in it. */
function isLiteral(path) {
  return !/[<>*…{}$]|\.\.\./.test(path)
}

/**
 * An env file is made by setup (`pnpm env:init`) and never committed, so a
 * clone that has not been set up yet, CI's among them, does not have one.
 * Its committed `.env.example` is checked like any other file.
 */
function isSetupFile(path) {
  const name = path.split("/").pop() ?? ""
  return name.startsWith(".env") && !name.endsWith(".example")
}

/**
 * The repository paths a skill names: each run of backticks that starts at
 * one of `ROOTS`. A path may be followed by a line number (`file.ts:12`).
 */
export function namedPaths(markdown) {
  const paths = new Set()
  for (const [, code] of markdown.matchAll(/`([^`\n]+)`/g)) {
    const path = code.trim().replace(/:\d+$/, "")
    if (!ROOTS.some((root) => path.startsWith(`${root}/`))) continue
    if (/\s/.test(path) || !isLiteral(path) || isSetupFile(path)) continue
    paths.add(path)
  }
  return [...paths].sort()
}

function skills() {
  return readdirSync(SKILLS, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
}

test("finds a path, drops a placeholder and an env file, reads past a line number", () => {
  assert.deepEqual(
    namedPaths(
      [
        "Edit `apps/web/lib/routes.ts` and `apps/api/test/<names>.e2e-spec.ts`,",
        "see `scripts/codegen.mjs:42`, run `pnpm verify`, glob `docs/scope/*.md`,",
        "and wrap one across a line: `apps/web/features/projects/`.",
        "Setup writes `apps/web/.env.local` from `apps/web/.env.example`.",
      ].join("\n")
    ),
    [
      "apps/web/.env.example",
      "apps/web/features/projects/",
      "apps/web/lib/routes.ts",
      "scripts/codegen.mjs",
    ]
  )
})

test("there are skills to check", () => {
  assert.ok(skills().length >= 5, "no skills found under .agents/skills")
})

for (const checklist of CHECKLISTS) {
  test(`every path ${checklist} names exists`, () => {
    const paths = namedPaths(readFileSync(join(ROOT, checklist), "utf8"))
    assert.ok(paths.length > 0, `${checklist} names no path`)
    const missing = paths.filter((path) => !existsSync(join(ROOT, path)))
    assert.deepEqual(missing, [], `${checklist} names paths that do not exist`)
  })
}

for (const skill of skills()) {
  test(`every path the ${skill} skill names exists`, () => {
    const file = join(SKILLS, skill, "SKILL.md")
    const paths = namedPaths(readFileSync(file, "utf8"))
    const missing = paths.filter((path) => !existsSync(join(ROOT, path)))
    assert.deepEqual(
      missing,
      [],
      `.agents/skills/${skill}/SKILL.md names paths that do not exist`
    )
  })
}
