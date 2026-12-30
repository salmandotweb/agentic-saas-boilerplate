import assert from "node:assert/strict"
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

import {
  BLOCK_END,
  BLOCK_START,
  drift,
  expected,
  tomlOf,
  withBlock,
} from "./agents-sync.mjs"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

/** A throwaway repository holding `files`. */
function repo(files) {
  const root = mkdtempSync(join(tmpdir(), "agents-sync-"))
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), content)
  }
  return root
}

test("writes MCP servers as Codex's tables", () => {
  assert.equal(
    tomlOf({
      playwright: { command: "npx", args: ["-y", "@playwright/mcp@latest"] },
      "my server": {
        command: "node",
        args: ['say "hi"'],
        env: { API_URL: "http://localhost:4000" },
      },
      remote: { url: "https://example.com/mcp" },
    }),
    [
      "[mcp_servers.playwright]",
      'command = "npx"',
      'args = ["-y", "@playwright/mcp@latest"]',
      "",
      '[mcp_servers."my server"]',
      'command = "node"',
      'args = ["say \\"hi\\""]',
      'env = { API_URL = "http://localhost:4000" }',
      "",
      "[mcp_servers.remote]",
      'url = "https://example.com/mcp"',
    ].join("\n")
  )
  assert.equal(tomlOf({}), "")
})

test("adds its block to a config, then replaces only that block", () => {
  const first = withBlock("# mine\nlimit = 1\n", "[a]\nb = 1")
  assert.equal(
    first,
    `# mine\nlimit = 1\n\n${BLOCK_START}\n[a]\nb = 1\n${BLOCK_END}\n`
  )
  const second = withBlock(`${first}\n# after\n`, "[c]")
  assert.equal(
    second,
    `# mine\nlimit = 1\n\n${BLOCK_START}\n[c]\n${BLOCK_END}\n\n# after\n`
  )
  assert.equal(withBlock(second, "[c]"), second)
  assert.equal(withBlock("", "[a]"), `${BLOCK_START}\n[a]\n${BLOCK_END}\n`)
})

test("names every copy that is missing, changed or left behind", () => {
  const root = repo({
    ".agents/skills/one/SKILL.md": "---\nname: one\n---\n",
    ".agents/skills/one/notes/extra.md": "more\n",
    ".claude/skills/one/SKILL.md": "old\n",
    ".claude/skills/gone/SKILL.md": "removed upstream\n",
    ".mcp.json": '{ "mcpServers": { "a": { "command": "x" } } }\n',
  })
  try {
    const { changed, stale } = drift(root)
    assert.deepEqual(changed, [
      ".claude/skills/one/SKILL.md",
      ".claude/skills/one/notes/extra.md",
      ".cursor/mcp.json",
      ".codex/config.toml",
    ])
    assert.deepEqual(stale, [".claude/skills/gone/SKILL.md"])

    const { files } = expected(root)
    assert.equal(
      files.get(".cursor/mcp.json"),
      readFileSync(join(root, ".mcp.json"), "utf8")
    )
    assert.equal(
      files.get(".codex/config.toml"),
      `${BLOCK_START}\n[mcp_servers.a]\ncommand = "x"\n${BLOCK_END}\n`
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test("asks for nothing when a repository has no agent config", () => {
  const root = repo({ "README.md": "x\n" })
  try {
    assert.deepEqual(drift(root).changed, [])
    assert.deepEqual(drift(root).stale, [])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// The drift guard: a skill or an MCP server edited without `pnpm agents:sync`
// fails here, so no agent is left reading an older copy than another.
test("every copy in this repository matches its source", () => {
  const { changed, stale } = drift(ROOT)
  assert.deepEqual(
    [...changed, ...stale],
    [],
    "run `pnpm agents:sync` and commit the result"
  )
})

test("every skill says what it is and when to use it", () => {
  const { files } = expected(ROOT)
  const skills = [...files.keys()].filter((path) => path.endsWith("/SKILL.md"))
  assert.ok(skills.length >= 5)
  for (const path of skills) {
    const text = files.get(path)
    const folder = path.split("/").at(-2)
    const front = /^---\n([\s\S]*?)\n---\n/.exec(text)
    assert.ok(front, `${path} starts with frontmatter`)
    assert.match(front[1], new RegExp(`^name: ${folder}$`, "m"), path)
    assert.match(front[1], /^description: .{40,}$/m, path)
  }
})
