import { fixtureDatabase } from "./setup/fixture-database.js"
import { listening } from "./setup/listening.js"
import { randomUUID } from "node:crypto"

import type { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
} from "@acme/shared/constants/app"
import {
  acceptedInvitationSchema,
  invitationPreviewSchema,
  sessionEnvelopeSchema,
} from "@acme/shared/schemas"
import { newId } from "@acme/shared/types/ids"
import { isPlanLimitProblem } from "@acme/shared/types/problem"
import { and, eq, sql } from "drizzle-orm"
import request from "supertest"
import type { MockInstance } from "vitest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { Env } from "../src/config/env.js"
import type { Database, TenantDb } from "../src/database/database.types.js"
import {
  auditEvents,
  invitations,
  users,
  workspaces,
} from "../src/database/schema/index.js"
import { hashSecret } from "../src/modules/auth/core/session-token.js"
import type { MailQueue } from "../src/modules/mail/mail.service.js"
import { workspacesConfig } from "../src/modules/workspaces/workspaces.config.js"
import {
  mailQueuedTo,
  onPlan,
  spyOnMailQueue,
  uuidOf,
  verifyEmail,
} from "./builders.js"

/**
 * Invitations (scope 02, "Invitations: send, accept, resend, revoke, expiry,
 * seats"), against the real PostgreSQL from `DATABASE_URL`. Mail is
 * observed, not replaced: the spy on the `mail` queue's `add` sees each job
 * once its invite has committed, and reads the accept link the mail carries.
 * The seats are Free's 3 (scope 06, "Seat and Project limits in the domain
 * layer").
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`
 * (its global setup migrates a database per worker).
 */

const PASSWORD = "correct horse battery staple"
const TEMPLATE = "workspace-invitation"

let app: INestApplication
let db: Database
let added: MockInstance<MailQueue["add"]>
let origin: string
let appUrl: string

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await listening(app)

  db = fixtureDatabase()
  added = spyOnMailQueue(app)
  const config = app.get<ConfigService<Env, true>>(ConfigService)
  origin = config.get("CORS_ORIGIN", { infer: true }).split(",")[0]!.trim()
  appUrl = config.get("APP_URL", { infer: true }).replace(/\/+$/, "")
})

afterAll(async () => {
  await app?.close()
})

function freshEmail(): string {
  return `e2e-${randomUUID()}@example.com`
}

/** A write as `apps/web`'s `api()` sends it: an allowed `Origin` and the marker. */
function write(
  method: "post" | "delete",
  path: string,
  cookie?: string
): request.Test {
  const test = request(app.getHttpServer())
    [method](`${API_BASE_PATH}${path}`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
  return cookie ? test.set("Cookie", cookie) : test
}

function read(path: string, cookie?: string): request.Test {
  const test = request(app.getHttpServer()).get(`${API_BASE_PATH}${path}`)
  return cookie ? test.set("Cookie", cookie) : test
}

interface Account {
  email: string
  cookie: string
  userId: string
  /** The home sign-up created, where the account is `owner`. */
  workspaceId: string
}

/**
 * A signed-up account. Its address is confirmed, as an inviter's must be
 * (`email_unverified`), unless `verified` is false: the account as sign-up
 * leaves it, before its link is followed.
 */
async function signUp(
  name = "Ada Lovelace",
  email = freshEmail(),
  { verified = true }: { verified?: boolean } = {}
): Promise<Account> {
  const response = await write("post", "/auth/register")
    .send({ email, password: PASSWORD, name })
    .expect(201)
  if (verified) {
    await verifyEmail(db, uuidOf(response.body.data.user.id as string))
  }
  const cookie = (response.headers["set-cookie"] as unknown as string[])
    .find((line) => line.startsWith("acme_session="))!
    .split(";")[0]!
  const envelope = await session(cookie)
  return {
    email,
    cookie,
    userId: response.body.data.user.id as string,
    workspaceId: envelope.workspaces[0]!.id,
  }
}

async function session(cookie: string) {
  return sessionEnvelopeSchema.parse(
    (await read("/auth/me", cookie).expect(200)).body.data
  )
}

function invite(
  inviter: Account,
  email: string,
  role = "member"
): request.Test {
  return write(
    "post",
    `/workspaces/${inviter.workspaceId}/members`,
    inviter.cookie
  ).send({ email, role })
}

function accept(token: string, cookie?: string): request.Test {
  return write("post", `/invitations/${token}/accept`, cookie)
}

function preview(token: string): request.Test {
  return read(`/invitations/${token}`)
}

function mailsTo(email: string) {
  return mailQueuedTo(added, email, TEMPLATE)
}

/** The accept link in the last `workspace-invitation` queued to `email`. */
function linkMailedTo(email: string): { url: string; token: string } {
  const url = mailsTo(email).at(-1)?.props["acceptUrl"]
  if (typeof url !== "string") {
    throw new Error(`No ${TEMPLATE} was queued to ${email}`)
  }
  return { url, token: url.slice(url.lastIndexOf("/") + 1) }
}

async function memberIds(owner: Account): Promise<string[]> {
  const response = await read(
    `/workspaces/${owner.workspaceId}/members`,
    owner.cookie
  ).expect(200)
  return (response.body.data as { user_id: string }[]).map(
    (member) => member.user_id
  )
}

async function expire(
  invitationId: string,
  on: Database | TenantDb = db
): Promise<void> {
  await on
    .update(invitations)
    .set({ expiresAt: new Date(Date.now() - 60_000) })
    .where(eq(invitations.id, uuidOf(invitationId)))
}

/**
 * Sends `requests` while this test holds the Workspace row the way a plan
 * check does (`FOR NO KEY UPDATE`), and lets go once `waiting` of them wait
 * on it, by which time each has made every read it makes before its
 * transaction. `meanwhile` runs inside the hold first, as a write that got
 * the row ahead of them would.
 */
async function behindWorkspaceHold(
  workspaceId: string,
  requests: () => request.Test[],
  waiting: number,
  meanwhile: (tx: TenantDb) => Promise<void> = async () => {}
): Promise<request.Response[]> {
  let sent: Promise<request.Response>[] = []
  await db.transaction(async (tx) => {
    await tx
      .select({ id: workspaces.id })
      .from(workspaces)
      .where(eq(workspaces.id, uuidOf(workspaceId)))
      .for("no key update")
    const { rows } = await tx.execute<{ pid: number }>(
      sql`select pg_backend_pid() as pid`
    )
    sent = requests().map((test) => test.then((response) => response))
    await waitingBehind(rows[0]!.pid, waiting)
    await meanwhile(tx)
  })
  return Promise.all(sent)
}

/** Resolves once `count` backends wait on `holder`'s locks, directly or in line. */
async function waitingBehind(holder: number, count: number): Promise<void> {
  const deadline = Date.now() + 3_000
  for (;;) {
    const { rows } = await db.execute<{ waiting: number }>(sql`
      with recursive behind(pid) as (
        select pid from pg_stat_activity
        where ${holder}::int = any(pg_blocking_pids(pid))
        union
        select activity.pid from pg_stat_activity activity
        join behind on behind.pid = any(pg_blocking_pids(activity.pid))
      )
      select count(*)::int as waiting from behind`)
    if ((rows[0]?.waiting ?? 0) >= count) return
    if (Date.now() > deadline) {
      throw new Error(`${count} request(s) never waited on the Workspace row`)
    }
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

describe("an address that already has an account", () => {
  it("gets a link and becomes a Member only by accepting it", async () => {
    const owner = await signUp("Ada Lovelace")
    const invitee = await signUp("Sam Okoro")

    const invited = await invite(owner, invitee.email).expect(201)
    expect(invited.body.data).toMatchObject({
      email: invitee.email,
      role: "member",
      state: "pending",
      invited_by: owner.userId,
      accepted_at: null,
      revoked_at: null,
    })
    expect(invited.body.data).not.toHaveProperty("member")
    expect(await memberIds(owner)).not.toContain(invitee.userId)
    expect((await session(invitee.cookie)).workspaces).toHaveLength(1)

    const { url, token } = linkMailedTo(invitee.email)
    expect(url).toBe(`${appUrl}/invite/${token}`)
    expect(mailsTo(invitee.email).at(-1)!.props).toMatchObject({
      workspaceName: "Ada's workspace",
      inviterName: "Ada Lovelace",
      role: "member",
      // The mail says how long the link works, from the same config that
      // set its expiry.
      expiresInDays: workspacesConfig.invitationTtlDays,
    })

    const landing = invitationPreviewSchema.parse(
      (await preview(token).expect(200)).body.data
    )
    expect(landing).toMatchObject({
      workspace_name: "Ada's workspace",
      invited_by_name: "Ada Lovelace",
      masked_email: `e•••@example.com`,
      role: "member",
      state: "pending",
    })

    const accepted = acceptedInvitationSchema.parse(
      (await accept(token, invitee.cookie).expect(200)).body.data
    )
    expect(accepted).toMatchObject({
      workspace_id: owner.workspaceId,
      workspace_name: "Ada's workspace",
      role: "member",
    })

    expect(await memberIds(owner)).toContain(invitee.userId)
    const after = await session(invitee.cookie)
    expect(after.workspaces).toContainEqual(
      expect.objectContaining({ id: owner.workspaceId, role: "member" })
    )
    expect(after.preferences.last_workspace_id).toBe(owner.workspaceId)
  })

  it("is refused as 403 from a session with any other email, and the link stays open", async () => {
    const owner = await signUp()
    const invitee = await signUp()
    const stranger = await signUp()
    await invite(owner, invitee.email).expect(201)
    const { token } = linkMailedTo(invitee.email)

    const refused = await accept(token, stranger.cookie).expect(403)
    expect(refused.body.code).toBe("forbidden")
    expect(await memberIds(owner)).not.toContain(stranger.userId)
    expect((await preview(token).expect(200)).body.data.state).toBe("pending")

    await accept(token, invitee.cookie).expect(200)
  })

  it("matches the invited address case-insensitively", async () => {
    const owner = await signUp()
    const invitee = await signUp()
    const invited = await invite(owner, invitee.email.toUpperCase()).expect(201)
    expect(invited.body.data.email).toBe(invitee.email)
    const { token } = linkMailedTo(invitee.email)
    // An account whose stored address differs from the invitation's in
    // case alone is still the invited one.
    await db
      .update(users)
      .set({ email: invitee.email.toUpperCase() })
      .where(eq(users.id, uuidOf(invitee.userId)))

    await accept(token, invitee.cookie).expect(200)
    expect(await memberIds(owner)).toContain(invitee.userId)
  })
})

describe("an address with no account", () => {
  it("signs up with the invited address, then accepts", async () => {
    const owner = await signUp()
    const email = freshEmail()
    await invite(owner, email, "viewer").expect(201)
    const { token } = linkMailedTo(email)

    expect((await preview(token).expect(200)).body.data.state).toBe("pending")
    await accept(token).expect(401)

    const invitee = await signUp("Grace Hopper", email)
    const accepted = await accept(token, invitee.cookie).expect(200)
    expect(accepted.body.data.role).toBe("viewer")

    const workspaces = (await session(invitee.cookie)).workspaces
    expect(workspaces.map((workspace) => workspace.role).sort()).toEqual([
      "owner",
      "viewer",
    ])
  })
})

describe("GET /invitations/:token", () => {
  it("is 404 for a token that was never issued", async () => {
    const missing = await preview("aNeverIssuedTokenOfTheRightShape00").expect(
      404
    )
    expect(missing.body.code).toBe("not_found")
    await preview("not!a%20token").expect(404)
  })

  it("describes an accepted invitation, and a second accept is 404", async () => {
    // Two names, so the preview's inviter cannot be the person who accepted
    // (`accepted_by`), nor the Workspace their own home.
    const owner = await signUp("Ada Lovelace")
    const invitee = await signUp("Grace Hopper")
    await invite(owner, invitee.email).expect(201)
    const { token } = linkMailedTo(invitee.email)
    await accept(token, invitee.cookie).expect(200)

    const landing = invitationPreviewSchema.parse(
      (await preview(token).expect(200)).body.data
    )
    expect(landing).toMatchObject({
      workspace_name: "Ada's workspace",
      invited_by_name: "Ada Lovelace",
      state: "accepted",
    })
    expect(landing.invited_by_name).not.toBe("Grace Hopper")
    expect(landing.workspace_name).not.toBe("Grace's workspace")
    await accept(token, invitee.cookie).expect(404)
  })
})

describe("resend", () => {
  it("sends a working link on the same row, and the link it replaced is 404", async () => {
    const owner = await signUp()
    const invitee = await signUp()
    const invited = await invite(owner, invitee.email).expect(201)
    const replaced = linkMailedTo(invitee.email).token

    const resent = await write(
      "post",
      `/workspaces/${owner.workspaceId}/invitations/${invited.body.data.id}/resend`,
      owner.cookie
    ).expect(200)
    expect(resent.body.data).toMatchObject({
      id: invited.body.data.id,
      state: "pending",
    })
    expect(mailsTo(invitee.email)).toHaveLength(2)
    const { token } = linkMailedTo(invitee.email)
    expect(token).not.toBe(replaced)

    await preview(replaced).expect(404)
    await accept(replaced, invitee.cookie).expect(404)

    expect((await preview(token).expect(200)).body.data.state).toBe("pending")
    await accept(token, invitee.cookie).expect(200)

    const again = await write(
      "post",
      `/workspaces/${owner.workspaceId}/invitations/${invited.body.data.id}/resend`,
      owner.cookie
    ).expect(409)
    expect(again.body.code).toBe("conflict")
  })

  it("is refused below admin", async () => {
    const owner = await signUp()
    const member = await signUp()
    await invite(owner, member.email).expect(201)
    await accept(linkMailedTo(member.email).token, member.cookie).expect(200)
    const invited = await invite(owner, freshEmail()).expect(201)

    const path = `/workspaces/${owner.workspaceId}/invitations/${invited.body.data.id}`
    const resend = await write("post", `${path}/resend`, member.cookie).expect(
      403
    )
    expect(resend.body.code).toBe("forbidden")
    await write("delete", path, member.cookie).expect(403)
  })
})

/**
 * An invitation mails a stranger in the Workspace's name, so an account
 * whose own address is unconfirmed may neither send nor resend one: `403
 * email_unverified`, which confirming the address lifts, and which the web
 * answers with "Confirm {email} to invite teammates."
 */
describe("an inviter whose email address is unconfirmed", () => {
  const UNCONFIRMED = "Confirm your email address before inviting people."

  /** The Workspace's invitation rows, to `email` alone when it is given. */
  function invitationsIn(workspaceId: string, email?: string) {
    return db
      .select()
      .from(invitations)
      .where(
        and(
          eq(invitations.workspaceId, uuidOf(workspaceId)),
          email === undefined ? undefined : eq(invitations.email, email)
        )
      )
  }

  it("may not invite: 403 email_unverified, with nothing written and no mail queued", async () => {
    const owner = await signUp("Ada Lovelace", freshEmail(), {
      verified: false,
    })
    const email = freshEmail()

    const refused = await invite(owner, email).expect(403)

    expect(refused.body).toMatchObject({
      code: "email_unverified",
      status: 403,
      detail: UNCONFIRMED,
    })
    expect(await invitationsIn(owner.workspaceId)).toEqual([])
    expect(
      await db
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.workspaceId, uuidOf(owner.workspaceId)),
            eq(auditEvents.event, "member.invited")
          )
        )
    ).toEqual([])
    expect(mailsTo(email)).toEqual([])

    // Confirming the address is what lifts the refusal.
    await verifyEmail(db, uuidOf(owner.userId))
    await invite(owner, email).expect(201)
    expect(mailsTo(email)).toHaveLength(1)
  })

  it("may not resend one: 403 email_unverified, the invitation as it was and no mail queued", async () => {
    const owner = await signUp()
    // An admin who joined from their invitation without confirming the
    // address they signed up with.
    const admin = await signUp("Sam Okoro", freshEmail(), { verified: false })
    await invite(owner, admin.email, "admin").expect(201)
    await accept(linkMailedTo(admin.email).token, admin.cookie).expect(200)
    const email = freshEmail()
    const invited = await invite(owner, email).expect(201)
    const before = await invitationsIn(owner.workspaceId, email)
    const { token } = linkMailedTo(email)

    const refused = await write(
      "post",
      `/workspaces/${owner.workspaceId}/invitations/${invited.body.data.id}/resend`,
      admin.cookie
    ).expect(403)

    expect(refused.body).toMatchObject({
      code: "email_unverified",
      detail: UNCONFIRMED,
    })
    expect(before).toHaveLength(1)
    expect(await invitationsIn(owner.workspaceId, email)).toEqual(before)
    expect(mailsTo(email)).toHaveLength(1)
    expect((await preview(token).expect(200)).body.data.state).toBe("pending")
  })
})

describe("expiry", () => {
  it("re-inviting an expired address returns the same invitation with a new expires_at, and the new link accepts", async () => {
    const owner = await signUp("Ada Lovelace")
    const invitee = await signUp("Grace Hopper")
    const invited = await invite(owner, invitee.email).expect(201)
    const expired = linkMailedTo(invitee.email).token
    await expire(invited.body.data.id)

    const landing = invitationPreviewSchema.parse(
      (await preview(expired).expect(200)).body.data
    )
    expect(landing).toMatchObject({
      workspace_name: "Ada's workspace",
      invited_by_name: "Ada Lovelace",
      state: "expired",
    })
    const dead = await accept(expired, invitee.cookie).expect(404)
    expect(dead.body.code).toBe("not_found")

    const renewed = await invite(owner, invitee.email, "admin").expect(201)
    expect(renewed.body.data).toMatchObject({
      id: invited.body.data.id,
      state: "pending",
      role: "admin",
    })
    expect(new Date(renewed.body.data.expires_at).getTime()).toBeGreaterThan(
      Date.now()
    )

    const { token } = linkMailedTo(invitee.email)
    await preview(expired).expect(404)
    const accepted = await accept(token, invitee.cookie).expect(200)
    expect(accepted.body.data.role).toBe("admin")
  })
})

describe("revoke", () => {
  it("ends the link and frees the address for a new invitation", async () => {
    const owner = await signUp("Ada Lovelace")
    const invitee = await signUp("Grace Hopper")
    const invited = await invite(owner, invitee.email).expect(201)
    const { token } = linkMailedTo(invitee.email)
    const path = `/workspaces/${owner.workspaceId}/invitations/${invited.body.data.id}`

    await write("delete", path, owner.cookie).expect(204)
    await write("delete", path, owner.cookie).expect(204)

    const landing = invitationPreviewSchema.parse(
      (await preview(token).expect(200)).body.data
    )
    expect(landing).toMatchObject({
      workspace_name: "Ada's workspace",
      invited_by_name: "Ada Lovelace",
      state: "revoked",
    })
    await accept(token, invitee.cookie).expect(404)
    await write("post", `${path}/resend`, owner.cookie).expect(409)

    const fresh = await invite(owner, invitee.email).expect(201)
    expect(fresh.body.data.id).not.toBe(invited.body.data.id)
    await accept(linkMailedTo(invitee.email).token, invitee.cookie).expect(200)
  })

  it("is 409 once the invitation was accepted, and 404 for an unknown id", async () => {
    const owner = await signUp()
    const invitee = await signUp()
    const invited = await invite(owner, invitee.email).expect(201)
    await accept(linkMailedTo(invitee.email).token, invitee.cookie).expect(200)

    const base = `/workspaces/${owner.workspaceId}/invitations`
    const accepted = await write(
      "delete",
      `${base}/${invited.body.data.id}`,
      owner.cookie
    ).expect(409)
    expect(accepted.body.code).toBe("conflict")
    await write("delete", `${base}/${newId("inv")}`, owner.cookie).expect(404)
    await write("delete", `${base}/${randomUUID()}`, owner.cookie).expect(422)
  })
})

describe("inviting", () => {
  it("a current Member is 409", async () => {
    const owner = await signUp()
    const invitee = await signUp()

    const self = await invite(owner, owner.email).expect(409)
    expect(self.body.code).toBe("conflict")

    await invite(owner, invitee.email).expect(201)
    await accept(linkMailedTo(invitee.email).token, invitee.cookie).expect(200)
    await invite(owner, invitee.email).expect(409)
  })

  it("stops at maxOpenInvitations pending, and still renews one of them", async () => {
    const owner = await signUp()
    // Free's three seats would refuse long before the cap does.
    await onPlan(db, uuidOf(owner.workspaceId), "pro")
    const seeded = Array.from(
      { length: workspacesConfig.maxOpenInvitations },
      () => ({
        workspaceId: uuidOf(owner.workspaceId),
        email: freshEmail(),
        role: "viewer" as const,
        tokenHash: hashSecret(randomUUID()),
        invitedBy: uuidOf(owner.userId),
        expiresAt: new Date(Date.now() + 86_400_000),
      })
    )
    await db.insert(invitations).values(seeded)

    const full = await invite(owner, freshEmail()).expect(409)
    expect(full.body.code).toBe("conflict")

    const renewed = await invite(owner, seeded[0]!.email).expect(201)
    expect(renewed.body.data.state).toBe("pending")
  })

  it("stores the token only as its hash", async () => {
    const owner = await signUp()
    const email = freshEmail()
    const invited = await invite(owner, email).expect(201)
    const { token } = linkMailedTo(email)

    const [row] = await db
      .select()
      .from(invitations)
      .where(eq(invitations.id, uuidOf(invited.body.data.id)))
    expect(row!.tokenHash).toBe(hashSecret(token))
    for (const value of Object.values(row!)) {
      expect(String(value)).not.toContain(token)
    }
  })
})

describe("seats (Members plus open invitations)", () => {
  /** Free's refusal of a fourth seat, and the body that names it (scope 06). */
  function expectSeatsFull(response: request.Response): void {
    expect(response.body).toMatchObject({
      type: "urn:acme:problem:plan_limit_reached",
      status: 403,
      code: "plan_limit_reached",
      limit: { key: "seats", value: 3 },
      current: 3,
      upgrade_path: "pro",
    })
    expect(isPlanLimitProblem(response.body)).toBe(true)
  }

  function resend(owner: Account, invitationId: string): request.Test {
    return write(
      "post",
      `/workspaces/${owner.workspaceId}/invitations/${invitationId}/resend`,
      owner.cookie
    )
  }

  async function invitedRows(owner: Account) {
    return db
      .select()
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.workspaceId, uuidOf(owner.workspaceId)),
          eq(auditEvents.event, "member.invited")
        )
      )
  }

  it("after sign-up, invite and accept, refuses the fourth seat on Free as 403 plan_limit_reached", async () => {
    const owner = await signUp()
    const member = await signUp()
    await invite(owner, member.email).expect(201)
    await accept(linkMailedTo(member.email).token, member.cookie).expect(200)
    // Accepting turned an open invitation into a Member: still two seats.
    await invite(owner, freshEmail()).expect(201)

    const fourth = freshEmail()
    const refused = await invite(owner, fourth).expect(403)
    expectSeatsFull(refused)
    expect(refused.body.detail).toBe(
      "The Free plan includes 3 seats (members plus open invitations), and this workspace has 3. Upgrade to Pro for more."
    )
    // Nothing of the refused invitation was written or sent.
    expect(
      await db.select().from(invitations).where(eq(invitations.email, fourth))
    ).toHaveLength(0)
    expect(mailsTo(fourth)).toHaveLength(0)
    expect(await invitedRows(owner)).toHaveLength(2)
  })

  it("revoking frees the seat", async () => {
    const owner = await signUp()
    const first = await invite(owner, freshEmail()).expect(201)
    await invite(owner, freshEmail()).expect(201)
    const waiting = freshEmail()
    expectSeatsFull(await invite(owner, waiting).expect(403))

    await write(
      "delete",
      `/workspaces/${owner.workspaceId}/invitations/${first.body.data.id}`,
      owner.cookie
    ).expect(204)
    await invite(owner, waiting).expect(201)
    expectSeatsFull(await invite(owner, freshEmail()).expect(403))
  })

  it("an expired invitation holds no seat, and renewing it takes one again", async () => {
    const owner = await signUp()
    const lapsing = freshEmail()
    const lapsed = await invite(owner, lapsing).expect(201)
    await invite(owner, freshEmail()).expect(201)
    await expire(lapsed.body.data.id)
    // The owner and one pending invitation: the expired one's seat is free.
    await invite(owner, freshEmail()).expect(201)

    expectSeatsFull(await resend(owner, lapsed.body.data.id).expect(403))
    expectSeatsFull(await invite(owner, lapsing).expect(403))
    // Neither refusal renewed it: the link it was sent is still the one, expired.
    const landing = invitationPreviewSchema.parse(
      (await preview(linkMailedTo(lapsing).token).expect(200)).body.data
    )
    expect(landing).toMatchObject({
      workspace_name: "Ada's workspace",
      invited_by_name: "Ada Lovelace",
      state: "expired",
    })
  })

  it("renewing a pending invitation takes no second seat", async () => {
    const owner = await signUp()
    const pending = freshEmail()
    const invited = await invite(owner, pending).expect(201)
    await invite(owner, freshEmail()).expect(201)

    // Full, but a resend or a re-invite of a pending one adds nobody.
    await resend(owner, invited.body.data.id).expect(200)
    const renewed = await invite(owner, pending, "viewer").expect(201)
    expect(renewed.body.data).toMatchObject({
      id: invited.body.data.id,
      role: "viewer",
    })
    expectSeatsFull(await invite(owner, freshEmail()).expect(403))
  })

  it("gives the last seat to one of two invitations racing for it", async () => {
    const owner = await signUp()
    await invite(owner, freshEmail()).expect(201)

    const raced = await Promise.all([
      invite(owner, freshEmail()),
      invite(owner, freshEmail()),
    ])
    expect(raced.map((response) => response.status).sort()).toEqual([201, 403])
    expectSeatsFull(raced.find((response) => response.status === 403)!)
  })

  // Whether a renewal takes a seat is decided on the invitation as it
  // stands once the Workspace row is held, not as the request first read it.
  it("answers both of two resends racing on an expired invitation, which takes one seat between them", async () => {
    const owner = await signUp()
    const lapsing = freshEmail()
    const lapsed = await invite(owner, lapsing).expect(201)
    await invite(owner, freshEmail()).expect(201)
    await expire(lapsed.body.data.id)

    // Both read it expired, and wait for the row with two of three seats taken.
    const resent = await behindWorkspaceHold(
      owner.workspaceId,
      () => [
        resend(owner, lapsed.body.data.id),
        resend(owner, lapsed.body.data.id),
      ],
      2
    )
    // The first renews it into the last seat; the second finds it pending.
    expect(resent.map((response) => response.status)).toEqual([200, 200])
    expect(resent[0]!.body.data.id).toBe(lapsed.body.data.id)
    const landing = await preview(linkMailedTo(lapsing).token).expect(200)
    expect(landing.body.data.state).toBe("pending")
    expectSeatsFull(await invite(owner, freshEmail()).expect(403))
  })

  it("takes a seat again for an invitation that expired while its resend waited", async () => {
    const owner = await signUp()
    const lapsing = freshEmail()
    const lapsed = await invite(owner, lapsing).expect(201)
    await invite(owner, freshEmail()).expect(201)
    const taker = freshEmail()

    // The resend reads it pending with all three seats taken, then waits;
    // meanwhile it expires, and an invite that counted it expired takes the
    // seat it held.
    const [resent] = await behindWorkspaceHold(
      owner.workspaceId,
      () => [resend(owner, lapsed.body.data.id)],
      1,
      async (tx) => {
        await expire(lapsed.body.data.id, tx)
        await tx.insert(invitations).values({
          workspaceId: uuidOf(owner.workspaceId),
          email: taker,
          role: "viewer",
          tokenHash: hashSecret(randomUUID()),
          invitedBy: uuidOf(owner.userId),
          expiresAt: new Date(Date.now() + 86_400_000),
        })
      }
    )
    expectSeatsFull(resent!)
    // It was not renewed over the limit: no new link, and the old one is expired.
    expect(mailsTo(lapsing)).toHaveLength(1)
    const landing = await preview(linkMailedTo(lapsing).token).expect(200)
    expect(landing.body.data.state).toBe("expired")
  })

  it("counts no seats on Pro, whose seats are unlimited", async () => {
    const owner = await signUp()
    await onPlan(db, uuidOf(owner.workspaceId), "pro")
    for (let i = 0; i < 4; i += 1) {
      await invite(owner, freshEmail()).expect(201)
    }
  })
})
