/**
 * `init-project.mjs`'s transforms, each on the spellings the template holds:
 * the rename leaves nothing of the placeholder and touches no word that only
 * contains its letters; the port moves as a whole number; the brand, on
 * the real stylesheet, passes every contrast pair it is drawn in, in both
 * themes, by the check `contrast.test.ts` holds `globals.css` to; and a
 * name or slug that would break the code is refused before any write.
 *
 * Run with `node --test scripts/init-project.test.mjs` (`pnpm guards`).
 */
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { createServer } from "node:net"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

import {
  contrastFailures,
  readDeclarations,
  readThemes,
} from "../apps/web/app/design-system/contrast.ts"
import {
  brandCss,
  brandEmailTheme,
  freePort,
  movePort,
  nameProblem,
  pascalFrom,
  portTaken,
  projectFiles,
  renameText,
  SLUG_PATTERN,
  slugFrom,
  slugProblem,
} from "./init-project.mjs"

const STYLESHEET = readFileSync(
  new URL("../packages/ui/src/styles/globals.css", import.meta.url),
  "utf8"
)

const EMAIL_THEME = readFileSync(
  new URL("../packages/email/src/theme.ts", import.meta.url),
  "utf8"
)

const PROJECT = { name: "Ship Guild", slug: "shipguild" }

test("derives the slug and the identifier form from the name", () => {
  assert.equal(slugFrom("Ship Guild"), "shipguild")
  assert.equal(slugFrom("Acme 2.0"), "acme20")
  assert.equal(pascalFrom("Ship Guild"), "ShipGuild")
  assert.equal(pascalFrom("my-app"), "MyApp")
  assert.match("shipguild", SLUG_PATTERN)
  // One lowercase word: it becomes an npm scope and an SQL identifier.
  for (const bad of ["ship-guild", "Ship", "1ship", "s"]) {
    assert.doesNotMatch(bad, SLUG_PATTERN, bad)
  }
})

test("refuses a name the rename could not write safely", () => {
  for (const good of [
    "Ship Guild",
    "Northwind",
    "A",
    "Acme Labs 2",
    "R&D Co.",
    "X-Ray",
  ]) {
    assert.equal(nameProblem(good), null, good)
  }
  // A digit first becomes an identifier's first character; quotes and an
  // apostrophe break strings and JSX text; a slash breaks the tests' regular
  // expressions; a non-ASCII letter breaks an HTTP header.
  for (const bad of [
    "3D Forge",
    'Say "Hi"',
    "Ada's",
    "A/B",
    "Жар-птица",
    "Two  Spaces",
    " Padded",
    "Acme",
  ]) {
    assert.notEqual(nameProblem(bad), null, bad)
  }
})

test("refuses a slug the code cannot carry", () => {
  assert.equal(slugProblem("northwind"), null)
  assert.match(slugProblem("switch"), /reserved word/)
  assert.match(slugProblem("default"), /reserved word/)
  assert.match(slugProblem("docs"), /reserves/)
  assert.match(slugProblem("settings"), /reserves/)
  assert.match(slugProblem("acme"), /placeholder/)
  assert.match(slugProblem("ship-guild"), /one lowercase word/)
})

test("renames every spelling the template holds", () => {
  const cases = [
    [
      `import { Button } from "@acme/ui/components/button"`,
      `import { Button } from "@shipguild/ui/components/button"`,
    ],
    [`export const APP_NAME = "Acme"`, `export const APP_NAME = "Ship Guild"`],
    [`Welcome to Acme's workspace.`, `Welcome to Ship Guild's workspace.`],
    [
      `export const ACME_WORKSPACE_ID = "ws_1"`,
      `export const SHIPGUILD_WORKSPACE_ID = "ws_1"`,
    ],
    [`function AcmeMark() {}`, `function ShipGuildMark() {}`],
    [`async function chooseAcme() {}`, `async function chooseShipGuild() {}`],
    [`CREATE ROLE acme_runtime;`, `CREATE ROLE shipguild_runtime;`],
    [`container_name: acme-postgres`, `container_name: shipguild-postgres`],
    [
      `SESSION_COOKIE_NAME = "acme_session"`,
      `SESSION_COOKIE_NAME = "shipguild_session"`,
    ],
    [`Bearer acme_tok_example`, `Bearer shipguild_tok_example`],
    [`support@acme.test`, `support@shipguild.test`],
    [`name: acme`, `name: shipguild`],
    [`const key = "acme:palette:v1"`, `const key = "shipguild:palette:v1"`],
  ]
  for (const [before, after] of cases) {
    assert.equal(renameText(before, PROJECT), after)
  }
})

test("renames the Railway project and the role its services log in as, and nothing Railway names", () => {
  // The walk reaches the file: a dot-directory is not one it skips.
  const file = projectFiles().find((path) =>
    path.replaceAll("\\", "/").endsWith("/.railway/railway.ts")
  )
  assert.ok(file, ".railway/railway.ts is not among the files the rename walks")
  const cases = [
    // The login `DATABASE_URL` carries, which the migrations create.
    [
      `const RUNTIME_ROLE = "acme_runtime"`,
      `const RUNTIME_ROLE = "shipguild_runtime"`,
    ],
    // The project's label in a plan.
    [`  return project("acme", {`, `  return project("shipguild", {`],
  ]
  for (const [before, after] of cases) {
    assert.equal(renameText(before, PROJECT), after)
  }
  // Nothing else in it changes: not the SDK's import, a service's name, the
  // database's, a variable Railway provides or one the code reads. On a
  // project already renamed, nothing at all.
  const before = readFileSync(file, "utf8").split("\n")
  const after = renameText(before.join("\n"), PROJECT).split("\n")
  assert.equal(after.length, before.length)
  const expected = cases.map(([line]) => line)
  for (const [index, line] of before.entries()) {
    if (line === after[index]) continue
    assert.ok(
      expected.includes(line),
      `the rename changes a line of .railway/railway.ts this test does not expect: ${line.trim()}`
    )
    assert.equal(after[index], cases[expected.indexOf(line)][1])
  }
  assert.doesNotMatch(after.join("\n"), /acme/i)
})

test("leaves a word that only contains the letters alone", () => {
  const suffixes = "geeknerdpolacmedsldingorg"
  assert.equal(renameText(suffixes, PROJECT), suffixes)
  assert.equal(renameText("Placmeholder", PROJECT), "Placmeholder")
})

test("moves the port as a whole number only", () => {
  assert.equal(
    movePort(`postgresql://u:p@localhost:5436/db`, 5441),
    `postgresql://u:p@localhost:5441/db`
  )
  assert.equal(
    movePort(`"\${POSTGRES_PORT:-5436}:5432"`, 5441),
    `"\${POSTGRES_PORT:-5441}:5432"`
  )
  assert.equal(movePort("id 154360 and 54365", 5441), "id 154360 and 54365")
})

test("shades any brand until every pair it is drawn in passes, in both themes", () => {
  // Indigo, a pale yellow, a near-black, a red, white itself, the grey no
  // text reads on, a pale green and a cyan.
  const brands = [
    "#4f46e5",
    "#facc15",
    "#0f172a",
    "#e11d48",
    "#ffffff",
    "#777777",
    "#86efac",
    "#06b6d4",
  ]
  for (const brand of brands) {
    const { css } = brandCss(STYLESHEET, brand)
    assert.deepEqual(contrastFailures(readThemes(css)), [], brand)
  }
})

test("keeps a brand that already passes as it is", () => {
  const { palette } = brandCss(STYLESHEET, "#4F46E5")
  assert.equal(palette.light.brand, "#4f46e5")
  assert.equal(palette.light.foreground, "#ffffff")
})

test("rewrites the two brand blocks of globals.css and nothing else", () => {
  const { css, palette } = brandCss(STYLESHEET, "#e11d48")
  for (const [theme, selector] of [
    ["light", ":root"],
    ["dark", ".dark"],
  ]) {
    const declared = readDeclarations(css, selector)
    assert.equal(declared.brand, palette[theme].brand, theme)
    assert.equal(declared["brand-foreground"], palette[theme].foreground, theme)
  }
  const before = STYLESHEET.split("\n")
  const changed = css.split("\n").filter((line, at) => line !== before[at])
  assert.ok(changed.length <= 4, changed.join("\n"))
  for (const line of changed) {
    assert.match(line, /^\s*--brand(-foreground)?: #[0-9a-f]{6};$/)
  }
  assert.throws(
    () => brandCss(":root { --brand: #000000; }", "#e11d48"),
    /two --brand/
  )
})

test("writes the light theme's shade into the mail theme's BRAND line, and nothing else", () => {
  const { palette } = brandCss(STYLESHEET, "#e11d48")
  const out = brandEmailTheme(EMAIL_THEME, palette.light.brand)

  // Line for line, so it holds before and after a project's own first run,
  // when BRAND may already be this shade.
  const before = EMAIL_THEME.split("\n")
  const after = out.split("\n")
  const brandAt = before.findIndex((line) =>
    line.startsWith("export const BRAND = ")
  )
  assert.notEqual(brandAt, -1)
  assert.equal(after.length, before.length)
  after.forEach((line, at) =>
    assert.equal(
      line,
      at === brandAt
        ? `export const BRAND = "${palette.light.brand}"`
        : before[at]
    )
  )
  assert.throws(
    () => brandEmailTheme("export const colors = {}\n", "#e11d48"),
    /one BRAND line/
  )
})

/** A server on a port the system picked, bound to `host`. */
function listening(host) {
  return new Promise((settle, fail) => {
    const server = createServer()
    server.once("error", fail)
    server.listen({ port: 0, host }, () => settle(server))
  })
}

test("a port is taken whichever address its listener is bound to", async () => {
  // One listener per way a local service binds: loopback only (a database
  // published to 127.0.0.1), every IPv4 address, and both families (what
  // Docker publishes, which a second listener on 0.0.0.0 does not notice on
  // Windows).
  for (const host of ["127.0.0.1", "0.0.0.0", undefined]) {
    const server = await listening(host)
    const { port } = server.address()
    try {
      assert.equal(await portTaken(port), true, String(host))
      assert.notEqual(await freePort(port, port + 20), port, String(host))
    } finally {
      await new Promise((settle) => server.close(settle))
    }
    assert.equal(await portTaken(port), false, `${host} after close`)
  }
})

test("says so when no port in the range is free", async () => {
  const server = await listening("127.0.0.1")
  const { port } = server.address()
  try {
    await assert.rejects(freePort(port, port), /no free port/)
  } finally {
    await new Promise((settle) => server.close(settle))
  }
})

test("prints its options for --help, and changes nothing", () => {
  const script = fileURLToPath(new URL("./init-project.mjs", import.meta.url))
  for (const flag of ["--help", "-h"]) {
    const result = spawnSync(process.execPath, [script, flag], {
      encoding: "utf8",
    })
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /Usage: pnpm init:project/)
    for (const option of ["--name", "--slug", "--brand", "--port", "--dry-run"])
      assert.ok(result.stdout.includes(option), option)
  }
})
