/**
 * What the two generators share (`gen-resource.mjs`, a tenant resource;
 * `add-module.mjs`, an optional feature — ADR-013): rendering a template,
 * adding an entry to a list an existing file keeps, the SQL a new tenant
 * table's migration needs, and writing a run's files only when every edit
 * applies.
 *
 * An edit is a function from a file's text to its new text, or to null when
 * the file no longer has the shape the edit reads. Each generator's guard
 * test runs its edits against the repository, so a moved anchor fails CI.
 */
import { spawnSync } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs"
import { dirname, join } from "node:path"

/** Where drizzle-kit writes migrations, from the repo root. */
export const MIGRATIONS = "apps/api/drizzle"

export const capital = (word) => word[0].toUpperCase() + word.slice(1)

/** `text` with every `__key__` replaced by that spelling. */
export function render(text, names) {
  return text.replace(/__([A-Za-z]+?)__/g, (whole, key) =>
    Object.hasOwn(names, key) ? names[key] : whole
  )
}

const OPEN = "{[("
const CLOSE = "}])"

/** The index of the quote that closes the string opening at `open`. */
function stringEnd(text, open) {
  const quote = text[open]
  for (let i = open + 1; i < text.length; i++) {
    if (text[i] === "\\") i++
    else if (text[i] === quote) return i
    else if (quote === "`" && text[i] === "$" && text[i + 1] === "{") {
      i = closerOf(text, i + 1)
      if (i < 0) return -1
    }
  }
  return -1
}

/** The index of the bracket that closes the one at `open`, skipping strings and comments. */
export function closerOf(text, open) {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    const char = text[i]
    if (char === '"' || char === "'" || char === "`") {
      i = stringEnd(text, i)
      if (i < 0) return -1
    } else if (char === "/" && text[i + 1] === "/") {
      i = text.indexOf("\n", i)
      if (i < 0) return -1
    } else if (char === "/" && text[i + 1] === "*") {
      i = text.indexOf("*/", i) + 1
      if (i < 1) return -1
    } else if (OPEN.includes(char)) depth++
    else if (CLOSE.includes(char) && --depth === 0) return i
  }
  return -1
}

/**
 * `text` with `addition` as the last thing inside the block `anchor` opens:
 * the anchor is a string or a pattern that ends on the opening bracket. In a
 * `list` (an object or an array literal) the entry before it gets its comma.
 * Null when the anchor is not there.
 */
export function intoBlock(text, anchor, addition, { list = true } = {}) {
  const block = blockOf(text, anchor)
  if (!block) return null
  const before = text.slice(0, block.close).trimEnd()
  const comma = list && !/[,{[(]$/.test(before) ? "," : ""
  return `${before}${comma}\n${addition}\n${text.slice(block.close)}`
}

/** Where the block `anchor` opens begins and ends in `text`, or null. */
function blockOf(text, anchor) {
  const match =
    typeof anchor === "string"
      ? text.indexOf(anchor) < 0
        ? null
        : { index: text.indexOf(anchor), 0: anchor }
      : anchor.exec(text)
  if (!match) return null
  const open = match.index + match[0].length - 1
  if (!OPEN.includes(text[open])) return null
  const close = closerOf(text, open)
  return close < 0 ? null : { open, close }
}

/**
 * `text` with `entries` before the entry `entry` finds in the block `anchor`
 * opens — a list kept in an order, where the new ones belong ahead of a
 * known one rather than last. It holds however the formatter laid the list
 * out: each on a line of its own where the found entry starts one, else on
 * the found entry's line. Every one of `entries` carries its own comma. Null
 * when the anchor or the entry is not there.
 */
export function beforeEntry(text, anchor, entry, entries) {
  const block = blockOf(text, anchor)
  if (!block) return null
  const found = entry.exec(text.slice(block.open + 1, block.close))
  if (!found) return null
  const at = block.open + 1 + found.index
  const line = text.lastIndexOf("\n", at - 1) + 1
  const indent = text.slice(line, at)
  const added = [entries].flat()
  if (line > block.open && /^[ \t]*$/.test(indent)) {
    const lines = added.map((one) => `${indent}${one}\n`).join("")
    return `${text.slice(0, line)}${lines}${text.slice(line)}`
  }
  return `${text.slice(0, at)}${added.join(" ")} ${text.slice(at)}`
}

/**
 * `text` with `name` among what it imports by name from `source`, as given
 * when it already is. Null when nothing is imported by name from there.
 */
export function withNamedImport(text, name, source) {
  const escaped = source.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")
  const pattern = new RegExp(`import \\{([^}]*)\\} from "${escaped}"`)
  const found = pattern.exec(text)
  if (!found) return null
  if (new RegExp(`(^|[\\s,])${name}(?=[\\s,]|$)`).test(found[1])) return text
  const names = found[1].trim().replace(/,$/, "")
  return text.replace(
    pattern,
    () => `import {\n  ${names},\n  ${name},\n} from "${source}"`
  )
}

/** `text` with `line` after the last of its static imports; null with none. */
export function withImport(text, line) {
  const imports = [
    ...text.matchAll(/^(?:import [^\n]*|\}) from "[^"\n]+"[ \t]*$/gm),
  ]
  const last = imports.at(-1)
  if (!last) return null
  const end = last.index + last[0].length
  return `${text.slice(0, end)}\n${line}${text.slice(end)}`
}

/**
 * `text` with `rows` before the row `row` finds in the markdown table under
 * `heading`; null when the heading or the row is not there.
 */
export function beforeRow(text, heading, row, rows) {
  const lines = text.split("\n")
  const start = lines.findIndex((line) => line.trim() === heading)
  if (start < 0) return null
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].startsWith("## ")) return null
    if (row.test(lines[i])) {
      lines.splice(i, 0, ...[rows].flat())
      return lines.join("\n")
    }
  }
  return null
}

/** `text` with `row` after the last row of the markdown table under `heading`. */
export function intoTable(text, heading, row) {
  const lines = text.split("\n")
  const start = lines.findIndex((line) => line.trim() === heading)
  if (start < 0) return null
  let last = -1
  for (let i = start + 1; i < lines.length; i++) {
    if (lines[i].startsWith("|")) last = i
    else if (last >= 0 || lines[i].startsWith("## ")) break
  }
  if (last < 0) return null
  lines.splice(last + 1, 0, ...[row].flat())
  return lines.join("\n")
}

/** `text` with `line` added to its imports from `./modules/`, in path order. */
export function withModuleImport(text, line, path) {
  const imports = [
    ...text.matchAll(/^import .* from "(\.\/modules\/[^"]+)"$/gm),
  ]
  if (imports.length === 0) return null
  const next = imports.find(([, other]) => other > path)
  if (next) {
    return `${text.slice(0, next.index)}${line}\n${text.slice(next.index)}`
  }
  const last = imports.at(-1)
  const end = last.index + last[0].length
  return `${text.slice(0, end)}\n${line}${text.slice(end)}`
}

/** Applies `steps` in turn; null as soon as one finds nothing to change. */
export const chain =
  (...steps) =>
  (text) =>
    steps.reduce((current, step) => current && step(current), text)

/**
 * Two sets of edits as one: a file both edit gets the first's, then the
 * second's.
 */
export function merged(first, second) {
  const all = { ...first }
  for (const [path, edit] of Object.entries(second)) {
    all[path] = all[path] ? chain(all[path], edit) : edit
  }
  return all
}

/**
 * `text` with `replacement` in place of the one thing `pattern` finds; null
 * when it finds nothing, or when the replacement changes nothing.
 */
export function replaced(text, pattern, replacement) {
  if (!pattern.test(text)) return null
  const next = text.replace(pattern, replacement)
  return next === text ? null : next
}

/**
 * The SQL a new tenant table's migration needs after its `CREATE TABLE`:
 * row-level security, and `item_scope` re-created with one more branch.
 * `migrations` is the text of every migration so far, oldest first; the
 * function's latest definition is the last one among them.
 *
 * Null when that definition cannot be rebuilt safely: none exists, the
 * latest migration to define the function spells it in a way this does not
 * read (rebuilding from an older one would drop what it added), or its body
 * does not end where the new branch goes. The caller then stops before any
 * migration is written, rather than write one that silently lacks the branch.
 */
export function securitySql(names, migrations) {
  const definition =
    /CREATE (?:OR REPLACE )?FUNCTION (\w+)\.item_scope\(item_kind text, item_id uuid\)[\s\S]*?\$\$;/g
  const latest = migrations.findLast((sql) =>
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION[^;(]*\bitem_scope\b/i.test(sql)
  )
  const last = latest ? [...latest.matchAll(definition)].at(-1) : undefined
  if (!last) return null
  const [whole, schema] = last
  const branch = [
    "  UNION ALL",
    `  SELECT t.workspace_id, NULL::uuid FROM public.${names.snakes} t`,
    `  WHERE item_kind = '${names.snake}' AND t.id = item_id;`,
    "$$;",
  ].join("\n")
  const body = /;\s*\$\$;$/
  if (!body.test(whole)) return null
  const next = whole
    .replace(/^CREATE (?:OR REPLACE )?FUNCTION/, "CREATE OR REPLACE FUNCTION")
    .replace(body, () => `\n${branch}`)
  return [
    "--> statement-breakpoint",
    `-- ${names.Humans} are tenant rows (ADR-005): the runtime role sees and writes`,
    "-- only its Workspace's.",
    `SELECT ${schema}.enable_tenant_rls('public.${names.snakes}');`,
    "--> statement-breakpoint",
    `-- ${capital(names.a)} ${names.human} is an item a flat route names by id alone (ADR-006):`,
    "-- `item_scope` gains its branch, and `ItemKind` in workspaces.repository.ts",
    "-- its row. The signature and the return shape are unchanged, so the runtime",
    "-- role keeps its grant.",
    next,
    "",
  ].join("\n")
}

/** Every migration so far, oldest first, as text. */
export function migrationsOf(root) {
  return readdirSync(join(root, MIGRATIONS))
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .map((file) => readFileSync(join(root, MIGRATIONS, file), "utf8"))
}

/** Runs `command` in `root` with its output shown; throws when it fails. */
export function run(root, command, args) {
  const options = { cwd: root, stdio: "inherit" }
  // On Windows pnpm is a .cmd, which only a shell can start; one command
  // line, because Node warns when a shell is given separate arguments. A
  // word the shell would read as its own syntax — a route group's `(app)` —
  // is quoted.
  const word = (arg) => (/[\s()&^|<>]/.test(arg) ? `"${arg}"` : arg)
  const result =
    process.platform === "win32"
      ? spawnSync([command, ...args.map(word)].join(" "), {
          ...options,
          shell: true,
        })
      : spawnSync(command, args, options)
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} failed`)
  }
}

/**
 * What a run would write: `files` (path → its whole text) and each of
 * `edits` (path → edit) applied to the file as `root` holds it. `exists`
 * names a new file that is already there and `stale` an edit that no longer
 * applies; a run writes only when both are empty.
 */
export function planOf(root, files, edits) {
  const written = {}
  const exists = []
  const stale = []
  for (const [path, text] of Object.entries(files)) {
    if (existsSync(join(root, path))) exists.push(path)
    else written[path] = text
  }
  for (const [path, edit] of Object.entries(edits)) {
    const next = existsSync(join(root, path))
      ? edit(readFileSync(join(root, path), "utf8"))
      : null
    if (next === null) stale.push(path)
    else written[path] = next
  }
  return { written, exists, stale }
}

/** How many paths one prettier run is given. */
const FORMAT_BATCH = 25

/**
 * Writes a plan's files, then formats them as the repository's own are. A
 * file prettier has no parser for — an `.env.example` — is left as written.
 */
export function writePlan(root, written) {
  const paths = Object.keys(written)
  for (const [path, text] of Object.entries(written)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  // In batches: a resource with its web tier is more paths than one
  // Windows command line holds.
  for (let i = 0; i < paths.length; i += FORMAT_BATCH) {
    run(root, "pnpm", [
      "exec",
      "prettier",
      "--write",
      "--ignore-unknown",
      "--log-level",
      "warn",
      ...paths.slice(i, i + FORMAT_BATCH),
    ])
  }
  return paths
}

/**
 * Generates the migration `name` from the schema as it now stands and
 * appends `sql` to it; the new file's name. Throws when drizzle-kit wrote
 * none.
 */
export function addMigration(root, name, sql) {
  const before = new Set(readdirSync(join(root, MIGRATIONS)))
  run(root, "pnpm", ["--filter", "api", "db:generate", "--name", name])
  const [migration] = readdirSync(join(root, MIGRATIONS)).filter(
    (file) => file.endsWith(".sql") && !before.has(file)
  )
  if (!migration) return null
  const path = join(root, MIGRATIONS, migration)
  writeFileSync(path, `${readFileSync(path, "utf8").trimEnd()}\n${sql}`)
  return migration
}
