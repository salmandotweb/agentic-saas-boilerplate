import { execFile } from "node:child_process"
import { randomUUID } from "node:crypto"
import { promisify } from "node:util"

import { sql } from "drizzle-orm"

import { SEND_MAIL_JOB } from "../src/modules/mail/send-mail.job.js"
import { QUEUES } from "../src/queue/queue.constants.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * `node dist/queue/failed-jobs.js` (architecture 09 § Failed jobs), the
 * operator's tool for a queue's terminal failures, against this worker's own
 * `bullmq` schema and as the runtime role, which is what a deployment gives
 * it. With no flag it prints a failed job with its payload and its error and
 * leaves the job exactly as it found it; `--retry <id>` and
 * `--retry-all --queue <name>` move failed jobs back to waiting with their
 * attempts started again, and touch nothing else. It runs the build
 * `pnpm --filter api test:e2e` makes first.
 *
 * Every job here is a row this suite inserts and deletes. No worker runs: a
 * retried job is read where a worker would find it, waiting in its queue.
 */

const exec = promisify(execFile)

interface Outcome {
  code: number
  stdout: string
  stderr: string
}

/** Runs the built CLI; a non-zero exit is an outcome, not a thrown error. */
async function failedJobs(...args: string[]): Promise<Outcome> {
  try {
    const { stdout, stderr } = await exec(
      process.execPath,
      ["dist/queue/failed-jobs.js", ...args],
      { env: process.env, timeout: 20_000, windowsHide: true }
    )
    return { code: 0, stdout, stderr }
  } catch (error) {
    const failed = error as Partial<Outcome>
    if (typeof failed.code !== "number") throw error
    return {
      code: failed.code,
      stdout: failed.stdout ?? "",
      stderr: failed.stderr ?? "",
    }
  }
}

interface Fixture {
  queue: string
  id: string
  payload: {
    to: string[]
    template: string
    props: { name: string }
    requestId: string
  }
  finished: number
}

const made: Fixture[] = []

/** A job in `state`, as a worker that used up its attempts leaves it. */
async function aJob(
  queue: string,
  state: "failed" | "completed" | "waiting" = "failed",
  finished = Date.now() + 1_000
): Promise<Fixture> {
  const fixture: Fixture = {
    queue,
    id: `operator-${randomUUID()}`,
    payload: {
      to: [`operator-${randomUUID()}@example.com`],
      template: "welcome",
      props: { name: "Fixture recipient for authorized inspection" },
      requestId: "req_operator_fixture",
    },
    finished,
  }
  const terminal = state !== "waiting"
  await fixtureDatabase().execute(sql`
    insert into bullmq.job (queue, id, seq, name, state, data, opts, max_attempts, attempts_made, attempts_started,
      failed_reason, stacktrace, added_at_ms, processed_at_ms, finished_at_ms)
    values (${queue}, ${fixture.id}, nextval('bullmq.job_seq'), ${SEND_MAIL_JOB}, ${state}::bullmq.job_state,
      ${JSON.stringify(fixture.payload)}::jsonb, '{"attempts":3}', 3, ${terminal ? 3 : 0}, ${terminal ? 3 : 0},
      ${state === "failed" ? "Resend refused the mail" : null},
      ${state === "failed" ? '["Error: Resend refused the mail"]' : null}::jsonb,
      ${finished - 60_000}, ${terminal ? finished - 500 : null}, ${terminal ? finished : null})`)
  made.push(fixture)
  return fixture
}

interface StoredJob {
  state: string
  seq: string
  attempts_made: number
  attempts_started: number
  failed_reason: string | null
  stacktrace: unknown
  finished_at_ms: string | null
  data: unknown
}

async function stored({ queue, id }: Fixture): Promise<StoredJob> {
  const { rows } = await fixtureDatabase().execute(sql`
    select state::text, seq::text, attempts_made, attempts_started, failed_reason, stacktrace,
      finished_at_ms::text, data
    from bullmq.job where queue = ${queue} and id = ${id}`)
  return rows[0] as unknown as StoredJob
}

const untouched = (fixture: Fixture) => ({
  state: "failed",
  attempts_made: 3,
  attempts_started: 3,
  failed_reason: "Resend refused the mail",
  finished_at_ms: String(fixture.finished),
  data: fixture.payload,
})

/** Back in its queue as a new job would be, with the same payload. */
const waitingAgain = (fixture: Fixture) => ({
  state: "waiting",
  attempts_made: 0,
  attempts_started: 0,
  failed_reason: null,
  stacktrace: null,
  finished_at_ms: null,
  data: fixture.payload,
})

/**
 * `--retry-all` retries every failed job of a queue, and files that ran
 * before this one on the same worker database may have left failed jobs of
 * their own there. They are set aside for the length of one call and put
 * back exactly as they were, so this suite retries only what it made.
 */
async function withOnlyThisSuitesFailures<T>(
  queue: string,
  run: () => Promise<T>
): Promise<T> {
  const db = fixtureDatabase()
  const mine = made.map(({ id }) => id)
  const { rows } = await db.execute(sql`
    update bullmq.job set state = 'completed'
    where queue = ${queue} and state = 'failed' and id <> all(${sql.param(mine)}::text[])
    returning id`)
  const others = rows.map((row) => String(row.id))
  try {
    return await run()
  } finally {
    await db.execute(sql`
      update bullmq.job set state = 'failed'
      where queue = ${queue} and state = 'completed' and id = any(${sql.param(others)}::text[])`)
  }
}

afterEach(async () => {
  const db = fixtureDatabase()
  for (const { queue, id } of made.splice(0)) {
    await db.execute(
      sql`delete from bullmq.job where queue = ${queue} and id = ${id}`
    )
  }
})

it("exports a terminal failed job with payload and error without changing the queue", async () => {
  const job = await aJob(QUEUES.MAIL)

  const { code, stdout, stderr } = await failedJobs(
    "--queue",
    QUEUES.MAIL,
    "--limit",
    "500"
  )

  expect(code).toBe(0)
  const result = JSON.parse(stdout) as {
    queue: string
    offset: number
    jobs: { id: string }[]
  }
  expect(result).toMatchObject({ queue: QUEUES.MAIL, offset: 0 })
  // Other suites on this worker's database may have failed mails of their
  // own; this one is read by its id.
  expect(result.jobs.find(({ id }) => id === job.id)).toMatchObject({
    id: job.id,
    name: SEND_MAIL_JOB,
    payload: job.payload,
    error: "Resend refused the mail",
    attempts: 3,
    attempts_made: 3,
    failed_at: new Date(job.finished).toISOString(),
  })
  expect(stderr).not.toContain(job.payload.props.name)
  expect(await stored(job)).toMatchObject(untouched(job))
})

describe("--retry <id>", () => {
  it("moves that one failed job back to waiting with its attempts started again", async () => {
    const job = await aJob(QUEUES.MAIL)
    const neighbour = await aJob(QUEUES.MAIL)
    const before = await stored(job)

    const { code, stdout, stderr } = await failedJobs("--retry", job.id)

    expect(code).toBe(0)
    expect(JSON.parse(stdout)).toEqual({
      queue: QUEUES.MAIL,
      retried: 1,
      skipped: 0,
    })
    const after = await stored(job)
    expect(after).toMatchObject(waitingAgain(job))
    // Behind everything already waiting: a retry does not jump the queue.
    expect(BigInt(after.seq)).toBeGreaterThan(BigInt(before.seq))
    expect(await stored(neighbour)).toMatchObject(untouched(neighbour))
    // The payload stays out of both streams: a retry prints counts only.
    expect(stdout + stderr).not.toContain(job.payload.props.name)
    expect(stdout + stderr).not.toContain(job.payload.to[0])
  })

  it("finds the job in the one queue --queue names", async () => {
    const job = await aJob(QUEUES.BILLING)

    const { code, stdout } = await failedJobs(
      "--retry",
      job.id,
      "--queue",
      QUEUES.BILLING
    )

    expect(code).toBe(0)
    expect(JSON.parse(stdout)).toEqual({
      queue: QUEUES.BILLING,
      retried: 1,
      skipped: 0,
    })
    expect(await stored(job)).toMatchObject(waitingAgain(job))
  })

  it("refuses an id that is failed in another queue than the one named", async () => {
    const job = await aJob(QUEUES.MAIL)

    const { code, stdout, stderr } = await failedJobs(
      "--retry",
      job.id,
      "--queue",
      QUEUES.BILLING
    )

    expect(code).toBe(1)
    expect(stdout).toBe("")
    expect(stderr).toContain("No failed job has this id")
    expect(await stored(job)).toMatchObject(untouched(job))
  })

  it.each(["completed", "waiting"] as const)(
    "refuses a job that is %s, and leaves it as it is",
    async (state) => {
      const job = await aJob(QUEUES.MAIL, state)
      const before = await stored(job)

      const { code, stdout, stderr } = await failedJobs("--retry", job.id)

      expect(code).toBe(1)
      expect(stdout).toBe("")
      expect(stderr).toContain("No failed job has this id")
      expect(await stored(job)).toEqual(before)
    }
  )

  it("refuses an id no queue has", async () => {
    const { code, stdout, stderr } = await failedJobs(
      "--retry",
      `operator-${randomUUID()}`
    )

    expect(code).toBe(1)
    expect(stdout).toBe("")
    expect(stderr).toContain("No failed job has this id")
  })

  it("asks for --queue when two queues have a failed job with the id", async () => {
    const job = await aJob(QUEUES.MAIL)
    const twin: Fixture = { ...job, queue: QUEUES.BILLING }
    await fixtureDatabase().execute(sql`
      insert into bullmq.job (queue, id, seq, name, state, data, opts, max_attempts, attempts_made, attempts_started,
        failed_reason, added_at_ms, finished_at_ms)
      select ${twin.queue}, id, nextval('bullmq.job_seq'), name, state, data, opts, max_attempts, attempts_made,
        attempts_started, failed_reason, added_at_ms, finished_at_ms
      from bullmq.job where queue = ${job.queue} and id = ${job.id}`)
    made.push(twin)

    const ambiguous = await failedJobs("--retry", job.id)

    expect(ambiguous.code).toBe(1)
    expect(ambiguous.stdout).toBe("")
    expect(ambiguous.stderr).toContain("pass --queue")
    expect(await stored(job)).toMatchObject(untouched(job))
    expect(await stored(twin)).toMatchObject(untouched(twin))

    const named = await failedJobs("--retry", job.id, "--queue", twin.queue)

    expect(named.code).toBe(0)
    expect(await stored(twin)).toMatchObject(waitingAgain(twin))
    expect(await stored(job)).toMatchObject(untouched(job))
  })
})

describe("--retry-all --queue <name>", () => {
  it("retries every failed job of that queue, oldest first, and no other job", async () => {
    const now = Date.now()
    // Inserted newest first, so the order below is the failure's, not the row's.
    const newer = await aJob(QUEUES.MAIL, "failed", now - 1_000)
    const older = await aJob(QUEUES.MAIL, "failed", now - 60_000)
    const elsewhere = await aJob(QUEUES.BILLING)
    const done = await aJob(QUEUES.MAIL, "completed", now - 30_000)
    const doneBefore = await stored(done)

    const { code, stdout, stderr } = await withOnlyThisSuitesFailures(
      QUEUES.MAIL,
      () => failedJobs("--retry-all", "--queue", QUEUES.MAIL)
    )

    expect(code).toBe(0)
    expect(JSON.parse(stdout)).toEqual({
      queue: QUEUES.MAIL,
      retried: 2,
      skipped: 0,
      still_failed: 0,
    })
    const first = await stored(older)
    const second = await stored(newer)
    expect(first).toMatchObject(waitingAgain(older))
    expect(second).toMatchObject(waitingAgain(newer))
    expect(BigInt(first.seq)).toBeLessThan(BigInt(second.seq))
    expect(await stored(elsewhere)).toMatchObject(untouched(elsewhere))
    expect(await stored(done)).toEqual(doneBefore)
    expect(stdout + stderr).not.toContain(older.payload.props.name)
  })

  it("reports nothing to retry in a queue with no failed job", async () => {
    const { code, stdout } = await withOnlyThisSuitesFailures(QUEUES.MAIL, () =>
      failedJobs("--retry-all", "--queue", QUEUES.MAIL)
    )

    expect(code).toBe(0)
    expect(JSON.parse(stdout)).toEqual({
      queue: QUEUES.MAIL,
      retried: 0,
      skipped: 0,
      still_failed: 0,
    })
  })
})

describe("a retry the flags do not describe", () => {
  it.each([
    [["--retry-all"], "--retry-all needs --queue"],
    [["--retry-all", "--queue", "nope"], "--queue must be one of"],
    [["--retry", "an-id", "--retry-all", "--queue", QUEUES.MAIL], "not both"],
    [
      ["--retry-all", "--queue", QUEUES.MAIL, "--limit", "10"],
      "a retry takes neither",
    ],
    [["--retry", ""], "--retry needs a job id"],
  ])("%j is refused before any job is touched", async (args, reason) => {
    const job = await aJob(QUEUES.MAIL)

    const { code, stdout, stderr } = await failedJobs(...args)

    expect(code).not.toBe(0)
    expect(stdout).toBe("")
    expect(stderr).toContain(reason)
    expect(await stored(job)).toMatchObject(untouched(job))
  })
})
