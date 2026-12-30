import { setImmediate as nextTurn } from "node:timers/promises"

import type { Request, Response } from "express"

import {
  currentRequestId,
  inJobContext,
  logContextFields,
  requestContextMiddleware,
} from "./log-context.js"
import { getRequestId } from "./request-id.middleware.js"

/**
 * The request and job a line is written for, held for the whole async
 * chain: a producer reads the request's id where it builds a job, and a
 * job's lines carry its name, id and that request's id (scope 10).
 */

/** Runs `fn` behind `requestContextMiddleware`, as Nest runs a handler. */
function inRequest<T>(fn: () => Promise<T>): Promise<{ id: string; value: T }> {
  const request = {} as Request
  return new Promise((resolve, reject) => {
    requestContextMiddleware(request, {} as Response, () => {
      fn().then(
        (value) => resolve({ id: getRequestId(request), value }),
        reject
      )
    })
  })
}

const SEND_MAIL = { queue: "mail", job: "send-mail", job_id: "verify-email/1" }

describe("the log context", () => {
  it("has no request id outside a request or a job", () => {
    expect(currentRequestId()).toBeUndefined()
    expect(logContextFields()).toEqual({})
  })

  it("holds a request's id across every await of the request", async () => {
    const { id, value } = await inRequest(async () => {
      await nextTurn()
      await new Promise((resolve) => setTimeout(resolve, 1))
      return currentRequestId()
    })

    expect(value).toBe(id)
    expect(id).toMatch(/^req_/)
  })

  it("adds nothing to a request's own lines, whose logger binds the id", async () => {
    const { value } = await inRequest(async () => logContextFields())

    expect(value).toEqual({})
  })

  it("puts a job's name and id, and its request's id, on every line", async () => {
    const fields = await inJobContext(
      { ...SEND_MAIL, requestId: "req_enqueued" },
      async () => {
        await nextTurn()
        return logContextFields()
      }
    )

    expect(fields).toEqual({ ...SEND_MAIL, request_id: "req_enqueued" })
  })

  it("names no request on a job that no request enqueued", () => {
    expect(inJobContext(SEND_MAIL, () => logContextFields())).toEqual(SEND_MAIL)
    expect(inJobContext(SEND_MAIL, () => currentRequestId())).toBeUndefined()
  })

  it("gives a job's own request id to what the job enqueues", () => {
    expect(
      inJobContext({ ...SEND_MAIL, requestId: "req_first" }, () =>
        currentRequestId()
      )
    ).toBe("req_first")
  })

  it("keeps two requests apart when they interleave", async () => {
    const [first, second] = await Promise.all([
      inRequest(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        return currentRequestId()
      }),
      inRequest(async () => {
        await nextTurn()
        return currentRequestId()
      }),
    ])

    expect(first.value).toBe(first.id)
    expect(second.value).toBe(second.id)
    expect(first.id).not.toBe(second.id)
  })
})
