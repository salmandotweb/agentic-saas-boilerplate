import { randomUUID } from "node:crypto"

import type { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
} from "@acme/shared/constants/app"
import type { AuditEvent } from "@acme/shared/constants/enums"
import {
  auditEventSchema,
  cursorPageSchema,
  sessionEnvelopeSchema,
} from "@acme/shared/schemas"
import { newId, uuidToId } from "@acme/shared/types/ids"
import { and, eq } from "drizzle-orm"
import request from "supertest"
import type { MockInstance } from "vitest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { Env } from "../src/config/env.js"
import type { Database } from "../src/database/database.types.js"
import type { MemberRole } from "../src/database/schema/enums.js"
import {
  auditEvents,
  invitations,
  members,
  projects,
  users,
  workspaces,
} from "../src/database/schema/index.js"
import { AuditService } from "../src/modules/audit/audit.service.js"
import type { MailQueue } from "../src/modules/mail/mail.service.js"
import {
  anAuditEventIn,
  aServiceTokenIn,
  mailQueuedTo,
  onPlan,
  spyOnMailQueue,
  uuidOf,
  verifyEmail,
} from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * The audit log over HTTP (scope 04; ADR-009), against the real PostgreSQL
 * from `DATABASE_URL`: the `member.*` and `project.*` events the services
 * write, and the one route that reads them.
 *
 * For each event: the change writes exactly one row, by whoever made it,
 * carrying ids and roles or the Project's name; a forced failure of that
 * record fails the request and leaves the change unmade, which is what "in
 * the same transaction" means; and a change the API refuses writes no row.
 * No payload holds an email address. Then `GET
 * /workspaces/:workspaceId/audit-events`: an `admin` floor, `403
 * feature_not_available` on a plan without `audit_log`, newest first in
 * keyset pages, each row in the shared shape with its actor named, and its
 * filters — the event, the actor by type or by id, and a window whose
 * `from` is inclusive and whose `to` is not.
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`
 * (its global setup migrates a database per worker).
 */

const PASSWORD = "correct horse battery staple"
const INVITATION_MAIL = "workspace-invitation"

let app: INestApplication
let db: Database
let audit: AuditService
let added: MockInstance<MailQueue["add"]>
let origin: string

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await app.init()

  db = fixtureDatabase()
  audit = app.get(AuditService)
  added = spyOnMailQueue(app)
  const config = app.get<ConfigService<Env, true>>(ConfigService)
  origin = config.get("CORS_ORIGIN", { infer: true }).split(",")[0]!.trim()
})

afterAll(async () => {
  await app?.close()
})

function freshEmail(): string {
  return `e2e-${randomUUID()}@example.com`
}

/** A write as `apps/web`'s `api()` sends it: an allowed `Origin` and the marker. */
function write(
  method: "post" | "patch" | "delete",
  path: string,
  cookie?: string
): request.Test {
  const test = request(app.getHttpServer())
    [method](`${API_BASE_PATH}${path}`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
  return cookie ? test.set("Cookie", cookie) : test
}

function read(path: string, cookie: string): request.Test {
  return request(app.getHttpServer())
    .get(`${API_BASE_PATH}${path}`)
    .set("Cookie", cookie)
}

interface Account {
  email: string
  cookie: string
  /** The UUID `audit_events` rows carry; `usr` is the same id on the wire. */
  userId: string
  usr: string
  /** The home sign-up created, where the account is `owner`: its UUID. */
  workspaceId: string
  /** The same Workspace's `ws_` id, which paths carry. */
  ws: string
}

/** A signed-up account whose address is confirmed, so it may invite. */
async function signUp(
  name = "Ada Lovelace",
  email = freshEmail()
): Promise<Account> {
  const response = await write("post", "/auth/register")
    .send({ email, password: PASSWORD, name })
    .expect(201)
  await verifyEmail(db, uuidOf(response.body.data.user.id as string))
  const cookie = (response.headers["set-cookie"] as unknown as string[])
    .find((line) => line.startsWith("acme_session="))!
    .split(";")[0]!
  const envelope = sessionEnvelopeSchema.parse(
    (await read("/auth/me", cookie).expect(200)).body.data
  )
  const usr = response.body.data.user.id as string
  const ws = envelope.workspaces[0]!.id
  return {
    email,
    cookie,
    userId: uuidOf(usr),
    usr,
    workspaceId: uuidOf(ws),
    ws,
  }
}

function invite(
  owner: Account,
  email: string,
  role: MemberRole = "member"
): request.Test {
  return write("post", `/workspaces/${owner.ws}/members`, owner.cookie).send({
    email,
    role,
  })
}

/** The token in the last `workspace-invitation` queued to `email`. */
function tokenMailedTo(email: string): string {
  const url = mailQueuedTo(added, email, INVITATION_MAIL).at(-1)?.props[
    "acceptUrl"
  ]
  if (typeof url !== "string") {
    throw new Error(`No ${INVITATION_MAIL} was queued to ${email}`)
  }
  return url.slice(url.lastIndexOf("/") + 1)
}

function accept(token: string, cookie: string): request.Test {
  return write("post", `/invitations/${token}/accept`, cookie)
}

/** A second account, invited into `owner`'s Workspace and accepted there. */
async function aMember(
  owner: Account,
  role: MemberRole = "member"
): Promise<Account> {
  const member = await signUp("Sam Okoro")
  await invite(owner, member.email, role).expect(201)
  await accept(tokenMailedTo(member.email), member.cookie).expect(200)
  return member
}

function entries(workspaceId: string, event?: AuditEvent) {
  return db
    .select()
    .from(auditEvents)
    .where(
      event
        ? and(
            eq(auditEvents.workspaceId, workspaceId),
            eq(auditEvents.event, event)
          )
        : eq(auditEvents.workspaceId, workspaceId)
    )
    .orderBy(auditEvents.createdAt, auditEvents.id)
}

/**
 * Runs `fn` while the record of `event` fails, as if the audit insert had,
 * and every other record goes through.
 */
async function whileRecordFails<T>(
  event: AuditEvent,
  fn: () => Promise<T>
): Promise<T> {
  const record = audit.record.bind(audit)
  const failing = vi
    .spyOn(audit, "record")
    .mockImplementation(async (tx, entry) => {
      if (entry.event === event) throw new Error(`the ${event} record fails`)
      return record(tx, entry)
    })
  try {
    return await fn()
  } finally {
    failing.mockRestore()
  }
}

async function roleOf(
  workspaceId: string,
  userId: string
): Promise<string | null> {
  const [row] = await db
    .select({ role: members.role })
    .from(members)
    .where(
      and(eq(members.workspaceId, workspaceId), eq(members.userId, userId))
    )
  return row?.role ?? null
}

async function aProject(owner: Account, name: string): Promise<string> {
  const created = await write(
    "post",
    `/workspaces/${owner.ws}/projects`,
    owner.cookie
  )
    .send({ name })
    .expect(201)
  return uuidOf(created.body.data.id as string)
}

function patchProject(
  owner: Account,
  projectId: string,
  body: Record<string, unknown>
): request.Test {
  return write(
    "patch",
    `/projects/${uuidToId(projectId, "proj")}`,
    owner.cookie
  ).send(body)
}

function deleteProject(owner: Account, projectId: string): request.Test {
  return write(
    "delete",
    `/projects/${uuidToId(projectId, "proj")}`,
    owner.cookie
  )
}

async function projectRow(projectId: string) {
  const [row] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId))
  return row ?? null
}

describe("a new Workspace's founding row", () => {
  it("sign-up writes the owner's member.joined and nothing else", async () => {
    const owner = await signUp()

    const written = await entries(owner.workspaceId)
    expect(written).toEqual([
      expect.objectContaining({
        event: "member.joined",
        actorType: "user",
        actorId: owner.userId,
        payload: { user_id: owner.userId, role: "owner" },
      }),
    ])
  })

  it("a failed member.joined record undoes the whole sign-up", async () => {
    const email = freshEmail()
    await whileRecordFails("member.joined", () =>
      write("post", "/auth/register")
        .send({ email, password: PASSWORD, name: "Rollback Tester" })
        .expect(500)
    )
    const account = await db.select().from(users).where(eq(users.email, email))
    expect(account).toHaveLength(0)
    expect(mailQueuedTo(added, email)).toHaveLength(0)
  })

  it("POST /workspaces writes the same row in the new Workspace", async () => {
    const owner = await signUp()
    const created = await write("post", "/workspaces", owner.cookie)
      .send({ name: "Second home" })
      .expect(201)

    const written = await entries(uuidOf(created.body.data.id as string))
    expect(written.map((entry) => [entry.event, entry.actorId])).toEqual([
      ["member.joined", owner.userId],
    ])
  })
})

describe("member.invited", () => {
  it("an invite writes one row with the invitation's id and role", async () => {
    const owner = await signUp()
    const email = freshEmail()
    const invited = await invite(owner, email, "viewer").expect(201)

    const written = await entries(owner.workspaceId, "member.invited")
    expect(written).toHaveLength(1)
    expect(written[0]).toMatchObject({
      actorType: "user",
      actorId: owner.userId,
      payload: { invitation_id: uuidOf(invited.body.data.id), role: "viewer" },
    })
  })

  it("a re-invite on the same row writes another; resend and revoke write none", async () => {
    const owner = await signUp()
    const email = freshEmail()
    const first = await invite(owner, email, "viewer").expect(201)
    const again = await invite(owner, email, "admin").expect(201)
    expect(again.body.data.id).toBe(first.body.data.id)

    await write(
      "post",
      `/workspaces/${owner.ws}/invitations/${first.body.data.id}/resend`,
      owner.cookie
    ).expect(200)
    await write(
      "delete",
      `/workspaces/${owner.ws}/invitations/${first.body.data.id}`,
      owner.cookie
    ).expect(204)

    const written = await entries(owner.workspaceId, "member.invited")
    expect(written.map((entry) => entry.payload)).toEqual([
      { invitation_id: uuidOf(first.body.data.id), role: "viewer" },
      { invitation_id: uuidOf(first.body.data.id), role: "admin" },
    ])
  })

  it("a failed record leaves no invitation and queues no mail", async () => {
    const owner = await signUp()
    const email = freshEmail()
    await whileRecordFails("member.invited", () =>
      invite(owner, email).expect(500)
    )

    const left = await db
      .select()
      .from(invitations)
      .where(eq(invitations.email, email))
    expect(left).toHaveLength(0)
    expect(mailQueuedTo(added, email)).toHaveLength(0)
    expect(await entries(owner.workspaceId, "member.invited")).toHaveLength(0)
  })

  it("a refused invite writes nothing", async () => {
    const owner = await signUp()
    await invite(owner, owner.email).expect(409)
    expect(await entries(owner.workspaceId, "member.invited")).toHaveLength(0)
  })
})

describe("member.joined on accepting", () => {
  it("accepting writes one row: who joined, as what, from which invitation", async () => {
    const owner = await signUp()
    const invitee = await signUp("Sam Okoro")
    const invited = await invite(owner, invitee.email, "viewer").expect(201)
    await accept(tokenMailedTo(invitee.email), invitee.cookie).expect(200)

    const written = (await entries(owner.workspaceId, "member.joined")).filter(
      (entry) => entry.actorId === invitee.userId
    )
    expect(written).toHaveLength(1)
    expect(written[0]).toMatchObject({
      actorType: "user",
      payload: {
        user_id: invitee.userId,
        role: "viewer",
        invitation_id: uuidOf(invited.body.data.id),
      },
    })
  })

  it("a failed record leaves the invitation open and nobody joined", async () => {
    const owner = await signUp()
    const invitee = await signUp("Sam Okoro")
    await invite(owner, invitee.email).expect(201)
    const token = tokenMailedTo(invitee.email)

    await whileRecordFails("member.joined", () =>
      accept(token, invitee.cookie).expect(500)
    )
    expect(await roleOf(owner.workspaceId, invitee.userId)).toBeNull()
    const [row] = await db
      .select()
      .from(invitations)
      .where(eq(invitations.email, invitee.email))
    expect(row!.acceptedAt).toBeNull()

    // Nothing was spent, so the same link still works.
    await accept(token, invitee.cookie).expect(200)
    expect(await roleOf(owner.workspaceId, invitee.userId)).toBe("member")
  })

  it("an accept from the wrong address writes nothing", async () => {
    const owner = await signUp()
    const invitee = await signUp("Sam Okoro")
    const stranger = await signUp("Lee Park")
    await invite(owner, invitee.email).expect(201)

    await accept(tokenMailedTo(invitee.email), stranger.cookie).expect(403)
    const written = await entries(owner.workspaceId, "member.joined")
    expect(written.map((entry) => entry.actorId)).toEqual([owner.userId])
  })

  it("someone already inside does not join twice", async () => {
    const owner = await signUp()
    const invitee = await signUp("Sam Okoro")
    await invite(owner, invitee.email).expect(201)
    // They became a Member some other way while the link was in flight.
    await db.insert(members).values({
      workspaceId: owner.workspaceId,
      userId: invitee.userId,
      role: "viewer",
    })

    await accept(tokenMailedTo(invitee.email), invitee.cookie).expect(200)
    const written = await entries(owner.workspaceId, "member.joined")
    expect(written.map((entry) => entry.actorId)).toEqual([owner.userId])
  })
})

describe("member.role_changed", () => {
  function setRole(owner: Account, userId: string, role: string) {
    return write(
      "patch",
      `/workspaces/${owner.ws}/members/${uuidToId(userId, "usr")}`,
      owner.cookie
    ).send({ role })
  }

  it("a role change writes one row with both roles", async () => {
    const owner = await signUp()
    const member = await aMember(owner, "member")
    await setRole(owner, member.userId, "admin").expect(200)

    const written = await entries(owner.workspaceId, "member.role_changed")
    expect(written).toHaveLength(1)
    expect(written[0]).toMatchObject({
      actorType: "user",
      actorId: owner.userId,
      payload: {
        user_id: member.userId,
        from_role: "member",
        to_role: "admin",
      },
    })
  })

  it("a failed record leaves the role as it was", async () => {
    const owner = await signUp()
    const member = await aMember(owner, "member")
    await whileRecordFails("member.role_changed", () =>
      setRole(owner, member.userId, "viewer").expect(500)
    )
    expect(await roleOf(owner.workspaceId, member.userId)).toBe("member")
    expect(
      await entries(owner.workspaceId, "member.role_changed")
    ).toHaveLength(0)
  })

  it("a refused change, and one to the role already held, write nothing", async () => {
    const owner = await signUp()
    const member = await aMember(owner, "member")
    const admin = await aMember(owner, "admin")

    // Only a transfer changes the owner's role.
    await write(
      "patch",
      `/workspaces/${owner.ws}/members/${owner.usr}`,
      admin.cookie
    )
      .send({ role: "viewer" })
      .expect(409)
    await setRole(owner, member.userId, "member").expect(200)

    expect(
      await entries(owner.workspaceId, "member.role_changed")
    ).toHaveLength(0)
  })
})

describe("member.role_changed on a transfer", () => {
  function transfer(owner: Account, userId: string, cookie = owner.cookie) {
    return write("post", `/workspaces/${owner.ws}/transfer`, cookie).send({
      user_id: uuidToId(userId, "usr"),
    })
  }

  async function ownerIdOf(workspaceId: string) {
    const [row] = await db
      .select({ ownerId: workspaces.ownerId })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
    return row?.ownerId ?? null
  }

  it("writes two rows, one per side, both by the owner who handed it over", async () => {
    const owner = await signUp()
    const member = await aMember(owner, "member")
    await transfer(owner, member.userId).expect(200)

    const written = await entries(owner.workspaceId, "member.role_changed")
    expect(written).toHaveLength(2)
    expect(written.map((entry) => entry.payload)).toEqual(
      expect.arrayContaining([
        { user_id: member.userId, from_role: "member", to_role: "owner" },
        { user_id: owner.userId, from_role: "owner", to_role: "admin" },
      ])
    )
    for (const entry of written) {
      expect(entry).toMatchObject({
        actorType: "user",
        actorId: owner.userId,
      })
    }
  })

  it("a failed record leaves the Workspace with the owner it had", async () => {
    const owner = await signUp()
    const member = await aMember(owner, "member")
    await whileRecordFails("member.role_changed", () =>
      transfer(owner, member.userId).expect(500)
    )

    expect(await roleOf(owner.workspaceId, owner.userId)).toBe("owner")
    expect(await roleOf(owner.workspaceId, member.userId)).toBe("member")
    expect(await ownerIdOf(owner.workspaceId)).toBe(owner.userId)
    expect(
      await entries(owner.workspaceId, "member.role_changed")
    ).toHaveLength(0)
  })

  it("a refused transfer writes nothing", async () => {
    const owner = await signUp()
    const admin = await aMember(owner, "admin")
    const stranger = await signUp("Lee Park")

    await transfer(owner, admin.userId, admin.cookie).expect(403)
    await transfer(owner, stranger.userId).expect(404)
    await transfer(owner, owner.userId).expect(409)

    expect(
      await entries(owner.workspaceId, "member.role_changed")
    ).toHaveLength(0)
  })
})

describe("member.removed", () => {
  function remove(owner: Account, userId: string, cookie = owner.cookie) {
    return write(
      "delete",
      `/workspaces/${owner.ws}/members/${uuidToId(userId, "usr")}`,
      cookie
    )
  }

  it("a removal writes one row with the Member's id and role", async () => {
    const owner = await signUp()
    const member = await aMember(owner, "viewer")
    await remove(owner, member.userId).expect(204)

    expect(await roleOf(owner.workspaceId, member.userId)).toBeNull()
    const written = await entries(owner.workspaceId, "member.removed")
    expect(written).toHaveLength(1)
    expect(written[0]).toMatchObject({
      actorType: "user",
      actorId: owner.userId,
      payload: { user_id: member.userId, role: "viewer" },
    })
  })

  it("a failed record leaves the Member in place", async () => {
    const owner = await signUp()
    const member = await aMember(owner, "viewer")
    await whileRecordFails("member.removed", () =>
      remove(owner, member.userId).expect(500)
    )
    expect(await roleOf(owner.workspaceId, member.userId)).toBe("viewer")
    expect(await entries(owner.workspaceId, "member.removed")).toHaveLength(0)
  })

  it("removing the owner is refused and writes nothing", async () => {
    const owner = await signUp()
    const admin = await aMember(owner, "admin")
    await remove(owner, owner.userId, admin.cookie).expect(409)
    expect(await entries(owner.workspaceId, "member.removed")).toHaveLength(0)
  })

  it("leaving writes one row, by the Member who left", async () => {
    const owner = await signUp()
    const member = await aMember(owner, "viewer")
    await remove(owner, member.userId, member.cookie).expect(204)

    expect(await roleOf(owner.workspaceId, member.userId)).toBeNull()
    const written = await entries(owner.workspaceId, "member.removed")
    expect(written).toHaveLength(1)
    expect(written[0]).toMatchObject({
      actorType: "user",
      actorId: member.userId,
      payload: { user_id: member.userId, role: "viewer" },
    })
  })

  it("a failed record on leaving keeps the Member in", async () => {
    const owner = await signUp()
    const member = await aMember(owner, "member")
    await whileRecordFails("member.removed", () =>
      remove(owner, member.userId, member.cookie).expect(500)
    )
    expect(await roleOf(owner.workspaceId, member.userId)).toBe("member")
    expect(await entries(owner.workspaceId, "member.removed")).toHaveLength(0)
  })

  it("the owner leaving is refused and writes nothing", async () => {
    const owner = await signUp()
    await aMember(owner, "admin")
    await remove(owner, owner.userId).expect(409)
    expect(await entries(owner.workspaceId, "member.removed")).toHaveLength(0)
  })
})

describe("project.created", () => {
  it("creating a Project writes one row with its id and name", async () => {
    const owner = await signUp()
    const projectId = await aProject(owner, "Checkout revamp")

    const written = await entries(owner.workspaceId, "project.created")
    expect(written).toEqual([
      expect.objectContaining({
        actorType: "user",
        actorId: owner.userId,
        payload: { project_id: projectId, name: "Checkout revamp" },
      }),
    ])
  })

  it("a failed record leaves no Project", async () => {
    const owner = await signUp()
    await whileRecordFails("project.created", () =>
      write("post", `/workspaces/${owner.ws}/projects`, owner.cookie)
        .send({ name: "Never committed" })
        .expect(500)
    )
    const left = await db
      .select()
      .from(projects)
      .where(eq(projects.workspaceId, owner.workspaceId))
    expect(left).toHaveLength(0)
  })
})

describe("project.archived and project.restored", () => {
  it("archiving writes one project.archived and deletes no audit row", async () => {
    const owner = await signUp()
    const projectId = await aProject(owner, "To archive")
    const before = await entries(owner.workspaceId)

    await patchProject(owner, projectId, { archived: true }).expect(200)
    const archivedAt = (await projectRow(projectId))!.archivedAt
    expect(archivedAt).not.toBeNull()
    // Archiving what is archived moves nothing and records nothing.
    await patchProject(owner, projectId, { archived: true }).expect(200)
    expect((await projectRow(projectId))!.archivedAt).toEqual(archivedAt)

    const after = await entries(owner.workspaceId)
    expect(after.map((entry) => entry.id)).toEqual(
      expect.arrayContaining(before.map((entry) => entry.id))
    )
    const recorded = after.filter(
      (entry) => !before.some((earlier) => earlier.id === entry.id)
    )
    expect(recorded).toHaveLength(1)
    expect(recorded[0]).toMatchObject({
      event: "project.archived",
      actorType: "user",
      actorId: owner.userId,
      payload: { project_id: projectId, name: "To archive" },
    })
  })

  it("a failed project.archived record leaves the Project active", async () => {
    const owner = await signUp()
    const projectId = await aProject(owner, "Stays active")
    await whileRecordFails("project.archived", () =>
      patchProject(owner, projectId, { archived: true }).expect(500)
    )
    expect((await projectRow(projectId))!.archivedAt).toBeNull()
    expect(await entries(owner.workspaceId, "project.archived")).toHaveLength(0)
  })

  it("restoring writes one project.restored", async () => {
    const owner = await signUp()
    const projectId = await aProject(owner, "To restore")
    await patchProject(owner, projectId, { archived: true }).expect(200)
    await patchProject(owner, projectId, { archived: false }).expect(200)

    expect((await projectRow(projectId))!.archivedAt).toBeNull()
    const written = await entries(owner.workspaceId, "project.restored")
    expect(written).toHaveLength(1)
    expect(written[0]).toMatchObject({
      actorType: "user",
      actorId: owner.userId,
      payload: { project_id: projectId, name: "To restore" },
    })
  })

  it("a failed project.restored record leaves the Project archived", async () => {
    const owner = await signUp()
    const projectId = await aProject(owner, "Stays archived")
    await patchProject(owner, projectId, { archived: true }).expect(200)
    await whileRecordFails("project.restored", () =>
      patchProject(owner, projectId, { archived: false }).expect(500)
    )
    expect((await projectRow(projectId))!.archivedAt).not.toBeNull()
    expect(await entries(owner.workspaceId, "project.restored")).toHaveLength(0)
  })

  it("a rename writes nothing: only the lifecycle is recorded", async () => {
    const owner = await signUp()
    const projectId = await aProject(owner, "Before")
    const before = await entries(owner.workspaceId)

    await patchProject(owner, projectId, {
      name: "After",
      description: "Only the fields changed.",
    }).expect(200)

    expect(await entries(owner.workspaceId)).toEqual(before)
  })
})

describe("project.deleted", () => {
  it("deleting writes one project.deleted, which outlives the Project with its earlier rows", async () => {
    const owner = await signUp()
    const projectId = await aProject(owner, "To delete")
    await deleteProject(owner, projectId).expect(204)

    expect(await projectRow(projectId)).toBeNull()
    const written = (await entries(owner.workspaceId)).filter(
      (entry) => entry.payload["project_id"] === projectId
    )
    expect(written.map((entry) => entry.event)).toEqual([
      "project.created",
      "project.deleted",
    ])
    expect(written[1]).toMatchObject({
      actorType: "user",
      actorId: owner.userId,
      payload: { project_id: projectId, name: "To delete" },
    })
  })

  it("a failed record leaves the Project in place", async () => {
    const owner = await signUp()
    const projectId = await aProject(owner, "Stays put")
    await whileRecordFails("project.deleted", () =>
      deleteProject(owner, projectId).expect(500)
    )
    expect(await projectRow(projectId)).not.toBeNull()
    expect(await entries(owner.workspaceId, "project.deleted")).toHaveLength(0)
  })

  it("an unknown Project is 404, and nothing is written", async () => {
    const owner = await signUp()
    await write("delete", `/projects/${newId("proj")}`, owner.cookie).expect(
      404
    )
    expect(await entries(owner.workspaceId, "project.deleted")).toHaveLength(0)
  })
})

// The audit log puts a Project's `name` on every `project.*` row, and a name
// is whatever the Member typed: the writer's address check leaves it alone,
// or the create would 500 and a Project renamed this way could never be
// archived, restored or deleted.
describe("a Project named like an address", () => {
  it("is created, renamed, archived, restored and deleted, each with its row", async () => {
    const owner = await signUp()
    const projectId = await aProject(owner, "checkout@2.0")
    await patchProject(owner, projectId, { name: "team@acme.io" }).expect(200)
    await patchProject(owner, projectId, { archived: true }).expect(200)
    await patchProject(owner, projectId, { archived: false }).expect(200)
    await deleteProject(owner, projectId).expect(204)

    const written = (await entries(owner.workspaceId)).filter(
      (entry) => entry.payload["project_id"] === projectId
    )
    expect(
      written.map((entry) => [entry.event, entry.payload["name"]])
    ).toEqual([
      ["project.created", "checkout@2.0"],
      ["project.archived", "team@acme.io"],
      ["project.restored", "team@acme.io"],
      ["project.deleted", "team@acme.io"],
    ])
  })
})

describe("payloads", () => {
  it("carry ids, roles and names, never an email address (ADR-009)", async () => {
    const owner = await signUp()
    // Five seats' worth of people: past Free's three.
    await onPlan(db, owner.workspaceId, "pro")
    const member = await aMember(owner, "member")
    const leaver = await aMember(owner, "viewer")
    const heir = await aMember(owner, "admin")
    await write(
      "delete",
      `/workspaces/${owner.ws}/members/${leaver.usr}`,
      leaver.cookie
    ).expect(204)
    await invite(owner, freshEmail(), "viewer").expect(201)
    await write(
      "patch",
      `/workspaces/${owner.ws}/members/${member.usr}`,
      owner.cookie
    )
      .send({ role: "admin" })
      .expect(200)
    await write(
      "delete",
      `/workspaces/${owner.ws}/members/${member.usr}`,
      owner.cookie
    ).expect(204)
    const projectId = await aProject(owner, "Every event")
    await patchProject(owner, projectId, { archived: true }).expect(200)
    await patchProject(owner, projectId, { archived: false }).expect(200)
    await deleteProject(owner, projectId).expect(204)
    await write("post", `/workspaces/${owner.ws}/transfer`, owner.cookie)
      .send({ user_id: heir.usr })
      .expect(200)

    const written = await entries(owner.workspaceId)
    expect(new Set(written.map((entry) => entry.event))).toEqual(
      new Set([
        "member.joined",
        "member.invited",
        "member.role_changed",
        "member.removed",
        "project.created",
        "project.archived",
        "project.restored",
        "project.deleted",
      ])
    )
    for (const entry of written) {
      expect(JSON.stringify(entry.payload)).not.toContain("@")
    }
  })
})

describe("GET /workspaces/:workspaceId/audit-events", () => {
  const page = cursorPageSchema(auditEventSchema)

  /** `home`'s log, read by `caller`, its owner unless a test says. */
  function list(
    home: Account,
    query: Record<string, string> = {},
    caller: Account = home
  ) {
    return read(`/workspaces/${home.ws}/audit-events`, caller.cookie).query(
      query
    )
  }

  /** The `evt_` ids of one page, as the list returns them. */
  async function listed(
    account: Account,
    query: Record<string, string> = {}
  ): Promise<string[]> {
    const response = await list(account, query).expect(200)
    return page.parse(response.body).data.map((entry) => entry.id)
  }

  function wire(eventId: string): string {
    return uuidToId(eventId, "evt")
  }

  /** A Workspace on Pro, whose plan includes the audit log. */
  async function aProHome(name = "Ada Lovelace"): Promise<Account> {
    const owner = await signUp(name)
    await onPlan(db, owner.workspaceId, "pro")
    return owner
  }

  it("is 403 feature_not_available on Free, the owner's request included", async () => {
    const owner = await signUp()

    const refused = await list(owner).expect(403)
    expect(refused.body).toMatchObject({
      code: "feature_not_available",
      detail: "The Free plan does not include this. Upgrade to use it.",
    })
  })

  it("answers on every plan that includes the audit log, and stops at a downgrade", async () => {
    const owner = await signUp()
    for (const plan of ["pro", "enterprise"] as const) {
      await onPlan(db, owner.workspaceId, plan)
      await list(owner).expect(200)
    }

    await onPlan(db, owner.workspaceId, "free")
    const refused = await list(owner).expect(403)
    expect(refused.body.code).toBe("feature_not_available")
  })

  it("is an admin's and the owner's: 403 below admin, naming the floor", async () => {
    const owner = await aProHome()
    const admin = await aMember(owner, "admin")
    await list(owner, {}, admin).expect(200)

    for (const role of ["member", "viewer"] as const) {
      const below = await aMember(owner, role)
      const refused = await list(owner, {}, below).expect(403)
      expect(refused.body).toMatchObject({
        code: "forbidden",
        detail: `Only admins and the owner can do this. You're a ${role}.`,
      })
    }
  })

  it("is 404 to someone outside the Workspace, and never shows another Workspace's events", async () => {
    const owner = await aProHome()
    const stranger = await aProHome("Lee Park")
    const theirs = await anAuditEventIn(db, {
      workspaceId: stranger.workspaceId,
    })

    await read(`/workspaces/${owner.ws}/audit-events`, stranger.cookie).expect(
      404
    )
    expect(await listed(owner)).not.toContain(wire(theirs))
  })

  it("is a person's to read: a service token is refused", async () => {
    const owner = await aProHome()
    const { token } = await aServiceTokenIn(db, {
      workspaceId: owner.workspaceId,
      createdBy: owner.userId,
      scopes: ["projects:read", "projects:write"],
    })

    const refused = await request(app.getHttpServer())
      .get(`${API_BASE_PATH}/workspaces/${owner.ws}/audit-events`)
      .set("Authorization", `Bearer ${token}`)
      .expect(403)
    expect(refused.body.code).toBe("forbidden")
  })

  it("lists newest first, each row in the shared shape, its ids prefixed and its actor named", async () => {
    const owner = await aProHome()
    const projectId = await aProject(owner, "Checkout revamp")

    const response = await list(owner).expect(200)
    const events = page.parse(response.body).data
    expect(events.map((entry) => entry.event)).toEqual([
      "project.created",
      "member.joined",
    ])
    expect(events[0]).toEqual({
      id: expect.stringMatching(/^evt_/),
      workspace_id: owner.ws,
      event: "project.created",
      actor: { type: "user", id: owner.usr, display_name: "Ada Lovelace" },
      payload: {
        project_id: uuidToId(projectId, "proj"),
        name: "Checkout revamp",
      },
      created_at: expect.any(String),
    })
    expect(events[1]).toMatchObject({
      actor: { type: "user", id: owner.usr },
      payload: { user_id: owner.usr, role: "owner" },
    })
  })

  it("names the system, a service token and an account that is gone", async () => {
    const owner = await aProHome()
    const { id: tokenId, token } = await aServiceTokenIn(db, {
      workspaceId: owner.workspaceId,
      createdBy: owner.userId,
      scopes: ["projects:write"],
      name: "Deploy bot",
    })
    await request(app.getHttpServer())
      .post(`${API_BASE_PATH}/workspaces/${owner.ws}/projects`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "Made by a machine" })
      .expect(201)
    const system = await anAuditEventIn(db, {
      workspaceId: owner.workspaceId,
      event: "workspace.plan_changed",
      payload: { from_plan: "free", to_plan: "pro" },
    })
    const gone = randomUUID()
    const departed = await anAuditEventIn(db, {
      workspaceId: owner.workspaceId,
      event: "member.removed",
      actorType: "user",
      actorId: gone,
      payload: { user_id: gone, role: "viewer" },
    })

    const events = page.parse((await list(owner).expect(200)).body).data
    const actorOf = (id: string) =>
      events.find((entry) => entry.id === wire(id))?.actor
    expect(actorOf(system)).toEqual({
      type: "system",
      id: null,
      display_name: "System",
    })
    expect(actorOf(departed)).toEqual({
      type: "user",
      id: uuidToId(gone, "usr"),
      display_name: "Former member",
    })
    expect(
      events.find((entry) => entry.actor.type === "service_token")
    ).toMatchObject({
      event: "project.created",
      actor: {
        type: "service_token",
        id: uuidToId(tokenId, "key"),
        display_name: "Deploy bot",
      },
    })
  })

  it("walks the log two at a time by keyset, with no row twice and none missed", async () => {
    const owner = await aProHome()
    // Sign-up's one row, now, and four older ones, oldest first.
    const [joined] = await entries(owner.workspaceId)
    const older: string[] = []
    for (const minute of [1, 2, 3, 4]) {
      older.push(
        await anAuditEventIn(db, {
          workspaceId: owner.workspaceId,
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, minute)),
        })
      )
    }

    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const query: Record<string, string> = { limit: "2" }
      if (cursor) query["cursor"] = cursor
      const body = page.parse((await list(owner, query).expect(200)).body)
      expect(body.data.length).toBeLessThanOrEqual(2)
      expect(body.has_more).toBe(body.next_cursor !== null)
      seen.push(...body.data.map((entry) => entry.id))
      cursor = body.next_cursor
      pages += 1
    } while (cursor && pages < 10)

    expect(pages).toBe(3)
    expect(seen).toEqual([joined!.id, ...older.reverse()].map(wire))
  })

  it("refuses a cursor from another filter or another Workspace", async () => {
    const owner = await aProHome()
    const other = await aProHome("Grace Hopper")
    for (const minute of [1, 2]) {
      await anAuditEventIn(db, {
        workspaceId: owner.workspaceId,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, minute)),
      })
    }
    const first = page.parse(
      (await list(owner, { limit: "1" }).expect(200)).body
    ).next_cursor
    expect(first).toEqual(expect.any(String))

    for (const [account, query] of [
      [owner, { limit: "1", cursor: first!, event: "project.created" }],
      [other, { limit: "1", cursor: first! }],
    ] as const) {
      const refused = await list(account, query).expect(422)
      expect(refused.body.errors[0]).toMatchObject({ path: "cursor" })
    }
  })

  it("filters by event", async () => {
    const owner = await aProHome()
    const projectId = await aProject(owner, "Filtered")
    await patchProject(owner, projectId, { archived: true }).expect(200)

    const archived = page.parse(
      (await list(owner, { event: "project.archived" }).expect(200)).body
    ).data
    expect(archived).toEqual([
      expect.objectContaining({
        event: "project.archived",
        payload: { project_id: uuidToId(projectId, "proj"), name: "Filtered" },
      }),
    ])
  })

  it("filters by the actor's type, and by one User or one token", async () => {
    const owner = await aProHome()
    const admin = await aMember(owner, "admin")
    const { id: tokenId, token } = await aServiceTokenIn(db, {
      workspaceId: owner.workspaceId,
      createdBy: owner.userId,
      scopes: ["projects:write"],
    })
    const byToken = await request(app.getHttpServer())
      .post(`${API_BASE_PATH}/workspaces/${owner.ws}/projects`)
      .set("Authorization", `Bearer ${token}`)
      .send({ name: "By the token" })
      .expect(201)
    const bySystem = await anAuditEventIn(db, {
      workspaceId: owner.workspaceId,
      event: "workspace.plan_changed",
      payload: { from_plan: "free", to_plan: "pro" },
    })
    await write("post", `/workspaces/${owner.ws}/projects`, admin.cookie)
      .send({ name: "By the admin" })
      .expect(201)

    const eventsOf = async (actor: string) =>
      page
        .parse((await list(owner, { actor }).expect(200)).body)
        .data.map((entry) => [entry.event, entry.actor.id])

    expect(await eventsOf("system")).toEqual([["workspace.plan_changed", null]])
    expect(await eventsOf("service_token")).toEqual([
      ["project.created", uuidToId(tokenId, "key")],
    ])
    expect(await eventsOf(uuidToId(tokenId, "key"))).toEqual([
      ["project.created", uuidToId(tokenId, "key")],
    ])
    expect(await eventsOf(admin.usr)).toEqual([
      ["project.created", admin.usr],
      ["member.joined", admin.usr],
    ])
    const byUsers = await eventsOf("user")
    expect(
      byUsers.every(([, id]) => id === owner.usr || id === admin.usr)
    ).toBe(true)
    expect(byUsers).toHaveLength((await entries(owner.workspaceId)).length - 2)
    expect(byToken.body.data.created_by).toBeNull()
    expect(await listed(owner, { actor: "user" })).not.toContain(wire(bySystem))
  })

  it("filters by a window whose from is inclusive and whose to is exclusive", async () => {
    const owner = await aProHome()
    const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute))
    const [before, atFrom, inside, atTo] = [
      await anAuditEventIn(db, {
        workspaceId: owner.workspaceId,
        createdAt: at(0),
      }),
      await anAuditEventIn(db, {
        workspaceId: owner.workspaceId,
        createdAt: at(10),
      }),
      await anAuditEventIn(db, {
        workspaceId: owner.workspaceId,
        createdAt: at(15),
      }),
      await anAuditEventIn(db, {
        workspaceId: owner.workspaceId,
        createdAt: at(20),
      }),
    ]

    const window = await listed(owner, {
      from: at(10).toISOString(),
      to: at(20).toISOString(),
    })
    expect(window).toEqual([wire(inside), wire(atFrom)])
    expect(window).not.toContain(wire(before))
    expect(window).not.toContain(wire(atTo))
    // An offset names the same instants.
    expect(
      await listed(owner, {
        from: "2026-01-01T01:10:00+01:00",
        to: "2026-01-01T01:20:00+01:00",
      })
    ).toEqual(window)
  })

  it("answers 422, not 500, to a bound PostgreSQL cannot read and to an end before its start", async () => {
    const owner = await aProHome()
    const refused = [
      ["from", "0000-01-01T00:00:00Z"],
      ["to", "0000-01-01T00:00:00Z"],
      ["from", "1969-12-31T23:59:59Z"],
      // 10000-01-01T13:59:59Z in UTC, written from a western offset.
      ["to", "9999-12-31T23:59:59-14:00"],
      ["from", "yesterday"],
    ] as const
    for (const [bound, value] of refused) {
      const answer = await list(owner, { [bound]: value }).expect(422)
      const paths = (answer.body.errors as { path: string }[]).map(
        (error) => error.path
      )
      expect(paths.length, `${bound}=${value}`).toBeGreaterThan(0)
      expect(new Set(paths), `${bound}=${value}`).toEqual(new Set([bound]))
    }

    const backwards = await list(owner, {
      from: "2026-01-02T00:00:00Z",
      to: "2026-01-01T00:00:00Z",
    }).expect(422)
    expect(backwards.body.errors).toEqual([
      expect.objectContaining({
        path: "to",
        message: "Choose an end after the start.",
      }),
    ])
  })

  it("refuses an event, an actor or a parameter it does not know, 422 on the field", async () => {
    const owner = await aProHome()
    for (const [name, value] of [
      ["event", "member.promoted"],
      ["actor", "robot"],
      ["actor", newId("proj")],
      ["order", "asc"],
    ] as const) {
      const refused = await list(owner, { [name]: value }).expect(422)
      expect(refused.body.code, `${name}=${value}`).toBe("validation_failed")
    }
  })
})
