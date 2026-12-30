import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

import {
  commandProblem,
  editProblem,
  remindersFor,
  repoPath,
} from "./agent-hooks/rules.mjs"
import { notesFor, stillUnnamed } from "./agent-hooks/session-start.mjs"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

/** Runs a hook script the way an agent does: one JSON object on stdin. */
function hook(script, input) {
  return spawnSync(
    process.execPath,
    [join(ROOT, "scripts/agent-hooks", script)],
    {
      input: typeof input === "string" ? input : JSON.stringify(input),
      encoding: "utf8",
    }
  )
}

test("keeps agents out of a machine's env files, not the examples", () => {
  for (const path of [
    ".env",
    "apps/api/.env",
    "apps/web/.env.local",
    "apps/api/.env.production",
  ]) {
    assert.match(editProblem(path), /secrets/, path)
  }
  for (const path of [
    "apps/api/.env.example",
    "apps/web/.env.example",
    "apps/api/src/config/env.ts",
    "docs/environment.md",
  ]) {
    assert.equal(editProblem(path), null, path)
  }
})

test("refuses an edit to a generated file, and names the command", () => {
  assert.match(editProblem("pnpm-lock.yaml"), /pnpm install/)
  assert.match(
    editProblem("apps/api/openapi.json"),
    /pnpm --filter api openapi/
  )
  assert.match(
    editProblem("apps/api/drizzle/meta/_journal.json"),
    /db:generate/
  )
  assert.match(
    editProblem(".claude/skills/verify/SKILL.md"),
    /\.agents\/skills.*pnpm agents:sync/
  )
  assert.match(editProblem(".cursor/mcp.json"), /\.mcp\.json/)
  assert.equal(editProblem(".agents/skills/verify/SKILL.md"), null)
  assert.equal(editProblem(".mcp.json"), null)
})

test("lets a new migration be edited and refuses a committed one", () => {
  const path = "apps/api/drizzle/0004_add_notes.sql"
  assert.equal(
    editProblem(path, () => false),
    null
  )
  assert.match(
    editProblem(path, () => true),
    /committed migration/
  )
  // Only a migration is looked up in git.
  let asked = 0
  editProblem("apps/api/src/main.ts", () => (asked += 1))
  assert.equal(asked, 0)
})

test("refuses db:push and a commit that skips its hooks", () => {
  assert.match(commandProblem("pnpm db:push"), /without a migration/)
  assert.match(commandProblem("pnpm --filter api db:push"), /db:generate/)
  assert.match(commandProblem("npx drizzle-kit push"), /db:migrate/)
  assert.match(commandProblem('git commit --no-verify -m "x"'), /commit hooks/)
  assert.match(
    commandProblem("git push origin main --no-verify"),
    /commit hooks/
  )
  assert.match(commandProblem("cd apps/api && pnpm db:push"), /db:generate/)
  assert.match(
    commandProblem("DATABASE_URL=postgres://x corepack pnpm db:push"),
    /db:generate/
  )
  assert.match(commandProblem("pnpm exec drizzle-kit push"), /db:generate/)
  assert.match(commandProblem("drizzle-kit.cmd push --force"), /db:generate/)
  for (const command of [
    // Naming a refused command is not running it.
    'git commit -m "docs: say why pnpm db:push is refused"',
    "cat > notes.md <<'EOF'\nNever run `db:push` or --no-verify here.\nEOF",
    'grep -rn "db:push" docs',
    "echo drizzle-kit push",
    "pnpm --filter api exec drizzle-kit generate --name push_tokens",
    "pnpm db:migrate",
    "pnpm --filter api db:generate --name add_notes",
    'git commit -m "feat: notes"',
    "pnpm verify",
    "curl --no-verify-peer https://example.com",
  ]) {
    assert.equal(commandProblem(command), null, command)
  }
})

test("refuses every way of leaving the commit hooks out", () => {
  for (const command of [
    'git commit -n -m "x"',
    'git commit -anm "x"',
    'HUSKY=0 git commit -m "x"',
    'git -c core.hooksPath=/dev/null commit -m "x"',
    // Quoting a flag does not disarm it.
    'git commit "--no-verify" -m x',
    'pnpm "db:push"',
  ]) {
    assert.ok(commandProblem(command), command)
  }
  for (const command of [
    // A message that names the flag, and `-n` where it means something else.
    'git commit -m "docs: why --no-verify is refused here"',
    "git log -n 5 --grep commit",
    "git push -n origin main",
    "git commit --amend --no-edit",
  ]) {
    assert.equal(commandProblem(command), null, command)
  }
})

test("refuses a shell command that reads or writes a local env file", () => {
  for (const command of [
    "cat apps/api/.env",
    "grep -c KEY apps/api/.env",
    "Get-Content apps\\api\\.env",
    "echo X=1 >> apps/api/.env",
    "echo X=1 >apps/web/.env.local",
    "printf x | tee apps/api/.env",
    "source .env",
  ]) {
    assert.match(commandProblem(command), /secrets/, command)
  }
  for (const command of [
    // Asking whether it is there, the example, and the scripts that own it.
    "ls -la apps/api/.env",
    "test -f apps/api/.env",
    "cat apps/api/.env.example",
    "git check-ignore apps/api/.env",
    "pnpm env:init",
    "pnpm env:status",
    'git commit -m "fix: read apps/api/.env keys by name"',
    "rg -n env apps/web/lib/env.ts",
    "echo done > out.txt",
  ]) {
    assert.equal(commandProblem(command), null, command)
  }
})

test("the guard is wired to every tool that edits or runs a command", () => {
  const { hooks } = JSON.parse(
    readFileSync(join(ROOT, ".claude/settings.json"), "utf8")
  )
  const tools = hooks.PreToolUse.flatMap((entry) => entry.matcher.split("|"))
  // PowerShell is the shell tool on Windows.
  for (const tool of ["Edit", "Write", "Bash", "PowerShell"]) {
    assert.ok(tools.includes(tool), `the guard runs before ${tool}`)
  }
})

test("says what an edit leaves to do", () => {
  const ids = (path) => remindersFor(path).map(([id]) => id)
  assert.deepEqual(ids("apps/api/src/database/schema/notes.ts"), ["schema"])
  assert.deepEqual(ids("apps/api/drizzle/0004_add_notes.sql"), ["migration"])
  assert.deepEqual(ids("packages/shared/src/schemas/note.ts"), ["shared"])
  assert.deepEqual(ids("apps/api/src/modules/notes/notes.controller.ts"), [
    "routes",
  ])
  assert.deepEqual(ids("apps/api/src/config/env.ts"), ["env"])
  assert.deepEqual(ids("apps/web/lib/env.ts"), ["env"])
  assert.deepEqual(ids("apps/web/app/(app)/notes/page.tsx"), ["page"])
  assert.deepEqual(ids(".agents/skills/verify/SKILL.md"), ["agents"])
  assert.deepEqual(ids(".mcp.json"), ["agents"])
  assert.deepEqual(ids("apps/api/src/modules/notes/notes.service.ts"), [])
  assert.deepEqual(ids("README.md"), [])
})

test("names only commands and files the repository has", () => {
  const scripts = JSON.parse(
    readFileSync(join(ROOT, "package.json"), "utf8")
  ).scripts
  const texts = [
    ...[
      "apps/api/src/database/schema/a.ts",
      "apps/api/drizzle/0001_a.sql",
      "packages/shared/src/a.ts",
      "apps/api/src/a.controller.ts",
      "apps/web/lib/env.ts",
      "apps/web/app/a/page.tsx",
      ".mcp.json",
    ].flatMap((path) => remindersFor(path).map(([, text]) => text)),
    editProblem(".env"),
    editProblem("pnpm-lock.yaml"),
    editProblem("apps/api/openapi.json"),
    commandProblem("pnpm db:push"),
    ...notesFor({ installed: false, hasEnv: false, briefBlank: true }),
  ].join("\n")

  for (const [, name] of texts.matchAll(/`pnpm ([a-z]+:[a-z:]+)[ `]/g)) {
    assert.ok(name in scripts, `pnpm ${name} is a root script`)
  }
  for (const [, path] of texts.matchAll(
    /((?:docs|apps|scripts|packages)\/[\w./-]+\.(?:md|ts|mjs|json))/g
  )) {
    assert.ok(existsSync(join(ROOT, path)), `${path} exists`)
  }
})

test("reads a tool's path wherever the repository is", () => {
  assert.equal(
    repoPath("/home/me/app", "/home/me/app/apps/api/.env"),
    "apps/api/.env"
  )
  assert.equal(repoPath("/home/me/app/", "/home/me/app/a.ts"), "a.ts")
  assert.equal(repoPath("/home/me/app", "/home/me/other/a.ts"), null)
  assert.equal(repoPath("/home/me/app", "/home/me/app-two/a.ts"), null)
  assert.equal(
    repoPath("C:\\work\\app", "C:\\work\\app\\apps\\web\\a.tsx"),
    "apps/web/a.tsx"
  )
  assert.equal(repoPath("/home/me/app", "./apps/a.ts"), "apps/a.ts")
  assert.equal(repoPath("/home/me/app", undefined), null)
  assert.equal(repoPath("/home/me/app", ""), null)
})

test("says how to set up a fresh clone, and nothing once it is", () => {
  const fresh = notesFor({ installed: false, hasEnv: false, briefBlank: true })
  assert.equal(fresh.length, 2)
  assert.match(fresh[0], /node scripts\/bootstrap\.mjs/)
  assert.match(fresh[1], /kickoff/)
  assert.match(
    notesFor({ installed: true, hasEnv: false, briefBlank: false })[0],
    /bootstrap/
  )
  assert.deepEqual(
    notesFor({ installed: true, hasEnv: true, briefBlank: false }),
    []
  )
})

test("says to name a project that was installed but never set up", () => {
  // What a cloud agent's image, or `pnpm install` by hand, leaves behind.
  const [note, ...rest] = notesFor({
    installed: true,
    hasEnv: true,
    briefBlank: false,
    unnamed: true,
  })
  assert.match(note, /placeholder name/)
  assert.match(note, /node scripts\/bootstrap\.mjs --name/)
  assert.deepEqual(rest, [])
  // A clone with nothing installed hears the one setup note, not two.
  assert.equal(
    notesFor({
      installed: false,
      hasEnv: false,
      briefBlank: false,
      unnamed: true,
    }).length,
    1
  )

  const rename = 'export const PLACEHOLDER = { name: "Acme", slug: "acme" }'
  assert.equal(stillUnnamed(rename, 'export const APP_NAME = "Acme"'), true)
  assert.equal(
    stillUnnamed(rename, 'export const APP_NAME = "Northwind"'),
    false
  )
  assert.equal(stillUnnamed("", 'export const APP_NAME = "Acme"'), false)
})

test("the edit guard blocks with exit 2 and the reason, and passes the rest", () => {
  const blocked = hook("before-tool.mjs", {
    tool_name: "Write",
    tool_input: { file_path: join(ROOT, "apps", "api", ".env") },
  })
  assert.equal(blocked.status, 2)
  assert.match(blocked.stderr, /apps\/api\/\.env holds this machine's secrets/)

  const command = hook("before-tool.mjs", {
    tool_name: "Bash",
    tool_input: { command: "pnpm db:push" },
  })
  assert.equal(command.status, 2)
  assert.match(command.stderr, /db:generate/)

  for (const input of [
    { tool_name: "Edit", tool_input: { file_path: join(ROOT, "README.md") } },
    { tool_name: "Bash", tool_input: { command: "pnpm verify" } },
    { tool_name: "Edit", tool_input: { file_path: "/somewhere/else/.env" } },
    { tool_name: "Edit", tool_input: {} },
    "not json",
  ]) {
    const passed = hook("before-tool.mjs", input)
    assert.equal(passed.status, 0, JSON.stringify(input))
    assert.equal(passed.stderr, "")
  }
})

test("the edit guard knows a committed migration from a new one", (t) => {
  // A copy with no history (a zip, a fresh `git init`) has no committed
  // migration to protect yet.
  const history = spawnSync(
    "git",
    ["cat-file", "-e", "HEAD:apps/api/drizzle/0000_init.sql"],
    { cwd: ROOT, stdio: "ignore" }
  )
  if (history.status !== 0) return t.skip("no git history")
  const edit = (file) =>
    hook("before-tool.mjs", {
      tool_name: "Edit",
      tool_input: { file_path: join(ROOT, "apps/api/drizzle", file) },
    })
  assert.equal(edit("0000_init.sql").status, 2)
  assert.equal(edit("9999_not_written_yet.sql").status, 0)
})

test("the reminder speaks once a session, as context for the agent", () => {
  const session = `test-${process.pid}-${Date.now()}`
  const input = {
    session_id: session,
    tool_name: "Edit",
    tool_input: { file_path: join(ROOT, "packages/shared/src/index.ts") },
  }
  const first = hook("after-edit.mjs", input)
  assert.equal(first.status, 0)
  const said = JSON.parse(first.stdout).hookSpecificOutput
  assert.equal(said.hookEventName, "PostToolUse")
  assert.match(said.additionalContext, /pnpm --filter @acme\/shared build/)

  assert.equal(hook("after-edit.mjs", input).stdout, "")
  assert.equal(
    hook("after-edit.mjs", {
      ...input,
      tool_input: { file_path: join(ROOT, "README.md") },
    }).stdout,
    ""
  )
  assert.equal(hook("after-edit.mjs", "not json").status, 0)
})

test("the settings file wires each hook to a script that exists", () => {
  const settings = JSON.parse(
    readFileSync(join(ROOT, ".claude/settings.json"), "utf8")
  )
  const wired = Object.values(settings.hooks)
    .flat()
    .flatMap((entry) => entry.hooks)
  assert.equal(wired.length, 3)
  for (const { command, args } of wired) {
    // No shell: `node` and one path, so the same line runs on every platform.
    assert.equal(command, "node")
    assert.equal(args.length, 1)
    const script = args[0].replace("${CLAUDE_PROJECT_DIR}/", "")
    assert.ok(existsSync(join(ROOT, script)), script)
  }
  // The project file adds refusals and never grants a permission: what an
  // agent may run without asking is each developer's own choice.
  assert.deepEqual(Object.keys(settings.permissions), ["deny"])
  for (const rule of settings.permissions.deny) {
    assert.match(rule, /^Read\(\*\*\/\.env/)
    assert.doesNotMatch(rule, /example/)
  }
})
