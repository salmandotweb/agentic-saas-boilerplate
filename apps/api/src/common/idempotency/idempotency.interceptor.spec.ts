import type { CallHandler, ExecutionContext } from "@nestjs/common"
import { defer, lastValueFrom, of } from "rxjs"

import type { IdempotencyKeyRow } from "../../database/schema/index.js"
import { ProblemException } from "../problems/problem.exception.js"
import { TenantStorage } from "../tenant/tenant.storage.js"
import type { WorkspaceContext } from "../tenant/workspace-context.js"
import { IdempotencyInterceptor } from "./idempotency.interceptor.js"
import type {
  IdempotencyRepository,
  StoredAnswer,
} from "./idempotency.repository.js"

const WORKSPACE = "01990000-0000-7000-8000-000000000010"
const PATH = "/api/v1/workspaces/ws_01j9xk3m4np6q7r8s9t0v1w2x3/members"

const context = {
  requestId: "req_1",
  actor: { kind: "user", userId: "01990000-0000-7000-8000-000000000030" },
  workspaceId: WORKSPACE,
  role: "admin",
} as WorkspaceContext

/** `idempotency_keys` as the repository shows it, in memory. */
class FakeKeys {
  rows = new Map<string, StoredAnswer>()
  held = new Set<string>()
  store = vi.fn(async (answer: StoredAnswer) => {
    this.rows.set(answer.key, answer)
  })

  async hold(_workspaceId: string, key: string): Promise<boolean> {
    return !this.held.has(key)
  }

  async findLive(
    _workspaceId: string,
    key: string,
    now: Date
  ): Promise<IdempotencyKeyRow | null> {
    const row = this.rows.get(key)
    if (!row || row.expiresAt <= now) return null
    return { id: "row", createdAt: now, ...row } as IdempotencyKeyRow
  }
}

interface Exchange {
  request: { method: string; originalUrl: string; body: unknown }
  response: { statusCode: number }
  context: ExecutionContext
}

function exchange(key: string | undefined, body: unknown): Exchange {
  const request = {
    method: "POST",
    originalUrl: PATH,
    body,
    get: (name: string) =>
      name.toLowerCase() === "idempotency-key" ? key : undefined,
  }
  // Nest sets the route's `@HttpCode()` before any interceptor runs, and
  // replies with it after them: an interceptor reads it, never sets it.
  const response = { statusCode: 201 }
  return {
    request,
    response,
    context: {
      getType: () => "http",
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ExecutionContext,
  }
}

/** Runs the interceptor in a request's tenant scope, as the route would. */
function run(
  interceptor: IdempotencyInterceptor,
  call: Exchange,
  handler: CallHandler
): Promise<unknown> {
  return TenantStorage.run(
    { workspaceId: WORKSPACE, context, db: {} as never, afterCommit: [] },
    () => lastValueFrom(interceptor.intercept(call.context, handler))
  )
}

describe("IdempotencyInterceptor", () => {
  const body = { email: "sam@example.com", role: "viewer" }
  const answer = { data: { id: "inv_1", email: "sam@example.com" } }
  let keys: FakeKeys
  let interceptor: IdempotencyInterceptor
  let handled: number
  let handler: CallHandler

  beforeEach(() => {
    keys = new FakeKeys()
    interceptor = new IdempotencyInterceptor(
      keys as unknown as IdempotencyRepository
    )
    handled = 0
    handler = {
      handle: () =>
        defer(async () => {
          handled += 1
          return answer
        }),
    }
  })

  it("runs a request without the header as it always does, storing nothing", async () => {
    await expect(
      run(interceptor, exchange(undefined, body), handler)
    ).resolves.toEqual(answer)
    expect(handled).toBe(1)
    expect(keys.store).not.toHaveBeenCalled()
  })

  it("stores the first answer's status and body under the key", async () => {
    await expect(
      run(interceptor, exchange("k1", body), handler)
    ).resolves.toEqual(answer)
    expect(keys.store).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: WORKSPACE,
        key: "k1",
        responseStatus: 201,
        responseBody: answer,
      }),
      expect.any(Date)
    )
  })

  it("replays the stored body without running the handler again", async () => {
    await run(interceptor, exchange("k1", body), handler)
    const retry = exchange("k1", { role: "viewer", email: "sam@example.com" })

    await expect(run(interceptor, retry, handler)).resolves.toEqual(answer)
    expect(handled).toBe(1)
  })

  it("refuses a stored answer whose status the route no longer answers with", async () => {
    await run(interceptor, exchange("k1", body), handler)
    // A deploy inside the key's lifetime moved the route from 201 to 200.
    const retry = exchange("k1", body)
    retry.response.statusCode = 200

    await expect(run(interceptor, retry, handler)).rejects.toMatchObject({
      code: "idempotency_mismatch",
      detail: expect.stringContaining("earlier version of this route"),
    })
    expect(handled).toBe(1)
  })

  it("refuses the same key with another body as idempotency_mismatch", async () => {
    await run(interceptor, exchange("k1", body), handler)

    const refused = run(
      interceptor,
      exchange("k1", { ...body, role: "admin" }),
      handler
    )
    await expect(refused).rejects.toMatchObject({
      code: "idempotency_mismatch",
    })
    expect(handled).toBe(1)
  })

  it("answers a key another request still holds with 409 and Retry-After: 1", async () => {
    keys.held.add("k1")
    const refused = await run(interceptor, exchange("k1", body), handler).catch(
      (error: unknown) => error
    )
    expect(refused).toBeInstanceOf(ProblemException)
    expect(refused).toMatchObject({
      code: "conflict",
      headers: { "Retry-After": "1" },
    })
    expect(handled).toBe(0)
  })

  it("stores nothing for a handler that throws, so the retry runs again", async () => {
    const failing: CallHandler = {
      handle: () =>
        defer(async () => {
          handled += 1
          throw new Error("refused")
        }),
    }
    await expect(
      run(interceptor, exchange("k1", body), failing)
    ).rejects.toThrow("refused")
    expect(keys.store).not.toHaveBeenCalled()

    await expect(
      run(interceptor, exchange("k1", body), handler)
    ).resolves.toEqual(answer)
    expect(handled).toBe(2)
  })

  it("stores a response with no body as null and replays it empty", async () => {
    const empty: CallHandler = { handle: () => of(undefined) }
    const first = exchange("k1", undefined)
    first.response.statusCode = 204
    await expect(run(interceptor, first, empty)).resolves.toBeUndefined()
    expect(keys.store).toHaveBeenCalledWith(
      expect.objectContaining({ responseStatus: 204, responseBody: null }),
      expect.any(Date)
    )
    const replay = exchange("k1", undefined)
    replay.response.statusCode = 204
    await expect(run(interceptor, replay, empty)).resolves.toBeUndefined()
  })

  it("refuses a malformed key with 422 before touching the table", async () => {
    const refused = run(interceptor, exchange("two, keys", body), handler)
    await expect(refused).rejects.toMatchObject({
      code: "validation_failed",
      errors: [{ path: "Idempotency-Key", code: "invalid_format" }],
    })
    expect(handled).toBe(0)
  })

  it("throws outside a request's tenant scope rather than take a connection of its own", async () => {
    const call = exchange("k1", body)
    await expect(
      lastValueFrom(interceptor.intercept(call.context, handler))
    ).rejects.toThrow("No tenant scope")
  })
})
