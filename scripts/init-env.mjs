// Creates each workspace's local env file from its .env.example and generates
// the secrets that must differ per machine. Idempotent: a value in an existing
// file is never changed, so running `pnpm env:init` again is always safe. A key
// the example gained since the file was written is appended with the example's
// value, which is how a new variable reaches a machine that is already set up.
//
// `pnpm env:status` (this script with --status) lists every key and whether it
// is set, and never prints a value: it is how an agent, which is not allowed to
// read an env file, sees what a machine has.
import { randomBytes } from "node:crypto"
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join, relative, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const SELF = fileURLToPath(import.meta.url)
const root = fileURLToPath(new URL("..", import.meta.url))

// Mirrors the globs in pnpm-workspace.yaml. The repo root is scanned too, in
// case a root-level .env.example is ever added.
const workspaceGroups = ["apps", "packages"]

// Next.js reads .env.local; everything else uses a plain .env.
const nextConfigs = ["next.config.ts", "next.config.js", "next.config.mjs"]

// Keys whose value has to be unique per machine. A committed .env.example never
// holds a real one, so its line - commented out or not - is replaced with a
// freshly generated value. `k1` is the first key id of the rotation format the
// API's env schema validates: comma-separated <id>:<base64 of 32 bytes>.
const generators = {
  APP_ENCRYPTION_KEY: () => `k1:${randomBytes(32).toString("base64")}`,
}

/** A line that sets a key, and one that only shows it commented out. */
const SET = /^[ \t]*([A-Z][A-Z0-9_]*)=(.*)$/
const SHOWN = /^[ \t]*#[ \t]*([A-Z][A-Z0-9_]*)=/

function workspaceDirs() {
  const dirs = [root]
  for (const group of workspaceGroups) {
    const groupPath = join(root, group)
    if (!existsSync(groupPath)) continue
    for (const entry of readdirSync(groupPath, { withFileTypes: true })) {
      if (entry.isDirectory()) dirs.push(join(groupPath, entry.name))
    }
  }
  return dirs
}

function targetFor(dir) {
  const isNextApp = nextConfigs.some((file) => existsSync(join(dir, file)))
  return join(dir, isNextApp ? ".env.local" : ".env")
}

export function fillSecrets(contents) {
  let filled = contents
  const keys = []
  if (filled.includes("replace-with-runtime-password")) {
    filled = filled.replace(
      "replace-with-runtime-password",
      randomBytes(32).toString("hex")
    )
    keys.push("DATABASE_URL runtime password")
  }
  for (const [key, generate] of Object.entries(generators)) {
    const line = new RegExp(`^[ \t]*#?[ \t]*${key}=.*$`, "m")
    if (!line.test(filled)) continue
    filled = filled.replace(line, `${key}=${generate()}`)
    keys.push(key)
  }
  return { contents: filled, keys }
}

/**
 * Every key a file names, with whether it is set: `set` (a value), `empty`
 * (the key with nothing after it) or `off` (shown, commented out).
 */
export function keysOf(contents) {
  const keys = new Map()
  for (const line of contents.split(/\r?\n/)) {
    const set = SET.exec(line)
    if (set) keys.set(set[1], set[2].trim() ? "set" : "empty")
    const shown = SHOWN.exec(line)
    if (shown && !keys.has(shown[1])) keys.set(shown[1], "off")
  }
  return keys
}

/**
 * The lines an existing env file is missing: each key the example sets that
 * the file does not name at all, commented out or not. A key the example only
 * shows commented out is optional, and stays the reader's to add.
 */
export function missingLines(template, existing) {
  const have = keysOf(existing)
  const lines = []
  for (const line of template.split(/\r?\n/)) {
    const set = SET.exec(line)
    if (set && !have.has(set[1])) lines.push(line.trim())
  }
  return lines
}

/** `existing` with the missing lines appended, and the keys that were added. */
export function withMissing(template, existing) {
  const lines = missingLines(template, existing)
  if (lines.length === 0) return { contents: existing, keys: [] }
  const filled = fillSecrets(lines.join("\n")).contents
  const gap = existing.endsWith("\n") ? "" : "\n"
  return {
    contents: `${existing}${gap}\n# Added by \`pnpm env:init\` from .env.example.\n${filled}\n`,
    keys: lines.map((line) => SET.exec(line)[1]),
  }
}

/** One file's keys against its example's, for `--status`. */
export function statusOf(template, existing) {
  const wanted = keysOf(template)
  const have = existing === null ? new Map() : keysOf(existing)
  const rows = []
  for (const [key, inExample] of wanted) {
    const state = have.get(key)
    rows.push({
      key,
      state:
        state === "set"
          ? "set"
          : state === "empty"
            ? "empty"
            : inExample === "off"
              ? "off (optional)"
              : "missing",
    })
  }
  for (const [key, state] of have) {
    if (!wanted.has(key)) rows.push({ key, state: `${state}, not in example` })
  }
  return rows
}

function label(path) {
  return relative(root, path).split("\\").join("/")
}

function pairs() {
  const found = []
  for (const dir of workspaceDirs()) {
    const template = join(dir, ".env.example")
    if (existsSync(template)) found.push({ template, target: targetFor(dir) })
  }
  return found
}

function status() {
  for (const { template, target } of pairs()) {
    const existing = existsSync(target) ? readFileSync(target, "utf8") : null
    console.log(
      existing === null
        ? `${label(target)} (not created yet: pnpm env:init)`
        : label(target)
    )
    for (const { key, state } of statusOf(
      readFileSync(template, "utf8"),
      existing
    )) {
      console.log(`  ${key.padEnd(40)} ${state}`)
    }
  }
}

function init() {
  let created = 0
  let updated = 0
  let skipped = 0

  for (const { template, target } of pairs()) {
    const example = readFileSync(template, "utf8")
    if (existsSync(target)) {
      const { contents, keys } = withMissing(
        example,
        readFileSync(target, "utf8")
      )
      if (keys.length === 0) {
        console.log(`skip    ${label(target)} (already exists)`)
        skipped += 1
      } else {
        writeFileSync(target, contents)
        console.log(`updated ${label(target)} (added ${keys.join(", ")})`)
        updated += 1
      }
      continue
    }

    const { contents, keys } = fillSecrets(example)
    writeFileSync(target, contents)
    const generated = keys.length > 0 ? ` (generated ${keys.join(", ")})` : ""
    console.log(`created ${label(target)}${generated}`)
    created += 1
  }

  if (created + updated + skipped === 0) {
    console.log("no .env.example files found - nothing to do")
  } else {
    const added = updated > 0 ? `, ${updated} given new keys` : ""
    console.log(`${created} created${added}, ${skipped} left alone`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  if (process.argv.includes("--status")) status()
  else init()
}
