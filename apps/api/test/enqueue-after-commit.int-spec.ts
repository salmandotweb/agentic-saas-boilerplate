import { randomUUID } from "node:crypto"

import { getQueueToken } from "@nestjs/bullmq"
import type { INestApplication } from "@nestjs/common"
import { Test } from "@nestjs/testing"
import { and, eq } from "drizzle-orm"
import type { MockInstance } from "vitest"

import { TenantScopes } from "../src/common/tenant/tenant-scopes.js"
import { WorkspaceContextMissing } from "../src/common/tenant/tenant.storage.js"
import { CoreModule } from "../src/core.module.js"
import type { Database } from "../src/database/database.types.js"
import {
  auditEvents,
  authTokens,
  invitations,
  users,
} from "../src/database/schema/index.js"
import { AuthModule } from "../src/modules/auth/auth.module.js"
import { AuthService } from "../src/modules/auth/auth.service.js"
import {
  AccountMailInScopeError,
  type MailQueue,
  MailService,
} from "../src/modules/mail/mail.service.js"
import type { SendMailRequest } from "../src/modules/mail/send-mail.job.js"
import { WorkspacesService } from "../src/modules/workspaces/workspaces.service.js"
import { QUEUES } from "../src/queue/queue.constants.js"
import { aWorkspace, mailQueuedTo, spyOnMailQueue } from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * Enqueue after commit (scope 10, "Tenant transactions and enqueue after
 * commit"; architecture 02 and 06 § Invariants): a job leaves the process
 * only once the transaction that wrote its rows has committed, so a
 * rolled-back invite and a rolled-back sign-up leave no mail — each producer
 * has already asked for its mail when the transaction rolls back — and a
 * committed one's job finds its rows there. The auth module's account mail,
 * the one exemption, is queued at once and refuses a tenant scope.
 *
 * Each case runs the service in the tenant scope its request would open
 * (`TenantScopes.run`, as `TenantTransactionInterceptor` does), against the
 * real PostgreSQL and the real `bullmq` schema. One module, no HTTP
 * (architecture 08). Run it with `pnpm --filter api test:e2e`.
 */

let app: INestApplication
let db: Database
let scopes: TenantScopes
let auth: AuthService
let mail: MailService
let workspaces: WorkspacesService
let mailQueue: MailQueue
let mailJobs: MockInstance<MailQueue["add"]>
let realMailAdd: MailQueue["add"]

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [CoreModule, AuthModule],
  }).compile()
  app = fixture.createNestApplication({ logger: false })
  await app.init()
  db = fixtureDatabase()
  scopes = app.get(TenantScopes)
  auth = app.get(AuthService)
  mail = app.get(MailService)
  workspaces = app.get(WorkspacesService)
  mailQueue = app.get<MailQueue>(getQueueToken(QUEUES.MAIL))
  realMailAdd = mailQueue.add.bind(mailQueue)
  mailJobs = spyOnMailQueue(app)
})

afterAll(async () => {
  await app?.close()
})

afterEach(() => {
  vi.restoreAllMocks()
  mailJobs = spyOnMailQueue(app)
})

const ROLLED_BACK = "the request fails after its writes"
const META = { ip: null, userAgent: null }

function freshEmail(): string {
  return `enqueue-${randomUUID()}@example.com`
}

describe("an invite", () => {
  it("rolled back after it was written leaves no invitation, no member.invited and no mail", async () => {
    const workspace = await aWorkspace(db)
    const email = freshEmail()
    const asked = vi.spyOn(mail, "send")

    await expect(
      scopes.run({ workspaceId: workspace.workspaceId }, async () => {
        await workspaces.invite(workspace.workspaceId, workspace.ownerId, {
          email,
          role: "viewer",
        })
        throw new Error(ROLLED_BACK)
      })
    ).rejects.toThrow(ROLLED_BACK)

    // The mail was asked for inside the transaction…
    expect(asked.mock.calls.some(([request]) => request.to === email)).toBe(
      true
    )
    // …and never reached the queue, because the transaction did not commit.
    expect(mailQueuedTo(mailJobs, email)).toHaveLength(0)
    expect(
      await db.select().from(invitations).where(eq(invitations.email, email))
    ).toHaveLength(0)
    expect(
      await db
        .select()
        .from(auditEvents)
        .where(eq(auditEvents.workspaceId, workspace.workspaceId))
    ).toHaveLength(0)
  })

  it("committed, queues its one mail when the invitation is already there", async () => {
    const workspace = await aWorkspace(db)
    const email = freshEmail()
    let visibleWhenQueued: number | null = null
    mailJobs.mockImplementationOnce(async (name, request, options) => {
      // The test's own connection sees only committed rows.
      const rows = await db
        .select()
        .from(invitations)
        .where(eq(invitations.email, request.to[0]!))
      visibleWhenQueued = rows.length
      return realMailAdd(name, request, options)
    })

    await scopes.run({ workspaceId: workspace.workspaceId }, () =>
      workspaces.invite(workspace.workspaceId, workspace.ownerId, {
        email,
        role: "viewer",
      })
    )

    expect(visibleWhenQueued).toBe(1)
    expect(mailQueuedTo(mailJobs, email, "workspace-invitation")).toHaveLength(
      1
    )
  })
})

describe("a sign-up", () => {
  it("rolled back after it asked for its verify-email leaves no account and no mail", async () => {
    const email = freshEmail()
    const send = mail.send.bind(mail)
    vi.spyOn(mail, "send").mockImplementation((request) => {
      send(request)
      throw new Error(ROLLED_BACK)
    })

    await expect(
      auth.register(
        { email, password: "a sound passphrase", name: "Ada" },
        META
      )
    ).rejects.toThrow(ROLLED_BACK)

    expect(mailQueuedTo(mailJobs, email)).toHaveLength(0)
    expect(
      await db.select().from(users).where(eq(users.email, email))
    ).toHaveLength(0)
  })

  it("committed, is queued once under the key its token names, with the account already there", async () => {
    const email = freshEmail()
    let visibleWhenQueued: number | null = null
    mailJobs.mockImplementationOnce(async (name, request, options) => {
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.email, request.to[0]!))
      visibleWhenQueued = rows.length
      return realMailAdd(name, request, options)
    })

    const issued = await auth.register(
      { email, password: "a sound passphrase", name: "Ada" },
      META
    )

    expect(visibleWhenQueued).toBe(1)
    const [token] = await db
      .select({ id: authTokens.id })
      .from(authTokens)
      .where(
        and(
          eq(authTokens.userId, issued.user.id),
          eq(authTokens.kind, "verify_email")
        )
      )
    const job = await mailQueue.getJob(`verify-email/${token!.id}`)
    expect(job?.data).toMatchObject({ to: [email], template: "verify-email" })
  })
})

describe("an account mail, the auth module's exemption", () => {
  function verification(
    email: string
  ): Extract<SendMailRequest, { template: "verify-email" }> {
    return {
      to: email,
      template: "verify-email",
      props: { name: "Ada", token: randomUUID() },
      key: `verify-email/${randomUUID()}`,
    }
  }

  it("is refused inside a tenant scope, where send() waits for the commit", async () => {
    const workspace = await aWorkspace(db)
    const email = freshEmail()

    await expect(
      scopes.run({ workspaceId: workspace.workspaceId }, () =>
        mail.sendAccountMail(verification(email))
      )
    ).rejects.toBeInstanceOf(AccountMailInScopeError)

    expect(mailQueuedTo(mailJobs, email)).toHaveLength(0)
  })

  it("is queued at once outside any scope, once the write that stored its token resolved", async () => {
    const email = freshEmail()
    const issued = await auth.register(
      { email, password: "a sound passphrase", name: "Ada" },
      META
    )
    let tokensWhenQueued: number | null = null
    mailJobs.mockImplementationOnce(async (name, request, options) => {
      const rows = await db
        .select()
        .from(authTokens)
        .where(
          and(
            eq(authTokens.userId, issued.user.id),
            eq(authTokens.kind, "verify_email")
          )
        )
      tokensWhenQueued = rows.length
      return realMailAdd(name, request, options)
    })

    await auth.resendVerification(issued.user.id)

    // Sign-up's token and the fresh one the resend mails.
    expect(tokensWhenQueued).toBe(2)
    expect(mailQueuedTo(mailJobs, email, "verify-email")).toHaveLength(2)
  })
})

describe("send()", () => {
  it("throws outside a tenant scope, where no commit would ever release its mail", () => {
    expect(() =>
      mail.send({
        to: freshEmail(),
        template: "welcome",
        props: { name: "Ada" },
      })
    ).toThrow(WorkspaceContextMissing)
  })

  it("queues one job for a mail sent twice under one key", async () => {
    const workspace = await aWorkspace(db)
    const email = freshEmail()
    const key = `welcome/${randomUUID()}`
    for (let round = 0; round < 2; round += 1) {
      await scopes.run({ workspaceId: workspace.workspaceId }, async () => {
        mail.send({
          to: email,
          template: "welcome",
          props: { name: "Ada" },
          key,
        })
      })
    }

    // Both reached the queue, which kept the first under the key.
    expect(mailQueuedTo(mailJobs, email, "welcome")).toHaveLength(2)
    const stored = await mailQueue.getJobs(["waiting", "delayed", "active"])
    expect(stored.filter((job) => job.data.to.includes(email))).toEqual([
      expect.objectContaining({ id: key }),
    ])
  })
})
