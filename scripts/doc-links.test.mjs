// A relative link in the documents a builder follows step by step has to
// lead somewhere: to a file that exists and, when it names a heading, to a
// heading that file still has. A runbook's sections are renamed more often
// than the pages that point at them are reread.
//
// Run by `pnpm guards` (node --test scripts/*.test.mjs).

import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

/** The documents held to this: the ones read to do something, not to learn. */
function documents() {
  const named = [
    "README.md",
    "CONTRIBUTING.md",
    "SECURITY.md",
    "AGENTS.md",
    "docs/PROJECT.md",
    "docs/LAUNCH.md",
    ".github/workflows/README.md",
  ]
  const runbooks = readdirSync(join(ROOT, "deploy"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `deploy/${entry.name}/README.md`)
  return [...named, ...runbooks].filter((path) => existsSync(join(ROOT, path)))
}

/** A heading's anchor as GitHub writes it: lower case, words joined by `-`. */
export function slug(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/`/g, "")
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-")
}

/** Markdown with its fenced code taken out: a link in a sample is not one. */
function prose(markdown) {
  return markdown.replace(/^(```|~~~)[\s\S]*?^\1[^\n]*$/gm, "")
}

/** The anchors a document offers, a repeated heading numbered as GitHub does. */
export function anchors(markdown) {
  const seen = new Map()
  const found = new Set()
  for (const [, title] of prose(markdown).matchAll(/^#{1,6}\s+(.+?)\s*#*$/gm)) {
    const base = slug(title.replace(/\[([^\]]*)\]\([^)]*\)/g, "$1"))
    const count = seen.get(base) ?? 0
    seen.set(base, count + 1)
    found.add(count === 0 ? base : `${base}-${count}`)
  }
  return found
}

/** Every relative link target in a document: `[text](target)`. */
export function relativeLinks(markdown) {
  const targets = []
  for (const [, target] of prose(markdown).matchAll(
    /\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g
  )) {
    if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(target)) continue
    targets.push(target)
  }
  return targets
}

/** Why `target`, written in `from`, leads nowhere; null when it leads somewhere. */
function broken(from, target) {
  const [path, anchor] = target.split("#")
  const file = path ? resolve(ROOT, dirname(from), path) : join(ROOT, from)
  if (!existsSync(file)) return "no such file"
  if (!anchor) return null
  const page = statSync(file).isDirectory() ? join(file, "README.md") : file
  if (!existsSync(page) || !page.endsWith(".md")) return null
  return anchors(readFileSync(page, "utf8")).has(decodeURIComponent(anchor))
    ? null
    : `no heading "#${anchor}" in ${relative(ROOT, page).replace(/\\/g, "/")}`
}

test("reads links and headings as GitHub does", () => {
  const page = [
    "# Deploy with Docker Compose",
    "## OAuth sign-in",
    "## Verify the `deploy`",
    "## What's next?",
    "## Variables",
    "## Variables",
    "```md",
    "## Not a heading",
    "[not a link](missing.md)",
    "```",
    "See [the runbook](../deploy/railway/README.md#first-deploy), [this](#variables),",
    '[a site](https://example.com) and [mail](mailto:a@example.com), [titled](a.md "A").',
  ].join("\n")
  assert.deepEqual(
    [...anchors(page)],
    [
      "deploy-with-docker-compose",
      "oauth-sign-in",
      "verify-the-deploy",
      "whats-next",
      "variables",
      "variables-1",
    ]
  )
  assert.deepEqual(relativeLinks(page), [
    "../deploy/railway/README.md#first-deploy",
    "#variables",
    "a.md",
  ])
})

for (const document of documents()) {
  test(`every relative link in ${document} leads somewhere`, () => {
    const links = relativeLinks(readFileSync(join(ROOT, document), "utf8"))
    const dead = links
      .map((target) => ({ target, why: broken(document, target) }))
      .filter(({ why }) => why !== null)
      .map(({ target, why }) => `${target}: ${why}`)
    assert.deepEqual(dead, [], `${document} has links that lead nowhere`)
  })
}
