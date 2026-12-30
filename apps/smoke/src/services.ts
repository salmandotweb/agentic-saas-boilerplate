import { existsSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

/**
 * What `scripts/smoke.mjs` started for this run. It writes this file once the
 * API, the worker and the web app answer, and only then starts Playwright: a
 * file rather than environment variables, so the run adds none (ADR-007).
 */
export interface Services {
  /** The web app's origin: the one the API trusts and every mail links to. */
  webUrl: string
  /** The worker's output, where the development mail fallback writes a mail's link. */
  workerLog: string
}

const HANDOFF = fileURLToPath(new URL("../run/services.json", import.meta.url))

export function services(): Services {
  if (!existsSync(HANDOFF)) {
    throw new Error(
      "Nothing is running for this test. Start it with `pnpm test:smoke` from the repository root: it builds and starts the services, runs this spec and stops them."
    )
  }
  return JSON.parse(readFileSync(HANDOFF, "utf8")) as Services
}
