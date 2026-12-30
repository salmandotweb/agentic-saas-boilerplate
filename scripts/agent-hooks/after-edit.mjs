// Runs after an agent edits a file (a PostToolUse hook, wired in
// .claude/settings.json). It tells the agent what the edit leaves to do - a
// migration to generate, a package to rebuild, a registry row - once per
// session each, as context the agent reads. It starts no process and changes
// no file, so it costs nothing to run on every edit.
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

import { remindersFor, repoPath } from "./rules.mjs"

const ROOT = fileURLToPath(new URL("../..", import.meta.url))

async function input() {
  let text = ""
  for await (const chunk of process.stdin) text += chunk
  return JSON.parse(text)
}

try {
  const call = await input()
  const path = repoPath(ROOT, call.tool_input?.file_path)
  const session = String(call.session_id ?? "").replace(/[^A-Za-z0-9-]/g, "")
  const seenFile = join(tmpdir(), `agent-reminders-${session || "none"}.json`)
  const seen = existsSync(seenFile)
    ? JSON.parse(readFileSync(seenFile, "utf8"))
    : []

  const fresh = path
    ? remindersFor(path).filter(([id]) => !seen.includes(id))
    : []
  if (fresh.length > 0) {
    if (session) {
      writeFileSync(
        seenFile,
        JSON.stringify([...seen, ...fresh.map(([id]) => id)])
      )
    }
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: "PostToolUse",
          additionalContext: fresh.map(([, text]) => text).join("\n"),
        },
      })
    )
  }
} catch {
  // A reminder is a courtesy: never fail the edit over it.
}
