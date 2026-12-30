// What the agent hooks enforce, as pure functions: `before-tool.mjs` and
// `after-edit.mjs` read a tool call from the agent and ask these. Each rule is
// one the repository already states in AGENTS.md; a hook only makes it
// impossible to miss. Paths are repo-relative, with forward slashes.

/** Files a tool writes, never a person or an agent. */
const GENERATED = [
  [
    /^apps\/api\/drizzle\/meta\//,
    "drizzle-kit owns the migration journal and snapshots. Change the schema under apps/api/src/database/schema and run `pnpm --filter api db:generate --name <change>`.",
  ],
  [
    /^pnpm-lock\.yaml$/,
    "pnpm writes the lockfile. Run `pnpm install`, or `pnpm add <package> --filter <workspace>`.",
  ],
  [
    /^apps\/api\/openapi\.json$/,
    "The OpenAPI contract is generated from the controllers. Run `pnpm --filter api openapi`.",
  ],
  [
    /^\.claude\/skills\//,
    "This is a copy. Edit the skill under .agents/skills/, then run `pnpm agents:sync`.",
  ],
  [
    /^\.cursor\/mcp\.json$/,
    "This is a copy. Edit .mcp.json, then run `pnpm agents:sync`.",
  ],
]

/** A local env file: `.env`, `.env.local`, `.env.production`; not the example. */
const ENV_FILE = /(^|\/)\.env(\.(?!example$)[^/]+)?$/

/** A migration's SQL. */
const MIGRATION = /^apps\/api\/drizzle\/[^/]+\.sql$/

/**
 * Why an edit to `path` is refused, or null. `committed` answers whether the
 * file is already in the last commit, and is only asked for a migration.
 */
export function editProblem(path, committed = () => false) {
  if (ENV_FILE.test(path)) {
    return `${path} holds this machine's secrets, so agents do not read or write it. Add a new key to the .env.example beside it and run \`pnpm env:init\`, which appends it; \`pnpm env:status\` lists what is set. For a real secret, ask the user to add it.`
  }
  for (const [pattern, why] of GENERATED) {
    if (pattern.test(path)) return `${path} is generated. ${why}`
  }
  if (MIGRATION.test(path) && committed(path)) {
    return `${path} is a committed migration, and a migration that may have run is never edited. Change the schema and generate a new one: \`pnpm --filter api db:generate --name <change>\`.`
  }
  return null
}

/** Programs that run a package script or a package's binary. */
const RUNNERS = new Set(["pnpm", "npm", "yarn", "bun", "npx", "turbo"])

/** Programs that print a file or write one, in a POSIX shell or PowerShell. */
const FILE_PROGRAMS = new Set([
  "cat",
  "type",
  "less",
  "more",
  "head",
  "tail",
  "bat",
  "nl",
  "strings",
  "grep",
  "rg",
  "sed",
  "awk",
  "source",
  ".",
  "tee",
  "get-content",
  "gc",
  "select-string",
  "sls",
  "set-content",
  "add-content",
  "out-file",
  "tee-object",
])

/**
 * A shell line without what it merely carries: a heredoc's body and any
 * quoted text with a space in it — a commit message, a search pattern. A
 * quoted single word stays, unquoted, since quoting a flag does not disarm
 * it.
 */
function bare(line) {
  const unquoted = (_, body) => (/\s/.test(body) ? " " : body)
  return line
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\2(?=\n|$)/g, " ")
    .replace(/'([^']*)'/g, unquoted)
    .replace(/"((?:[^"\\]|\\.)*)"/g, unquoted)
}

/**
 * Each command of a shell line: the `NAME=value` settings in front of it and
 * its words. Only a line that starts with a program counts: text a command
 * merely carries - a heredoc's body, a quoted message, a search pattern - is
 * not a command, so naming `db:push` in a commit message or a document is
 * never refused.
 */
function commandsOf(line) {
  return bare(line)
    .split(/\n|;|&&|\|\||\|/)
    .map((part) => part.trim().split(/\s+/))
    .map((all) => {
      // `NAME=value` settings and `corepack` come before the program.
      let first = 0
      while (/^[A-Za-z_]\w*=/.test(all[first] ?? "")) first += 1
      const sets = all.slice(0, first)
      if (all[first] === "corepack") first += 1
      const words = all.slice(first).map((word) => word.replace(/\.cmd$/, ""))
      return { sets, words }
    })
    .filter(({ words }) => words.length > 0 && words[0] !== "")
}

/** A git command's subcommand: the first word that is not an option. */
function gitSubcommand(words) {
  for (let at = 1; at < words.length; at += 1) {
    const word = words[at]
    // `-c name=value` and `-C path` take the next word.
    if (word === "-c" || word === "-C") at += 1
    else if (!word.startsWith("-")) return word
  }
  return null
}

/** Whether a git command is told to leave the commit hooks out. */
function skipsHooks(sets, words) {
  if (words.includes("--no-verify")) return true
  // `-n` is `--no-verify` for a commit, alone or among other short flags.
  if (
    gitSubcommand(words) === "commit" &&
    words.some((word) => /^-[A-Za-z]*n[A-Za-z]*$/.test(word))
  )
    return true
  // Husky stands down for `HUSKY=0`, git for another hooks directory.
  return (
    sets.includes("HUSKY=0") ||
    words.some((word) => /^core\.hookspath=/i.test(word))
  )
}

/** The env file a command reads or writes, or null. */
function envFileOf(words) {
  const path = (word) =>
    word
      .replace(/^\d?[<>]+/, "")
      .replace(/\\/g, "/")
      .replace(/^\.\//, "")
  const isEnv = (word) => word !== "" && ENV_FILE.test(path(word))
  const reads = FILE_PROGRAMS.has(words[0].toLowerCase())
  for (const [at, word] of words.entries()) {
    if (at === 0) continue
    // `> file`, `>> file` and `>file` write it, whatever the program.
    const redirected =
      /^\d?[<>]+/.test(word) || /^\d?[<>]+$/.test(words[at - 1])
    if ((reads || redirected) && isEnv(word)) return path(word)
  }
  return null
}

/** Why a shell command is refused, or null. */
export function commandProblem(command) {
  for (const { sets, words } of commandsOf(command)) {
    const kit = words.indexOf("drizzle-kit")
    const pushes =
      (RUNNERS.has(words[0]) && words.includes("db:push")) ||
      (kit >= 0 &&
        (kit === 0 || RUNNERS.has(words[0])) &&
        words[kit + 1] === "push")
    if (pushes) {
      return "`db:push` changes the database without a migration, so the next deploy has nothing to apply. Generate one instead: `pnpm --filter api db:generate --name <change>`, review the SQL, then `pnpm db:migrate`."
    }
    if (words[0] === "git" && skipsHooks(sets, words)) {
      return "`--no-verify` skips the commit hooks, which are this repository's lint, format and commit-message gate. Fix what the hook reports and commit again."
    }
    const envFile = envFileOf(words)
    if (envFile) return editProblem(envFile)
  }
  return null
}

/**
 * What an edit to `path` leaves to do, as `[id, text]` pairs. The id lets a
 * session hear each reminder once.
 */
export function remindersFor(path) {
  const found = []
  const add = (id, text) => found.push([id, text])

  if (/^apps\/api\/src\/database\/schema\/.+\.ts$/.test(path)) {
    add(
      "schema",
      "The database schema changed. Generate the migration (`pnpm --filter api db:generate --name <change>`), review its SQL under apps/api/drizzle/, then `pnpm db:migrate`. A new table that holds a Workspace's rows needs `enable_tenant_rls` in that same migration; `pnpm gen:resource` writes all of it."
    )
  }
  if (MIGRATION.test(path)) {
    add(
      "migration",
      "A migration changed. Apply it with `pnpm db:migrate`, and commit it together with the schema file it came from."
    )
  }
  if (/^packages\/shared\/src\//.test(path)) {
    add(
      "shared",
      "packages/shared changed. The apps import its build: run `pnpm --filter @acme/shared build`, and restart the API if it is running."
    )
  }
  if (/^apps\/api\/src\/.+\.controller\.ts$/.test(path)) {
    add(
      "routes",
      "A controller changed. A new or changed route needs its row in the API routes table of docs/architecture/00-registry.md, and `pnpm --filter api openapi` to rewrite the contract."
    )
  }
  if (/^apps\/(api\/src\/config|web\/lib)\/env\.ts$/.test(path)) {
    add(
      "env",
      "An env schema changed. A new variable also goes in the .env.example, the registry's environment table and `globalEnv` in turbo.json; `pnpm env:init` then adds it to this machine's env file. The `add-env-var` skill has the checklist."
    )
  }
  if (/^apps\/web\/app\/.+\/page\.tsx$/.test(path)) {
    add(
      "page",
      "A page changed. A new route needs its row in apps/web/lib/routes.ts and the registry's Web routes table, its own loading.tsx and error.tsx, and a specimen of each new state in /design-system."
    )
  }
  if (/^(\.agents\/skills\/|\.mcp\.json$)/.test(path)) {
    add(
      "agents",
      "Agent config changed. Run `pnpm agents:sync` to rewrite the copies other agents read; `pnpm guards` fails while they differ."
    )
  }
  return found
}

/** A hook's `file_path` as a repo-relative path, or null when it is outside. */
export function repoPath(root, file) {
  if (typeof file !== "string" || file === "") return null
  const norm = (value) => value.replace(/\\/g, "/").replace(/\/+$/, "")
  const base = norm(root)
  const full = norm(file)
  const same =
    process.platform === "win32"
      ? full.toLowerCase().startsWith(`${base.toLowerCase()}/`)
      : full.startsWith(`${base}/`)
  if (same) return full.slice(base.length + 1)
  // A relative path is relative to the repository.
  return /^([A-Za-z]:)?\//.test(full) ? null : full.replace(/^\.\//, "")
}
