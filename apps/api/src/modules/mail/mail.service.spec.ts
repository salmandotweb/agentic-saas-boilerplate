import type { Request, Response } from "express"

import { TenantScopes } from "../../common/tenant/tenant-scopes.js"
import { WorkspaceContextMissing } from "../../common/tenant/tenant.storage.js"
import { queueConfig } from "../../queue/queue.config.js"
import { QUEUES } from "../../queue/queue.constants.js"
import { requestContextMiddleware } from "../../telemetry/log-context.js"
import { getRequestId } from "../../telemetry/request-id.middleware.js"

import {
  AccountMailInScopeError,
  type MailQueue,
  MailService,
} from "./mail.service.js"
import { type AccountMailRequest, SEND_MAIL_JOB } from "./send-mail.job.js"

/**
 * The two ways a mail reaches the `mail` queue (architecture 06 §
 * Invariants): `send()` once its tenant scope commits, and
 * `sendAccountMail()` — the auth module's `verify-email`, `password-reset`
 * and `welcome` — at once, and only outside every scope. The queue is
 * mocked at its boundary and the scope opened on a stub transaction, as
 * `TenantScopes`' own spec does.
 */

const WORKSPACE = "01990000-0000-7000-8000-000000000010"

const verifyEmail: AccountMailRequest = {
  to: "ada@example.com",
  template: "verify-email",
  props: { name: "Ada", token: "secret" },
  key: "verify-email/1",
}

/** What every mail job is added with: the queue's options and its key. */
const QUEUED_AS = {
  ...queueConfig.jobOptions[QUEUES.MAIL],
  jobId: "verify-email/1",
}

/** Runs `fn` as a request would, inside the request's log context. */
async function inRequest(fn: () => Promise<void>): Promise<string> {
  const request = {} as Request
  await new Promise<void>((resolve, reject) => {
    requestContextMiddleware(request, {} as Response, () => {
      fn().then(resolve, reject)
    })
  })
  return getRequestId(request)
}

describe("MailService", () => {
  const add = vi.fn(async () => undefined)
  const mail = new MailService({ add } as unknown as MailQueue)
  const tx = { execute: vi.fn() }
  const scopes = new TenantScopes({
    transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(tx),
  } as never)

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("queues a scope's mail only once the scope has committed", async () => {
    let queuedInside = -1
    await scopes.run({ workspaceId: WORKSPACE }, async () => {
      mail.send(verifyEmail)
      queuedInside = add.mock.calls.length
    })

    expect(queuedInside).toBe(0)
    expect(add).toHaveBeenCalledTimes(1)
    expect(add).toHaveBeenCalledWith(
      SEND_MAIL_JOB,
      expect.objectContaining({ to: ["ada@example.com"] }),
      QUEUED_AS
    )
  })

  it("carries the id of the request that asked for a mail into its job", async () => {
    const requestId = await inRequest(async () => {
      await scopes.run({ workspaceId: WORKSPACE }, async () => {
        mail.send(verifyEmail)
      })
      await mail.sendAccountMail({ ...verifyEmail, key: "verify-email/2" })
    })

    expect(add).toHaveBeenCalledTimes(2)
    for (const [, data] of add.mock.calls as unknown as Array<
      [string, { requestId?: string }]
    >) {
      expect(data.requestId).toBe(requestId)
    }
  })

  it("queues a mail no request asked for with no request id", async () => {
    await mail.sendAccountMail(verifyEmail)

    const [, data] = add.mock.calls[0] as unknown as [string, object]
    expect(data).not.toHaveProperty("requestId")
  })

  it("refuses send() outside a scope, where there is no commit to wait for", () => {
    expect(() => mail.send(verifyEmail)).toThrow(WorkspaceContextMissing)
    expect(add).not.toHaveBeenCalled()
  })

  it("queues an account mail at once outside every scope", async () => {
    await mail.sendAccountMail(verifyEmail)

    expect(add).toHaveBeenCalledTimes(1)
    expect(add).toHaveBeenCalledWith(
      SEND_MAIL_JOB,
      expect.objectContaining({ template: "verify-email" }),
      QUEUED_AS
    )
  })

  it("refuses an account mail inside a scope, which a rollback could leave behind", async () => {
    await expect(
      scopes.run({ workspaceId: WORKSPACE }, () =>
        mail.sendAccountMail(verifyEmail)
      )
    ).rejects.toBeInstanceOf(AccountMailInScopeError)
    expect(add).not.toHaveBeenCalled()
  })
})
