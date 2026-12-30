// Turns this template into a project of its own, once, right after cloning:
//
//   pnpm init:project --name "Northwind" --slug northwind --brand "#e11d48"
//
// Any value left out is asked for; `--yes` takes the defaults instead. It
//
// 1. renames the placeholder everywhere it is spelled — `@acme/*` package
//    names, the product name "Acme", identifiers such as `AcmeMark` and
//    `ACME_WORKSPACE_ID`, and the lowercase `acme` in database roles, the
//    Compose project, cookies and token prefixes;
// 2. moves the local PostgreSQL port to the first free one from 5436 up, so
//    the project runs beside the other stacks on this machine;
// 3. sets the brand colour in `packages/ui/src/styles/globals.css`, for both
//    themes: each theme's shade is stepped darker (light) or lighter (dark)
//    until every pair the design system draws the brand in passes WCAG AA
//    there — the focus ring on each surface, the highlight button's text —
//    by the same check `contrast.test.ts` holds the stylesheet to; and
//    writes the light theme's shade into `packages/email/src/theme.ts`,
//    whose `BRAND` colours a mail's one button, since mail reads no
//    stylesheet;
// 4. writes the local env files (`scripts/init-env.mjs`), runs
//    `pnpm install`, which the renamed packages need, and formats the
//    repository, since the new name moves lines across Prettier's width.
//
// The name and the slug are checked before anything is written
// (`nameProblem`, `slugProblem`): the script refuses a second run, so a value
// that would break the code must never reach it.
//
// `--dry-run` prints what it would change and writes nothing. The pure
// transforms are exported for `init-project.test.mjs`.
import { spawnSync } from "node:child_process"
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { connect, createServer } from "node:net"
import { join, relative, resolve } from "node:path"
import { createInterface } from "node:readline/promises"
import { fileURLToPath } from "node:url"

// Two modules with no run-time import of their own, loaded through Node's
// type stripping, so this runs straight after a clone: the contrast check
// the stylesheet is held to, and the paths the app reserves.
import {
  contrastFailures,
  readableForeground,
  readThemes,
} from "../apps/web/app/design-system/contrast.ts"
import {
  RESERVED_PROJECT_SLUGS,
  RESERVED_SLUGS,
} from "../packages/shared/src/constants/slugs.ts"

const ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)))
const SELF = fileURLToPath(import.meta.url)

/** The one file a colour is defined in, and so the brand's. */
const STYLESHEET = join(ROOT, "packages/ui/src/styles/globals.css")

/** Mail's colours, written out because a mail cannot read the stylesheet. */
const EMAIL_THEME = join(ROOT, "packages/email/src/theme.ts")

/**
 * This script and its test spell the placeholder on purpose, as patterns and
 * fixtures, so the rename leaves them alone; the script refuses a second run.
 */
const OWN_FILES = new Set([SELF, SELF.replace(/\.mjs$/, ".test.mjs")])

/**
 * There from the moment the files are renamed until they are formatted, so a
 * run that stops between the two — the install failed — can be told from a
 * finished one: `bootstrap.mjs` formats on its next run when it finds this.
 * Git ignores it.
 */
export const PENDING = join(ROOT, ".setup-pending")

const USAGE = `Usage: pnpm init:project [options]

Renames the template into a project of its own, once: the product's name,
its packages and database roles, the PostgreSQL port and the brand colour.
\`node scripts/bootstrap.mjs\` runs this for you and then starts the project.

  --name <name>      the product's name ("Northwind"); asked for when left out
  --slug <slug>      one lowercase word; defaults to the name's
  --brand <#rrggbb>  the brand colour; defaults to the template's
  --port <port>      PostgreSQL's local port; defaults to the first free one
  --yes, -y          take the default for anything not given
  --skip-install     do not run pnpm install afterwards
  --dry-run          print what would change and write nothing
  --help, -h         this text`

/** The placeholder as the template spells it. */
export const PLACEHOLDER = { name: "Acme", slug: "acme" }

/** The template's Postgres port; the script only ever moves it upwards. */
export const DEFAULT_PORT = 5436

/** The brand the template ships with. */
export const DEFAULT_BRAND = "#4f46e5"

/** Directories that hold no source of this project's own. */
const SKIPPED_DIRS = new Set([
  "node_modules",
  ".git",
  ".next",
  ".turbo",
  "dist",
  "out",
  "build",
  "coverage",
])

/** Files that are never text. */
const BINARY =
  /\.(png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|eot|pdf|zip|gz|mp4|webm)$/i

// --- Names -----------------------------------------------------------------

/**
 * A slug is one lowercase word — letters and digits — because it becomes an
 * npm scope, a Docker name and an unquoted SQL identifier (`<slug>_runtime`)
 * all at once, and a hyphen is legal in only the first two.
 */
export const SLUG_PATTERN = /^[a-z][a-z0-9]{1,30}$/

/**
 * Words the slug cannot be: the code and its tests name variables after it
 * (`const acme = …`), so no JavaScript reserved word, and it must not be a
 * path the app reserves for a page, which a Workspace or Project slug may not
 * take either.
 */
const JS_RESERVED = new Set(
  (
    "arguments await break case catch class const continue debugger default " +
    "delete do else enum eval export extends false finally for function if " +
    "implements import in instanceof interface let new null package private " +
    "protected public return static super switch this throw true try typeof " +
    "undefined var void while with yield"
  ).split(" ")
)

/** Why `slug` cannot be the project's, or null when it can. */
export function slugProblem(slug) {
  if (!SLUG_PATTERN.test(slug))
    return `must be one lowercase word, letters then digits (${SLUG_PATTERN})`
  if (slug === PLACEHOLDER.slug) return "must differ from the placeholder"
  if (JS_RESERVED.has(slug))
    return "is a JavaScript reserved word, and the code names variables after the slug"
  if (
    [...RESERVED_SLUGS, ...RESERVED_PROJECT_SLUGS].some(
      (reserved) => reserved === slug
    )
  )
    return "is a path the app reserves for one of its pages"
  return null
}

/**
 * A name the rename can write into every file safely: it lands in string
 * literals, JSX text, Markdown, JSON, regular expressions in tests, an HTTP
 * `User-Agent` and — as `pascalFrom`'s — in identifiers. So ASCII letters,
 * digits, spaces, hyphens, periods and `&`, starting with a letter; no quote
 * or apostrophe, which a string or JSX text would have to escape.
 */
export const NAME_PATTERN = /^[A-Za-z](?:[A-Za-z0-9 .&-]{0,38}[A-Za-z0-9.])?$/

/** Why `name` cannot be the product's, or null when it can. */
export function nameProblem(name) {
  if (!NAME_PATTERN.test(name) || /\s{2}/.test(name))
    return "must start with a letter and use only letters, digits, single spaces, hyphens, periods and &, up to 40 characters"
  if (name === PLACEHOLDER.name) return "must differ from the placeholder"
  return null
}

/** The slug a display name suggests: "Ship Guild" is `shipguild`. */
export function slugFrom(name) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "")
}

/** The name as an identifier part: "Ship Guild" is `ShipGuild`. */
export function pascalFrom(name) {
  return name
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join("")
}

/**
 * Every spelling of the placeholder in `text`, renamed. The order matters:
 * the package scope first, then the uppercase constant, then "Acme" inside
 * an identifier (`AcmeMark`, `chooseAcme`) before "Acme" in prose, then the
 * lowercase word. Each spelling matches only where a letter or digit does
 * not run into it, so a word that merely contains the letters (a list of
 * domain suffixes, say) is left alone.
 */
export function renameText(text, { name, slug }) {
  const pascal = pascalFrom(name)
  return text
    .replaceAll("@acme/", `@${slug}/`)
    .replace(/(?<![A-Za-z0-9])ACME(?![A-Za-z0-9])/g, slug.toUpperCase())
    .replace(/(?<=[A-Za-z0-9_])Acme|Acme(?=[A-Za-z0-9_])/g, pascal)
    .replace(/(?<![A-Za-z0-9])Acme(?![A-Za-z0-9])/g, name)
    .replace(/(?<![a-z0-9])acme(?![a-z0-9])/g, slug)
}

/** `text` with the template's port, as a whole number, moved to `port`. */
export function movePort(text, port) {
  return text.replace(
    new RegExp(`(?<!\\d)${DEFAULT_PORT}(?!\\d)`, "g"),
    String(port)
  )
}

// --- Colour ----------------------------------------------------------------

/** `#rrggbb`, and nothing else: the one form `globals.css` writes. */
export const HEX_PATTERN = /^#[0-9a-f]{6}$/i

function channels(hex) {
  return [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16))
}

function toHex(rgb) {
  return `#${rgb.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`
}

/** `hex` mixed `share` (0 to 1) of the way to `toward`. */
function mix(hex, toward, share) {
  const to = channels(toward)
  return toHex(
    channels(hex).map((value, index) => value + (to[index] - value) * share)
  )
}

/** Each theme's shade steps away from its background: darker, or lighter. */
const SHADE_TOWARD = { light: "#000000", dark: "#ffffff" }

/**
 * `globals.css` with one theme's `--brand` set, and `--brand-foreground`
 * beside it to the text colour that reads on it. The first of each pair is
 * `:root` (light), the second `.dark`.
 */
function withBrand(css, theme, brand) {
  const block = theme === "light" ? 0 : 1
  const set = (source, name, value) => {
    let found = 0
    const next = source.replace(
      new RegExp(`--${name}:\\s*#[0-9a-fA-F]{6};`, "g"),
      (declaration) =>
        found++ === block ? `--${name}: ${value};` : declaration
    )
    if (found !== 2)
      throw new Error(
        `expected two --${name} lines in globals.css, found ${found}`
      )
    return next
  }
  return set(
    set(css, "brand", brand),
    "brand-foreground",
    readableForeground(brand)
  )
}

/**
 * The brand's shade for one theme: `hex` mixed towards black (light) or
 * white (dark) in 5% steps until `contrastFailures` finds nothing in that
 * theme with it written in. The last step always passes on the template's
 * stylesheet, so a failure there names a pair the brand does not decide.
 */
export function shadeFor(css, hex, theme) {
  let failures = []
  for (let step = 0; step <= 20; step += 1) {
    const brand = mix(hex.toLowerCase(), SHADE_TOWARD[theme], step / 20)
    failures = contrastFailures(
      readThemes(withBrand(css, theme, brand))
    ).filter((failure) => failure.startsWith(`${theme}:`))
    if (failures.length === 0) return brand
  }
  throw new Error(
    `no shade of ${hex} passes the ${theme} theme's contrast pairs:\n  ${failures.join("\n  ")}`
  )
}

/** The brand's four values: a shade and its foreground for each theme. */
export function brandPalette(css, hex) {
  const light = shadeFor(css, hex, "light")
  const dark = shadeFor(css, hex, "dark")
  return {
    light: { brand: light, foreground: readableForeground(light) },
    dark: { brand: dark, foreground: readableForeground(dark) },
  }
}

/** `globals.css` with both brand blocks rewritten for `hex`, and the palette. */
export function brandCss(css, hex) {
  const palette = brandPalette(css, hex)
  return {
    css: withBrand(
      withBrand(css, "light", palette.light.brand),
      "dark",
      palette.dark.brand
    ),
    palette,
  }
}

/**
 * `packages/email/src/theme.ts` with its one `BRAND` line set to `hex`, the
 * light theme's shade: a mail is read on white, and its button's text colour
 * follows from the brand there.
 */
export function brandEmailTheme(source, hex) {
  let found = 0
  const next = source.replace(
    /^export const BRAND = "#[0-9a-fA-F]{6}"(?=\r?$)/gm,
    () => {
      found += 1
      return `export const BRAND = "${hex}"`
    }
  )
  if (found !== 1)
    throw new Error(`expected one BRAND line in theme.ts, found ${found}`)
  return next
}

// --- The repository --------------------------------------------------------

/** Every text file of the project, this script aside. */
export function projectFiles(dir = ROOT) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      return SKIPPED_DIRS.has(entry.name) ? [] : projectFiles(path)
    }
    if (!entry.isFile() || BINARY.test(entry.name) || OWN_FILES.has(path))
      return []
    return [path]
  })
}

function isText(buffer) {
  return !buffer.subarray(0, 8000).includes(0)
}

/**
 * Whether something on this machine answers on `port` or holds it. One
 * listen on one address is not enough to know: on Windows a port Docker
 * publishes still takes a listener on 0.0.0.0, so a database another project
 * runs looked free. A port is taken when a connection to it is accepted, or
 * when listening fails on any of the addresses a server may bind.
 */
export async function portTaken(port) {
  const answers = await new Promise((settle) => {
    const socket = connect({ port, host: "127.0.0.1" })
    socket.setTimeout(500)
    const done = (result) => {
      socket.destroy()
      settle(result)
    }
    socket.once("connect", () => done(true))
    socket.once("timeout", () => done(false))
    socket.once("error", () => done(false))
  })
  if (answers) return true
  for (const host of [undefined, "0.0.0.0", "127.0.0.1"]) {
    const held = await new Promise((settle) => {
      const server = createServer()
      server.once("error", () => settle(true))
      server.listen({ port, host }, () => server.close(() => settle(false)))
    })
    if (held) return true
  }
  return false
}

/** A port nothing on this machine listens on, from `from` up. */
export async function freePort(from = DEFAULT_PORT, to = from + 60) {
  for (let port = from; port <= to; port += 1) {
    if (!(await portTaken(port))) return port
  }
  throw new Error(`no free port between ${from} and ${to}`)
}

function argsOf(argv) {
  const args = { dryRun: false, yes: false, skipInstall: false, help: false }
  for (let at = 0; at < argv.length; at += 1) {
    const flag = argv[at]
    if (flag === "--help" || flag === "-h") args.help = true
    else if (flag === "--dry-run") args.dryRun = true
    else if (flag === "--yes" || flag === "-y") args.yes = true
    else if (flag === "--skip-install") args.skipInstall = true
    else if (["--name", "--slug", "--brand", "--port"].includes(flag)) {
      args[flag.slice(2)] = argv[(at += 1)]
    } else throw new Error(`unknown option ${flag}`)
  }
  return args
}

async function ask(question, fallback, yes) {
  if (yes) return fallback
  const readline = createInterface({
    input: process.stdin,
    output: process.stdout,
  })
  try {
    const answer = (
      await readline.question(`${question} (${fallback}): `)
    ).trim()
    return answer || fallback
  } finally {
    readline.close()
  }
}

async function main() {
  const args = argsOf(process.argv.slice(2))
  if (args.help) {
    console.log(USAGE)
    return
  }
  const appTs = readFileSync(
    join(ROOT, "packages/shared/src/constants/app.ts"),
    "utf8"
  )
  if (!appTs.includes(`APP_NAME = "${PLACEHOLDER.name}"`)) {
    console.error(
      "This project is already initialised: APP_NAME is no longer the placeholder. If its first setup stopped part-way, run `node scripts/bootstrap.mjs` again: it finishes what is left."
    )
    process.exit(1)
  }

  // Every value is checked as soon as it is known, and all before any write:
  // a second run is refused, so a bad value must never reach the files.
  const name = args.name ?? (await ask("Product name", "My Product", args.yes))
  const nameIssue = nameProblem(name)
  if (nameIssue) throw new Error(`The name "${name}" ${nameIssue}.`)
  const slug =
    args.slug ??
    (await ask("Slug (one lowercase word)", slugFrom(name), args.yes))
  const slugIssue = slugProblem(slug)
  if (slugIssue) throw new Error(`The slug "${slug}" ${slugIssue}.`)
  const brand =
    args.brand ?? (await ask("Brand colour", DEFAULT_BRAND, args.yes))
  const port = Number(args.port ?? (await freePort()))
  if (!HEX_PATTERN.test(brand))
    throw new Error(`brand must be #rrggbb: ${brand}`)
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error(`bad port ${port}`)

  // The shades are the stylesheet's to decide, and mail takes its light one,
  // whichever of the two files the walk reaches first.
  const palette = brandPalette(readFileSync(STYLESHEET, "utf8"), brand)
  const changed = []
  let mailBranded = false
  for (const file of projectFiles()) {
    const buffer = readFileSync(file)
    if (!isText(buffer)) continue
    const before = buffer.toString("utf8")
    let after = movePort(renameText(before, { name, slug }), port)
    if (file === STYLESHEET) after = brandCss(after, brand).css
    if (file === EMAIL_THEME) {
      after = brandEmailTheme(after, palette.light.brand)
      mailBranded = true
    }
    if (after === before) continue
    changed.push(relative(ROOT, file))
    if (!args.dryRun) writeFileSync(file, after)
  }
  if (!mailBranded) throw new Error(`${relative(ROOT, EMAIL_THEME)} not found`)

  console.log(
    `${args.dryRun ? "Would change" : "Changed"} ${changed.length} files:`
  )
  for (const file of changed) console.log(`  ${file}`)
  console.log(`\nName ${name}, slug ${slug}, Postgres on ${port}.`)
  console.log(
    `Brand ${palette.light.brand} on light (text ${palette.light.foreground}), ${palette.dark.brand} on dark (text ${palette.dark.foreground}).`
  )
  if (args.dryRun) return
  writeFileSync(
    PENDING,
    "The project was renamed and its first setup has not finished.\nRun `node scripts/bootstrap.mjs` again: it installs and formats what is left.\n"
  )

  const check = (result, what) => {
    if (result.status !== 0) throw new Error(`${what} failed`)
  }
  // Node starts the env script itself, with no shell, so a Node installed
  // under a path with a space in it (C:\Program Files\nodejs) arrives whole.
  check(
    spawnSync(process.execPath, [join(ROOT, "scripts/init-env.mjs")], {
      cwd: ROOT,
      stdio: "inherit",
    }),
    "scripts/init-env.mjs"
  )
  if (!args.skipInstall) {
    // pnpm is a `.cmd` shim on Windows, which only a shell starts; the
    // command is one fixed string, so nothing reaches the shell unescaped.
    check(
      spawnSync("pnpm install --no-frozen-lockfile", {
        cwd: ROOT,
        stdio: "inherit",
        shell: true,
      }),
      "pnpm install"
    )
  }
  // The new name is longer or shorter than the placeholder, so lines move
  // across Prettier's width: format once, or `format:check` — and CI — fails
  // on the first commit. Prettier is the root's, installed before this ran.
  const formatted = spawnSync("pnpm exec prettier --write . --log-level warn", {
    cwd: ROOT,
    stdio: "inherit",
    shell: true,
  })
  if (formatted.status === 0) rmSync(PENDING, { force: true })
  else
    console.warn("\nPrettier did not run: run `pnpm format` before committing.")
  console.log(
    "\nNext: pnpm db:up && pnpm db:migrate && pnpm db:runtime && pnpm dev"
  )
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  })
}
