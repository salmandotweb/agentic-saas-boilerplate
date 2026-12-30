/**
 * One implementation each (scope 10, "Identifiers, formatters and shared
 * enumerations"; ADR-004). CI runs this beside lint:
 *
 * - no `Intl.NumberFormat`, no `toFixed(` and no `toLocaleString(` (nor
 *   its `Date`/`Time` forms) outside `packages/ui/src/lib/format.ts` — a
 *   figure on screen goes through `@acme/ui/lib/format`, in its explicit
 *   locale, and a date through the app's own formatters;
 * - no id taken apart by hand — `.slice` on an id, or splitting at its `_` —
 *   outside `@acme/shared/types/ids`, whose `displayId`, `parseId` and
 *   `idToUuid` are the only ways to shorten or read one;
 * - no file in `apps/web` spelling out an enumeration's values of its own:
 *   an array used as a tuple (declared, iterated, searched, `z.enum([…])`,
 *   `new Set([…])`) or a union type of two or more string literals, every
 *   one a value of the same tuple in `@acme/shared/constants/enums`,
 *   `/derived-state`, `/plans` or `/service-tokens`, imports that tuple or
 *   its type instead — filtered, or `Extract<>`/`Exclude<>`, for a subset.
 *
 * What it cannot see is an enumeration with no tuple to restate: a string
 * union is as often a form's phase or a variant's name as a domain state, so
 * a list of values the shared packages do not hold is review's to catch.
 *
 * Usage: `node scripts/check-shared-helpers.mjs`. Exits 1 and lists each
 * finding as `path:line`. `check-shared-helpers.test.mjs` holds a fixture
 * each rule must reject, so a rule cannot quietly stop matching.
 */
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import ts from "typescript"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

/** Where source lives; everything under these is read. */
const SOURCE_ROOTS = ["apps", "packages", "scripts"]
const SKIPPED_DIRS = new Set([
  "node_modules",
  "dist",
  ".next",
  ".turbo",
  "coverage",
  "out",
  "build",
])
const SOURCE_FILE = /\.(?:[cm]?[jt]s|[jt]sx)$/

const FORMATTERS = "packages/ui/src/lib/format.ts"
const IDS = [
  "packages/shared/src/types/ids.ts",
  "packages/shared/src/types/ids.test.ts",
]
/** This check and its test, which spell the patterns out. */
const SELF = [
  "scripts/check-shared-helpers.mjs",
  "scripts/check-shared-helpers.test.mjs",
]

export const LINE_RULES = [
  {
    name: "Intl.NumberFormat",
    pattern: /\bIntl\s*\.\s*NumberFormat\b/,
    allowedIn: [FORMATTERS],
    fix: "format the figure through @acme/ui/lib/format",
  },
  {
    name: "toFixed(",
    pattern: /\.\s*toFixed\s*\(/,
    allowedIn: [FORMATTERS],
    fix: "format the figure through @acme/ui/lib/format (formatDecimal, formatCents, …)",
  },
  {
    name: "toLocaleString(",
    pattern: /\.\s*toLocale(?:Date|Time)?String\s*\(/,
    allowedIn: [FORMATTERS],
    fix: "format the figure through @acme/ui/lib/format (formatCount, formatDecimal, …), whose locale is explicit",
  },
  {
    name: "hand-sliced id",
    pattern:
      /(?:\b(?:id|ids)|[\w$]+(?:Id|Ids|ID))\s*\.\s*(?:slice|substring|substr)\s*\(|\.\s*(?:lastIndexOf|indexOf|split)\s*\(\s*["'`]_["'`]\s*\)/,
    allowedIn: IDS,
    fix: "shorten an id with displayId() and read one with parseId() or idToUuid() from @acme/shared/types/ids",
  },
]

/**
 * The files `apps/web` must take its enumerations from: the shared enums,
 * derived states, plan features and service-token scopes. A new shared file
 * of tuples joins this list in the change that adds it.
 */
export const ENUM_SOURCES = [
  "packages/shared/src/constants/enums.ts",
  "packages/shared/src/constants/derived-state.ts",
  "packages/shared/src/constants/plans.ts",
  "packages/shared/src/constants/service-tokens.ts",
]

/** `@acme/shared/constants/enums` for `packages/shared/src/constants/enums.ts`. */
function moduleOf(path) {
  return path
    .replace(/^packages\/([\w-]+)\/src\//, "@acme/$1/")
    .replace(/\.[jt]sx?$/, "")
}

/** `path:line: rule — fix` for each line a rule matches outside its home. */
export function lineFindings(path, text) {
  if (SELF.includes(path)) return []
  const findings = []
  const lines = text.split(/\r?\n/)
  for (const rule of LINE_RULES) {
    if (rule.allowedIn.includes(path)) continue
    lines.forEach((line, index) => {
      if (rule.pattern.test(line)) {
        findings.push(`${path}:${index + 1}: ${rule.name} — ${rule.fix}`)
      }
    })
  }
  return findings
}

function parse(path, text) {
  const kind = path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  return ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, kind)
}

function stringsOf(array) {
  const values = []
  for (const element of array.elements) {
    if (!ts.isStringLiteralLike(element)) return null
    values.push(element.text)
  }
  return values
}

/**
 * Every `NAME = [ "a", "b" ] as const` tuple in the enum sources, by name:
 * its values and the module `apps/web` imports it from.
 */
export function sharedTuples(files) {
  const tuples = new Map()
  for (const [path, text] of files) {
    const visit = (node) => {
      if (
        ts.isVariableDeclaration(node) &&
        ts.isIdentifier(node.name) &&
        node.initializer &&
        ts.isAsExpression(node.initializer) &&
        ts.isArrayLiteralExpression(node.initializer.expression)
      ) {
        const values = stringsOf(node.initializer.expression)
        if (values && values.length > 0) {
          tuples.set(node.name.text, {
            module: moduleOf(path),
            values: new Set(values),
          })
        }
      }
      ts.forEachChild(node, visit)
    }
    visit(parse(path, text))
  }
  return tuples
}

/**
 * Whether an array literal is used as an enumeration: declared as a
 * constant, iterated or searched in place — `[…].map(…)`,
 * `[…].includes(x)`, `for (… of […])`, `it.each([…])` — or made into one:
 * `z.enum([…])`, `new Set([…])`. An array passed as any other argument or
 * compared in an assertion is data, not a tuple.
 */
function usedAsTuple(array) {
  let outer = array
  while (
    ts.isParenthesizedExpression(outer.parent) ||
    ts.isAsExpression(outer.parent) ||
    ts.isSatisfiesExpression(outer.parent) ||
    ts.isTypeAssertionExpression(outer.parent)
  ) {
    outer = outer.parent
  }
  const parent = outer.parent
  if (ts.isVariableDeclaration(parent)) return parent.initializer === outer
  if (ts.isPropertyAccessExpression(parent)) return parent.expression === outer
  if (ts.isForOfStatement(parent)) return parent.expression === outer
  if (ts.isCallExpression(parent) && parent.arguments.includes(outer)) {
    const callee = parent.expression
    return (
      ts.isPropertyAccessExpression(callee) &&
      ["each", "enum"].includes(callee.name.text)
    )
  }
  if (ts.isNewExpression(parent) && parent.arguments?.includes(outer)) {
    return (
      ts.isIdentifier(parent.expression) && parent.expression.text === "Set"
    )
  }
  return false
}

/** The utility types that narrow a shared type by naming some of its values. */
const NARROWING_TYPES = new Set(["Extract", "Exclude"])

/**
 * A union of string literal types — `"a" | "b"` — unless it is the second
 * argument of `Extract<…>` or `Exclude<…>`, which is how a subset of a
 * shared type is written.
 */
function unionStrings(union) {
  const values = []
  for (const member of union.types) {
    if (!ts.isLiteralTypeNode(member) || !ts.isStringLiteral(member.literal)) {
      return null
    }
    values.push(member.literal.text)
  }
  let outer = union
  while (ts.isParenthesizedTypeNode(outer.parent)) outer = outer.parent
  const parent = outer.parent
  if (
    ts.isTypeReferenceNode(parent) &&
    ts.isIdentifier(parent.typeName) &&
    NARROWING_TYPES.has(parent.typeName.text) &&
    parent.typeArguments?.[1] === outer
  ) {
    return null
  }
  return values
}

/**
 * Arrays and union types in `text` that restate a shared tuple's values by
 * hand: two or more distinct strings, every one a value of the same tuple.
 */
export function tupleFindings(path, text, tuples) {
  const findings = []
  const source = parse(path, text)
  const report = (node, values, form) => {
    if (values.length < 2 || new Set(values).size !== values.length) return
    const owners = [...tuples]
      .filter(([, tuple]) => values.every((value) => tuple.values.has(value)))
      .map(([name, tuple]) => `${name} (${tuple.module})`)
    if (owners.length === 0) return
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
    const spelled =
      form === "union"
        ? values.map((value) => JSON.stringify(value)).join(" | ")
        : `[${values.map((value) => JSON.stringify(value)).join(", ")}]`
    const fix =
      form === "union"
        ? "import its type (Extract<> or Exclude<> for a subset)"
        : "import it (filtered if a subset)"
    findings.push(
      `${path}:${line + 1}: enum ${form} — ${spelled} restates ${owners.join(" or ")}; ${fix}`
    )
  }
  const visit = (node) => {
    if (ts.isArrayLiteralExpression(node) && usedAsTuple(node)) {
      const values = stringsOf(node)
      if (values) report(node, values, "tuple")
    } else if (ts.isUnionTypeNode(node)) {
      const values = unionStrings(node)
      if (values) report(node, values, "union")
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return findings
}

function sourceFiles(directory) {
  const files = []
  for (const entry of readdirSync(join(ROOT, directory), {
    withFileTypes: true,
  })) {
    const path = `${directory}/${entry.name}`
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRS.has(entry.name)) files.push(...sourceFiles(path))
    } else if (SOURCE_FILE.test(entry.name) && !entry.name.endsWith(".d.ts")) {
      files.push(path)
    }
  }
  return files
}

export function check() {
  const read = (path) => readFileSync(join(ROOT, path), "utf8")
  const tuples = sharedTuples(ENUM_SOURCES.map((path) => [path, read(path)]))
  const findings = []
  for (const path of SOURCE_ROOTS.flatMap(sourceFiles)) {
    const text = read(path)
    findings.push(...lineFindings(path, text))
    if (path.startsWith("apps/web/")) {
      findings.push(...tupleFindings(path, text, tuples))
    }
  }
  return findings
}

if (
  process.argv[1] &&
  relative(fileURLToPath(import.meta.url), resolve(process.argv[1])) === ""
) {
  const findings = check()
  if (findings.length > 0) {
    console.error(
      `One implementation each (scope 10): ${findings.length} finding(s)\n${findings.join("\n")}`
    )
    process.exit(1)
  }
  console.log("One implementation each: no hand-rolled formatter, id or enum.")
}
