import { databaseConfig } from "./database.config.js"

/** The local placeholder `apps/api/.env.example` ships in `DATABASE_URL`. */
const PLACEHOLDER_PASSWORD = "replace-with-runtime-password"

/**
 * A connection URL parsed, or a refusal that never repeats it. `new URL`
 * reports what it could not read as the error's `input`, and Node prints an
 * uncaught error's properties: the whole connection string, password
 * included, in a deploy log. So the failure is caught here and replaced with
 * one that names the variable and the usual cause, and carries no `cause`.
 */
export function parseDatabaseUrl(name: string, value: string): URL {
  try {
    return new URL(value)
  } catch {
    throw unreadable(name)
  }
}

function unreadable(name: string): Error {
  return new Error(
    `${name} is not a URL that can be read (its value is not shown). The usual cause is a password holding a character a URL gives a meaning to — @ : / ? # % [ ] or a space. Use a password of letters and digits only, for example the output of \`openssl rand -hex 32\`, or percent-encode it.`
  )
}

/**
 * The password `provision-runtime` sets for the runtime role, read from the
 * role's own connection URL after checking that it and the owner's name the
 * same database and that it logs in as the runtime role. Every refusal says
 * what is wrong without quoting either URL.
 */
export function runtimeLoginPassword(
  runtimeUrl: string | undefined,
  ownerUrl: string | undefined
): string {
  if (!runtimeUrl || !ownerUrl) {
    throw new Error("DATABASE_URL and DATABASE_MIGRATION_URL are required")
  }
  const runtime = parseDatabaseUrl("DATABASE_URL", runtimeUrl)
  const owner = parseDatabaseUrl("DATABASE_MIGRATION_URL", ownerUrl)
  if (
    runtime.hostname !== owner.hostname ||
    runtime.port !== owner.port ||
    runtime.pathname !== owner.pathname
  ) {
    throw new Error("Runtime and migration URLs must name the same database")
  }
  let username: string
  let password: string
  try {
    username = decodeURIComponent(runtime.username)
    password = decodeURIComponent(runtime.password)
  } catch {
    // A stray `%` that is no percent-encoding.
    throw unreadable("DATABASE_URL")
  }
  if (
    username !== databaseConfig.runtimeRole ||
    !password ||
    password === PLACEHOLDER_PASSWORD
  ) {
    throw new Error(
      `DATABASE_URL must use ${databaseConfig.runtimeRole} with its own password; pnpm env:init generates one for a new local setup`
    )
  }
  return password
}
