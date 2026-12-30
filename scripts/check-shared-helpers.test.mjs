/**
 * The fixtures `check-shared-helpers.mjs` must reject, and the ones it must
 * let through, so none of its rules can stop matching unnoticed
 * (architecture 08 § Invariants). Run with
 * `node --test scripts/check-shared-helpers.test.mjs`.
 */
import assert from "node:assert/strict"
import { test } from "node:test"

import {
  lineFindings,
  sharedTuples,
  tupleFindings,
} from "./check-shared-helpers.mjs"

const WEB = "apps/web/features/example.tsx"

test("refuses a number formatted by hand", () => {
  for (const line of [
    "const cost = new Intl.NumberFormat('en-US').format(value)",
    "return ratio.toFixed(2)",
    "{value .toFixed (1)}",
    'value.toLocaleString("en-GB")',
    "seats.toLocaleString()",
    "new Date(iso).toLocaleDateString()",
    "stamp .toLocaleTimeString ('en-US')",
  ]) {
    assert.equal(lineFindings(WEB, line).length, 1, line)
  }
})

test("lets the formatters do it in their one file", () => {
  assert.deepEqual(
    lineFindings(
      "packages/ui/src/lib/format.ts",
      "return new Intl.NumberFormat(locale).format(value.toFixed(2))"
    ),
    []
  )
})

test("refuses an id taken apart by hand", () => {
  for (const line of [
    "const short = run.id.slice(-6)",
    "wireId.slice(0, wireId.lastIndexOf('_'))",
    'const [prefix] = projectId.split("_")',
    "projectIds.substring(4)",
    "const body = token.slice(token.indexOf(`_`))",
  ]) {
    assert.ok(lineFindings(WEB, line).length > 0, line)
  }
})

test("leaves the ids module, and slices that are not ids, alone", () => {
  assert.deepEqual(
    lineFindings(
      "packages/shared/src/types/ids.ts",
      "return `${id.slice(0, separator)}_${id.slice(-chars)}`"
    ),
    []
  )
  for (const line of [
    "const suffix = randomUUID().slice(0, 8)",
    "const valid = values.slice(1)",
    "path.slice(API_BASE_PATH.length)",
    "const width = grid.slice(2)",
  ]) {
    assert.deepEqual(lineFindings(WEB, line), [], line)
  }
})

const TUPLES = sharedTuples([
  [
    "packages/shared/src/constants/enums.ts",
    `export const MEMBER_ROLE = ["owner", "admin", "member", "viewer"] as const
export const THEME = ["system", "light", "dark"] as const`,
  ],
  [
    "packages/shared/src/constants/derived-state.ts",
    `export const PROJECT_STATE = ["active", "archived"] as const`,
  ],
  [
    "packages/shared/src/constants/plans.ts",
    `export const FEATURES = ["audit_log", "service_tokens"] as const`,
  ],
])

test("reads the shared tuples by name, each with the module it comes from", () => {
  assert.deepEqual(
    [...TUPLES].map(([name, { module }]) => [name, module]),
    [
      ["MEMBER_ROLE", "@acme/shared/constants/enums"],
      ["THEME", "@acme/shared/constants/enums"],
      ["PROJECT_STATE", "@acme/shared/constants/derived-state"],
      ["FEATURES", "@acme/shared/constants/plans"],
    ]
  )
})

test("refuses an enumeration's values spelled out in apps/web", () => {
  for (const source of [
    `export const ROLES = ["owner", "admin", "member", "viewer"] as const`,
    `const THEMES: readonly string[] = ["light", "dark"]`,
    `{(["admin", "viewer"] as const).map((role) => role)}`,
    `if (["active", "archived"].includes(state)) go()`,
    `for (const role of ["admin", "member"]) visit(role)`,
    `it.each(["owner", "admin"])("lets the %s in", () => {})`,
    `const role = z.enum(["admin", "member", "viewer"])`,
    `const editors = new Set(["owner", "admin"])`,
    `{(["audit_log", "service_tokens"] as const).map((f) => f)}`,
  ]) {
    assert.equal(tupleFindings(WEB, source, TUPLES).length, 1, source)
  }
})

test("refuses an enumeration's values spelled out as a union type", () => {
  for (const source of [
    `export type Role = "owner" | "admin" | "member" | "viewer"`,
    `type Stored = "system" | "light" | "dark"`,
    `function badge({ state }: { state: "active" | "archived" }) {}`,
    `export type Feature = "audit_log" | "service_tokens"`,
    `const labels: Record<"admin" | "viewer", string> = LABELS`,
  ]) {
    const findings = tupleFindings(WEB, source, TUPLES)
    assert.equal(findings.length, 1, source)
    assert.match(findings[0], /enum union/, source)
  }
})

test("names the tuple and where to import it from", () => {
  assert.deepEqual(
    tupleFindings(WEB, `type Theme = "light" | "dark"`, TUPLES),
    [
      `${WEB}:1: enum union — "light" | "dark" restates THEME (@acme/shared/constants/enums); import its type (Extract<> or Exclude<> for a subset)`,
    ]
  )
})

test("lets data through: assertions, arguments, repeats and other strings", () => {
  for (const source of [
    `expect(states).toEqual(["active", "archived"])`,
    `projectListView(["archived", "active"])`,
    `const floors = ["admin", "admin", "owner"]`,
    `const views = ["active", "board"]`,
    `const one = ["owner"]`,
    `const keys = ["name", "slug"] as const`,
    `const tags = new Map([["owner", 1]])`,
    `type Phase = "idle" | "saving"`,
    `type Field = "name" | "slug"`,
    `type Kind = "admin" | undefined`,
    `type Picked = "admin" | Role`,
    `type Staff = Exclude<Role, "owner" | "viewer">`,
    `type Writers = Extract<Role, "admin" | "member">`,
  ]) {
    assert.deepEqual(tupleFindings(WEB, source, TUPLES), [], source)
  }
})
