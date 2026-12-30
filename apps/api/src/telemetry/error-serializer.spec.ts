import { HttpException } from "@nestjs/common"
import { DrizzleQueryError } from "drizzle-orm/errors"
import { stdSerializers } from "pino"

import { serializeError } from "./error-serializer.js"

/**
 * What an error's log line may hold (architecture 07 § Logging and
 * redaction): never the values bound to a failed query, never the row a
 * driver error quotes, never a property named like a credential or a
 * prompt, however deep, in the error or in any error or object it holds —
 * and the error itself left as it was.
 */

const PROMPT = "Draft the pricing page for our enterprise launch"
const PAYLOAD = '{"secret_plan":"acquire-competitor"}'

/** What `pino-http` hands the serializer: pino's own serialization first. */
const serialized = (error: Error) =>
  serializeError(stdSerializers.err(error)) as Record<string, unknown>

/** A `pg` driver error as the driver builds one: a SQLSTATE and the row. */
function driverError(message: string, detail: string): Error {
  return Object.assign(new Error(message), {
    code: "23502",
    detail,
    table: "projects",
  })
}

describe("serializeError", () => {
  it("keeps a failed query's SQL and drops the values bound to it", () => {
    const error = new DrizzleQueryError(
      'insert into "projects" ("name", "description") values ($1, $2)',
      [PROMPT, PAYLOAD],
      driverError(
        'null value in column "workspace_id" violates not-null constraint',
        `Failing row contains (${PROMPT}, ${PAYLOAD}).`
      )
    )

    const line = JSON.stringify(serialized(error))

    expect(line).not.toContain(PROMPT)
    expect(line).not.toContain("secret_plan")
    expect(serialized(error)).toMatchObject({
      type: "DrizzleQueryError",
      query: 'insert into "projects" ("name", "description") values ($1, $2)',
      params: "[redacted]",
    })
    expect(serialized(error).message).toBe(
      'Failed query: insert into "projects" ("name", "description") values ($1, $2)\nparams: [redacted]: null value in column "workspace_id" violates not-null constraint'
    )
    expect(serialized(error).stack).toContain("params: [redacted]")
  })

  it("drops the values of a failed query further down the causes", () => {
    const query = new DrizzleQueryError("select $1::text, 1/0", [PAYLOAD])
    const wrapper = new Error("update failed", { cause: query })

    const line = JSON.stringify(serialized(wrapper))

    expect(line).not.toContain("secret_plan")
    expect(line).toContain("select $1::text, 1/0")
  })

  it("drops the row a driver error quotes and keeps what names the fault", () => {
    const error = driverError(
      'new row for relation "projects" violates check constraint "projects_slug_check"',
      `Failing row contains (${PROMPT}).`
    )

    const line = serialized(error)

    expect(JSON.stringify(line)).not.toContain(PROMPT)
    expect(line).toMatchObject({
      code: "23502",
      table: "projects",
      detail: "[redacted]",
    })
  })

  it("keeps a detail that is not a driver's", () => {
    const error = Object.assign(new Error("refused"), {
      detail: "This project is already archived.",
    })

    expect(serialized(error).detail).toBe("This project is already archived.")
  })

  it("censors a sensitive name at any depth, and leaves the error alone", () => {
    const body = {
      data: { token: "t0ken", headers: { Cookie: "acme_session=s3cret" } },
      items: [{ prompt: PROMPT }],
    }
    const error = Object.assign(new Error("upstream refused"), {
      payload: PAYLOAD,
      body,
    })

    const line = serialized(error)

    expect(JSON.stringify(line)).not.toMatch(/t0ken|s3cret|secret_plan/)
    expect(JSON.stringify(line)).not.toContain(PROMPT)
    expect(line).toMatchObject({
      payload: "[redacted]",
      body: {
        data: { token: "[redacted]", headers: { Cookie: "[redacted]" } },
        items: [{ prompt: "[redacted]" }],
      },
    })
    expect(error.body.data.token).toBe("t0ken")
    expect(error.payload).toBe(PAYLOAD)
  })

  it("writes what lies past its depth as truncated, never as it is", () => {
    const error = Object.assign(new Error("upstream refused"), {
      response: { data: { a: { b: { c: { token: "DEEP-T0KEN" } } } } },
    })

    const line = serialized(error)

    expect(JSON.stringify(line)).not.toContain("DEEP-T0KEN")
    expect(line).toMatchObject({
      response: { data: { a: { b: { c: "[truncated]" } } } },
    })
  })

  it("scrubs an error an exception keeps as its cause, as it scrubs the exception", () => {
    const query = new DrizzleQueryError(
      'update "projects" set "description" = $1',
      [PROMPT],
      driverError(
        "value too long for type character varying(64)",
        `Failing row contains (${PAYLOAD}).`
      )
    )
    // Nest keeps `options` on the exception, `options.cause` included.
    const exception = new HttpException("Internal", 500, { cause: query })

    const line = serialized(exception)

    expect(JSON.stringify(line)).not.toContain(PROMPT)
    expect(JSON.stringify(line)).not.toContain("secret_plan")
    expect(line).toMatchObject({
      type: "HttpException",
      options: {
        cause: {
          type: "DrizzleQueryError",
          query: 'update "projects" set "description" = $1',
          params: "[redacted]",
        },
      },
    })
  })

  it("drops the row a driver error kept on a plain property quotes", () => {
    const error = Object.assign(new Error("update failed"), {
      context: {
        failure: driverError(
          'duplicate key value violates unique constraint "projects_pkey"',
          `Key (description)=(${PROMPT}) already exists.`
        ),
      },
    })

    const line = serialized(error)

    expect(JSON.stringify(line)).not.toContain(PROMPT)
    expect(line).toMatchObject({
      context: { failure: { code: "23502", detail: "[redacted]" } },
    })
  })

  it("censors a sensitive name inside any object, a class instance too", () => {
    class UpstreamResponse {
      readonly status = 401
      readonly headers = { Authorization: "Bearer s3cret-bearer" }
    }
    const error = Object.assign(new Error("upstream refused"), {
      response: new UpstreamResponse(),
      at: new Date(0),
    })

    const line = serialized(error)

    expect(JSON.stringify(line)).not.toContain("s3cret-bearer")
    expect(line).toMatchObject({
      response: { status: 401, headers: { Authorization: "[redacted]" } },
      at: new Date(0),
    })
  })

  it("serializes an error it is handed directly, as pino would", () => {
    const error = new DrizzleQueryError("select $1", [PROMPT])

    const line = serializeError(error) as Record<string, unknown>

    expect(line.type).toBe("DrizzleQueryError")
    expect(JSON.stringify(line)).not.toContain(PROMPT)
  })

  it("passes anything that is not an error through", () => {
    expect(serializeError("plain")).toBe("plain")
    expect(serializeError({ status: 500 })).toEqual({ status: 500 })
  })
})
