// Runs when an agent session starts (a SessionStart hook, wired in
// .claude/settings.json). What it prints becomes context for the agent: the
// one thing a fresh clone needs before anything else, and nothing at all once
// the project is set up and its brief is written. It only reads the disk.
import { existsSync, readFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const SELF = fileURLToPath(import.meta.url)
const ROOT = fileURLToPath(new URL("../..", import.meta.url))

/** What a session should hear, given what is on disk. */
export function notesFor({ installed, hasEnv, briefBlank, unnamed = false }) {
  const notes = []
  if (!installed || !hasEnv) {
    notes.push(
      'This clone is not set up yet. Run `node scripts/bootstrap.mjs --name "<Product>"` first (ask the user for the product name; `--keep-name` runs the template as it is). It installs, writes the env files, starts PostgreSQL, migrates and seeds, and prints the addresses. It is safe to repeat.'
    )
  } else if (unnamed) {
    // Installed, with env files, and still the template: a cloud agent's
    // image or a hand-run `pnpm install` gets a clone this far, and nothing
    // has renamed it or given it a database.
    notes.push(
      'This project still has the template\'s placeholder name. If the user is building a product on it, run `node scripts/bootstrap.mjs --name "<Product>"` before anything else (ask the user for the product name): it renames the project, starts PostgreSQL and migrates, and is safe to repeat. Add `--skip-db` only on a machine with no Docker at all. Skip this when the work is on the template itself.'
    )
  }
  if (briefBlank) {
    notes.push(
      "docs/BRIEF.md is still blank. Before building a feature, use the `kickoff` skill: it turns the user's idea into the brief, the first resources and the first feature."
    )
  }
  return notes
}

/**
 * Whether the product still carries the template's name. The placeholder is
 * read from the one script the rename leaves alone, never spelled here: this
 * file is renamed with the rest.
 */
export function stillUnnamed(renameScript, appConstants) {
  const placeholder = /PLACEHOLDER = \{ name: "([^"]+)"/.exec(renameScript)?.[1]
  const name = /APP_NAME = "([^"]+)"/.exec(appConstants)?.[1]
  return placeholder !== undefined && name === placeholder
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  try {
    const brief = join(ROOT, "docs/BRIEF.md")
    const read = (path) => readFileSync(join(ROOT, path), "utf8")
    const notes = notesFor({
      unnamed: stillUnnamed(
        read("scripts/init-project.mjs"),
        read("packages/shared/src/constants/app.ts")
      ),
      installed: existsSync(join(ROOT, "node_modules")),
      hasEnv:
        existsSync(join(ROOT, "apps/api/.env")) &&
        existsSync(join(ROOT, "apps/web/.env.local")),
      briefBlank:
        existsSync(brief) &&
        /^\*\*Status:\*\* blank/m.test(readFileSync(brief, "utf8")),
    })
    if (notes.length > 0) process.stdout.write(`${notes.join("\n")}\n`)
  } catch {
    // Nothing to say.
  }
}
