// Runs before an agent edits a file or runs a shell command (a PreToolUse
// hook, wired in .claude/settings.json). It refuses the few actions the
// repository never wants - see rules.mjs - by exiting 2 with the reason on
// stderr, which the agent reads and acts on. Anything else exits 0. A fault
// in this script lets the call through: a broken guard must not stop work.
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

import { commandProblem, editProblem, repoPath } from "./rules.mjs"

const ROOT = fileURLToPath(new URL("../..", import.meta.url))

async function input() {
  let text = ""
  for await (const chunk of process.stdin) text += chunk
  return JSON.parse(text)
}

/** Whether the last commit has this file. */
function committed(path) {
  const result = spawnSync("git", ["cat-file", "-e", `HEAD:${path}`], {
    cwd: ROOT,
    stdio: "ignore",
  })
  return result.status === 0
}

try {
  const call = await input()
  const args = call.tool_input ?? {}
  const path = repoPath(ROOT, args.file_path)
  const problem =
    typeof args.command === "string"
      ? commandProblem(args.command)
      : path
        ? editProblem(path, committed)
        : null
  if (problem) {
    process.stderr.write(`${problem}\n`)
    process.exit(2)
  }
} catch {
  // Unreadable input: nothing to judge.
}
