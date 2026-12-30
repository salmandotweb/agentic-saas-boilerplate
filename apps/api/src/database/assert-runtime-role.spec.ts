import type { Pool } from "pg"

import {
  awaitRuntimeRole,
  isDatabaseUnreachable,
  UnsafeRuntimeRoleError,
} from "./assert-runtime-role.js"

/**
 * The boot check's waiting, against a pool that answers from a script. The
 * check's own SQL runs against PostgreSQL in
 * `test/row-level-security.int-spec.ts`.
 */

const SAFE = { rows: [{ unsafe: false }] }
const UNSAFE = { rows: [{ unsafe: true }] }

const refused = () =>
  Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:5432"), {
    code: "ECONNREFUSED",
  })
const sqlstate = (code: string, message: string) =>
  Object.assign(new Error(message), { code })

/** A pool whose `query` gives each scripted answer in turn; an Error rejects. */
function aPool(...answers: (Error | { rows: { unsafe: boolean }[] })[]) {
  const query = vi.fn(async () => {
    const answer = answers.shift()
    if (!answer) throw new Error("The script ran out of answers")
    if (answer instanceof Error) throw answer
    return answer
  })
  return { pool: { query } as unknown as Pool, query }
}

/** A clock that only moves when the check sleeps. */
function aClock() {
  let now = 0
  const sleep = vi.fn(async (ms: number) => {
    now += ms
  })
  return { now: () => now, sleep }
}

const WINDOW = { windowMs: 60_000, delayMs: 2_000 }

describe("awaitRuntimeRole", () => {
  it("passes at once when PostgreSQL answers with the runtime role", async () => {
    const { pool, query } = aPool(SAFE)
    const clock = aClock()
    const logger = { warn: vi.fn() }

    await awaitRuntimeRole(pool, logger, { ...WINDOW, ...clock })

    expect(query).toHaveBeenCalledTimes(1)
    expect(clock.sleep).not.toHaveBeenCalled()
    expect(logger.warn).not.toHaveBeenCalled()
  })

  it("waits out a database that is restarting, then checks the role", async () => {
    const { pool, query } = aPool(
      refused(),
      sqlstate("57P03", "the database system is starting up"),
      SAFE
    )
    const clock = aClock()
    const logger = { warn: vi.fn() }

    await awaitRuntimeRole(pool, logger, { ...WINDOW, ...clock })

    expect(query).toHaveBeenCalledTimes(3)
    expect(clock.sleep).toHaveBeenCalledTimes(2)
    expect(logger.warn.mock.calls).toEqual([
      [
        {
          attempt: 1,
          sqlstate: undefined,
          reason: "connect ECONNREFUSED 127.0.0.1:5432",
        },
        "PostgreSQL is not answering yet; trying again",
      ],
      [
        {
          attempt: 2,
          sqlstate: "57P03",
          reason: "the database system is starting up",
        },
        "PostgreSQL is not answering yet; trying again",
      ],
    ])
  })

  it("still refuses a stronger role once the database is back", async () => {
    const { pool } = aPool(refused(), UNSAFE)

    await expect(
      awaitRuntimeRole(pool, { warn: vi.fn() }, { ...WINDOW, ...aClock() })
    ).rejects.toBeInstanceOf(UnsafeRuntimeRoleError)
  })

  it("never retries a stronger role: waiting cannot change the answer", async () => {
    const { pool, query } = aPool(UNSAFE, SAFE)
    const clock = aClock()

    await expect(
      awaitRuntimeRole(pool, { warn: vi.fn() }, { ...WINDOW, ...clock })
    ).rejects.toBeInstanceOf(UnsafeRuntimeRoleError)
    expect(query).toHaveBeenCalledTimes(1)
    expect(clock.sleep).not.toHaveBeenCalled()
  })

  it("treats a row it cannot read as unsafe", async () => {
    const { pool } = aPool({ rows: [] })

    await expect(
      awaitRuntimeRole(pool, { warn: vi.fn() }, { ...WINDOW, ...aClock() })
    ).rejects.toBeInstanceOf(UnsafeRuntimeRoleError)
  })

  it.each([
    ["28P01", 'password authentication failed for user "acme_runtime"'],
    ["3D000", 'database "acme" does not exist'],
    ["42501", "permission denied for table pg_roles"],
  ])("fails at once on %s, an answer about this login", async (code, text) => {
    const { pool, query } = aPool(sqlstate(code, text), SAFE)
    const clock = aClock()

    await expect(
      awaitRuntimeRole(pool, { warn: vi.fn() }, { ...WINDOW, ...clock })
    ).rejects.toThrow(text)
    expect(query).toHaveBeenCalledTimes(1)
    expect(clock.sleep).not.toHaveBeenCalled()
  })

  it("gives up with the last error when the window closes", async () => {
    const { pool, query } = aPool(...Array.from({ length: 40 }, refused))
    const clock = aClock()

    await expect(
      awaitRuntimeRole(pool, { warn: vi.fn() }, { ...WINDOW, ...clock })
    ).rejects.toThrow("ECONNREFUSED")

    // A try every two seconds for sixty: the first, then thirty more.
    expect(query).toHaveBeenCalledTimes(31)
    expect(clock.now()).toBe(60_000)
  })
})

describe("isDatabaseUnreachable", () => {
  it.each([
    ["a refused connection", refused()],
    [
      "the pool's connection timeout",
      new Error("timeout exceeded when trying to connect"),
    ],
    ["a dropped connection", new Error("Connection terminated unexpectedly")],
    ["a connection exception", sqlstate("08006", "connection failure")],
    ["an administrator's shutdown", sqlstate("57P01", "terminating")],
    ["a crash shutdown", sqlstate("57P02", "terminating")],
    ["a server still starting", sqlstate("57P03", "starting up")],
    ["a full server", sqlstate("53300", "too many clients already")],
  ])("is true for %s", (_name, error) => {
    expect(isDatabaseUnreachable(error)).toBe(true)
  })

  it.each([
    ["the role verdict", new UnsafeRuntimeRoleError()],
    ["a wrong password", sqlstate("28P01", "password authentication failed")],
    ["a missing database", sqlstate("3D000", "does not exist")],
    ["a dropped database", sqlstate("57P04", "database dropped")],
    ["a cancelled statement", sqlstate("57014", "canceling statement")],
  ])("is false for %s", (_name, error) => {
    expect(isDatabaseUnreachable(error)).toBe(false)
  })
})
