// Starts the web app's dev server on the port its own origin names:
//
//   "dev": "node ../../scripts/web-dev.mjs"   (apps/web/package.json)
//
// The web's local port has one source, `NEXT_PUBLIC_SITE_URL` in
// `apps/web/.env.local` — the file `pnpm bootstrap` writes a free port into —
// so the page is served from the origin the API trusts (`CORS_ORIGIN`,
// `APP_URL`) and mails link to. Next cannot read its port from an env file
// itself: the server listens before it loads one, and with no port given it
// quietly takes the next free one, which the API then refuses as a foreign
// origin. `PORT` in the environment still wins, as it does for `next dev`.
import { spawn } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const SELF = fileURLToPath(import.meta.url)

/** The port `next dev` takes when nothing names one. */
export const DEFAULT_WEB_PORT = 3000

/**
 * The port of the `NEXT_PUBLIC_SITE_URL` an env file sets, or the default
 * when the file sets none, sets one this machine does not serve (a deployed
 * origin pasted in to test against) or sets one without a port.
 */
export function sitePort(envText) {
  const value = /^NEXT_PUBLIC_SITE_URL=(\S+)[ \t]*\r?$/m.exec(envText)?.[1]
  if (!value) return DEFAULT_WEB_PORT
  try {
    const url = new URL(value.replace(/^["']|["']$/g, ""))
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1"
    return (local && Number(url.port)) || DEFAULT_WEB_PORT
  } catch {
    return DEFAULT_WEB_PORT
  }
}

function main() {
  // pnpm runs a package's script in that package's directory.
  const app = process.cwd()
  const envFile = join(app, ".env.local")
  const port =
    process.env.PORT ??
    String(sitePort(existsSync(envFile) ? readFileSync(envFile, "utf8") : ""))
  // Next's own entry, started by this Node: no shell and no `.cmd` shim, so
  // it is the same on Windows, and a path with a space in it arrives whole.
  const next = join(
    dirname(
      createRequire(join(app, "package.json")).resolve("next/package.json")
    ),
    "dist/bin/next"
  )
  const child = spawn(
    process.execPath,
    [next, "dev", "--port", port, ...process.argv.slice(2)],
    { cwd: app, stdio: "inherit" }
  )
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => child.kill(signal))
  }
  child.on("exit", (code, signal) => {
    process.exitCode = code ?? (signal ? 1 : 0)
  })
}

if (process.argv[1] && resolve(process.argv[1]) === SELF) main()
