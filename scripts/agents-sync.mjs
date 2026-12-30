// Keeps the agent configuration that has to exist twice in step.
//
// Three coding agents read this repository, and they agree on AGENTS.md but
// not on where skills and MCP servers live. So each has one source, edited by
// hand, and copies this script writes:
//
//   .agents/skills/**   ->  .claude/skills/**      (Claude Code reads only this)
//   .mcp.json           ->  .cursor/mcp.json       (Cursor)
//   .mcp.json           ->  .codex/config.toml     (Codex, a marked block)
//
// `pnpm agents:sync` rewrites the copies. `--check` writes nothing and exits 1
// when one is stale, and `scripts/agents-sync.test.mjs` runs the same check
// in `pnpm guards`, so a copy cannot drift from its source unnoticed.
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const SELF = fileURLToPath(import.meta.url)
const ROOT = fileURLToPath(new URL("..", import.meta.url))

const SKILLS = ".agents/skills"
const SKILL_COPIES = ".claude/skills"
const MCP = ".mcp.json"
const CODEX = ".codex/config.toml"

export const BLOCK_START =
  "# >>> mcp servers: generated from .mcp.json by `pnpm agents:sync`"
export const BLOCK_END = "# <<< mcp servers"

/** Every file under `dir`, as paths relative to it, sorted. */
function filesUnder(dir) {
  if (!existsSync(dir)) return []
  const found = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      for (const inner of filesUnder(join(dir, entry.name))) {
        found.push(`${entry.name}/${inner}`)
      }
    } else {
      found.push(entry.name)
    }
  }
  return found.sort()
}

const key = (name) =>
  /^[A-Za-z0-9_-]+$/.test(name) ? name : JSON.stringify(name)

/** `.mcp.json`'s servers as Codex's `[mcp_servers.<name>]` tables. */
export function tomlOf(servers) {
  const tables = []
  for (const [name, server] of Object.entries(servers)) {
    const lines = [`[mcp_servers.${key(name)}]`]
    if (server.url) lines.push(`url = ${JSON.stringify(server.url)}`)
    if (server.command)
      lines.push(`command = ${JSON.stringify(server.command)}`)
    if (server.args?.length) {
      lines.push(
        `args = [${server.args.map((arg) => JSON.stringify(arg)).join(", ")}]`
      )
    }
    const env = Object.entries(server.env ?? {})
    if (env.length) {
      lines.push(
        `env = { ${env.map(([name, value]) => `${key(name)} = ${JSON.stringify(value)}`).join(", ")} }`
      )
    }
    tables.push(lines.join("\n"))
  }
  return tables.join("\n\n")
}

/** `config` with its generated block replaced, or added at the end. */
export function withBlock(config, body) {
  const block = `${BLOCK_START}\n${body}\n${BLOCK_END}\n`
  const start = config.indexOf(BLOCK_START)
  const end = config.indexOf(BLOCK_END)
  if (start >= 0 && end > start) {
    const after = config.slice(end + BLOCK_END.length).replace(/^\r?\n/, "")
    return `${config.slice(0, start)}${block}${after}`
  }
  const gap = config === "" ? "" : config.endsWith("\n") ? "\n" : "\n\n"
  return `${config}${gap}${block}`
}

/**
 * What the copies should hold, read from the sources under `root`:
 * `files` maps a repo-relative path to its content, `stale` lists copies
 * whose source is gone.
 */
export function expected(root = ROOT) {
  const files = new Map()
  const read = (path) => readFileSync(join(root, path), "utf8")

  const skills = filesUnder(join(root, SKILLS))
  for (const file of skills) {
    files.set(`${SKILL_COPIES}/${file}`, read(`${SKILLS}/${file}`))
  }
  const stale = filesUnder(join(root, SKILL_COPIES))
    .filter((file) => !skills.includes(file))
    .map((file) => `${SKILL_COPIES}/${file}`)

  if (existsSync(join(root, MCP))) {
    const mcp = read(MCP)
    files.set(".cursor/mcp.json", mcp)
    const config = existsSync(join(root, CODEX)) ? read(CODEX) : ""
    files.set(
      CODEX,
      withBlock(config, tomlOf(JSON.parse(mcp).mcpServers ?? {}))
    )
  }
  return { files, stale }
}

/** The copies that differ from what they should hold. */
export function drift(root = ROOT) {
  const { files, stale } = expected(root)
  const changed = []
  for (const [path, content] of files) {
    const full = join(root, path)
    if (!existsSync(full) || readFileSync(full, "utf8") !== content) {
      changed.push(path)
    }
  }
  return { changed, stale, files }
}

function main() {
  const check = process.argv.includes("--check")
  const { changed, stale, files } = drift()
  if (changed.length + stale.length === 0) {
    process.stdout.write("Agent config copies are up to date.\n")
    return
  }
  if (check) {
    process.stderr.write(
      `These copies are out of date; run \`pnpm agents:sync\`:\n${[...changed, ...stale].map((path) => `  ${path}`).join("\n")}\n`
    )
    process.exitCode = 1
    return
  }
  for (const path of changed) {
    mkdirSync(dirname(join(ROOT, path)), { recursive: true })
    writeFileSync(join(ROOT, path), files.get(path))
    process.stdout.write(`wrote   ${path}\n`)
  }
  for (const path of stale) {
    rmSync(join(ROOT, path))
    process.stdout.write(`removed ${path}\n`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) main()
