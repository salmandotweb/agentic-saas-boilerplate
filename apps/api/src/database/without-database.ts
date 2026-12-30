import type { Pool } from "pg"

import { PG_POOL } from "./inject-database.decorator.js"

/** What every statement on the stand-in pool is refused with. */
export const NO_DATABASE =
  "This process has no database: it only describes the application."

function refuse(): Promise<never> {
  return Promise.reject(new Error(NO_DATABASE))
}

/**
 * A pool with nothing behind it. It answers the three calls made on the real
 * one and refuses the two that would reach PostgreSQL.
 */
const noDatabase = {
  connect: refuse,
  query: refuse,
  end: () => Promise.resolve(),
} as unknown as Pool

/** The part of Nest's `TestingModuleBuilder` this file needs. */
interface ProviderOverrides<Builder> {
  overrideProvider(token: unknown): { useValue(value: unknown): Builder }
}

/**
 * Builds the application with no database behind it, for a process that
 * describes the application and never serves it: the OpenAPI generator, which
 * CI runs in a job that has no PostgreSQL.
 *
 * The pool's own provider waits for PostgreSQL to answer and holds the login
 * to the runtime role before it hands the pool out (`database.providers.ts`).
 * This replaces that provider, so neither happens, and puts in its place a
 * pool that refuses every statement: what the check guards cannot be reached
 * at all, so skipping it opens nothing. Never use it in a process that
 * listens or takes jobs.
 *
 * It stands in for the pool and the Drizzle handle only. BullMQ's queues are
 * still built, and each dials `DATABASE_URL` on its own if a server answers
 * there; no processor is registered and nothing is served, so no job runs
 * and no tenant row is read.
 */
export function withoutDatabase<Builder extends ProviderOverrides<Builder>>(
  builder: Builder
): Builder {
  return builder.overrideProvider(PG_POOL).useValue(noDatabase)
}
