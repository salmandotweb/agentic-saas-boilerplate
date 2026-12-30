import { randomUUID } from "node:crypto"

import type { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
  IDEMPOTENCY_KEY_HEADER,
} from "@acme/shared/constants/app"
import type { AuditEvent } from "@acme/shared/constants/enums"
import {
  envelopeSchema,
  projectSchema,
  sessionEnvelopeSchema,
} from "@acme/shared/schemas"
import { uuidToId } from "@acme/shared/types/ids"
import { isPlanLimitProblem } from "@acme/shared/types/problem"
import { and, eq, sql } from "drizzle-orm"
import request from "supertest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { Env } from "../src/config/env.js"
import type { Database } from "../src/database/database.types.js"
import type { MemberRole } from "../src/database/schema/enums.js"
import { auditEvents, members, projects } from "../src/database/schema/index.js"
import {
  aServiceTokenIn,
  onPlan,
  uuidOf,
  verifyEmail,
  waitingBehind,
} from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"
import { listening } from "./setup/listening.js"

/**
 * Projects, the template's example resource (scope 03), and the Project
 * limit (scope 06, "Seat and Project limits in the domain layer"), over HTTP
 * against the real PostgreSQL from `DATABASE_URL`.
 *
 * `projects` counts active Projects, and restoring one is checked like a
 * create. A `member` creates and edits; archive, restore and delete are
 * `project:manage`, `admin` and above (architecture 02). An archived Project
 * leaves the default list and is read-only until it is restored. A deleted
 * Project is gone whole, while its audit events stay; deleting the Workspace
 * takes every row it holds, the audit log's included (scope 02, "Delete
 * rules").
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`
 * (its global setup migrates a database per worker).
 */

const PASSWORD = "correct horse battery staple"
const ARCHIVED_READ_ONLY =
  "This project is archived, so it is read-only. Restore it to change it."

let app: INestApplication
let db: Database
let origin: string

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await listening(app)

  db = fixtureDatabase()
  const config = app.get<ConfigService<Env, true>>(ConfigService)
  origin = config.get("CORS_ORIGIN", { infer: true }).split(",")[0]!.trim()
})

afterAll(async () => {
  await app?.close()
})

/** A write as `apps/web`'s `api()` sends it: an allowed `Origin` and the marker. */
function write(
  method: "post" | "patch" | "delete",
  path: string,
  cookie: string
): request.Test {
  return request(app.getHttpServer())
    [method](`${API_BASE_PATH}${path}`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
    .set("Cookie", cookie)
}

function read(path: string, cookie: string): request.Test {
  return request(app.getHttpServer())
    .get(`${API_BASE_PATH}${path}`)
    .set("Cookie", cookie)
}

interface Account {
  cookie: string
  /** The User's UUID. */
  userId: string
  /** The Workspace this account acts in: its UUID. */
  workspaceId: string
  /** The same Workspace's `ws_` id, which paths carry. */
  ws: string
}

/** A signed-up account whose address is confirmed, so it may invite. */
async function signUp(name = "Ada Lovelace"): Promise<Account> {
  const response = await request(app.getHttpServer())
    .post(`${API_BASE_PATH}/auth/register`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
    .send({
      email: `e2e-${randomUUID()}@example.com`,
      password: PASSWORD,
      name,
    })
    .expect(201)
  await verifyEmail(db, uuidOf(response.body.data.user.id as string))
  const cookie = (response.headers["set-cookie"] as unknown as string[])
    .find((line) => line.startsWith("acme_session="))!
    .split(";")[0]!
  const envelope = sessionEnvelopeSchema.parse(
    (await read("/auth/me", cookie).expect(200)).body.data
  )
  const ws = envelope.workspaces[0]!.id
  return {
    cookie,
    userId: uuidOf(response.body.data.user.id as string),
    workspaceId: uuidOf(ws),
    ws,
  }
}

/** Another account, a Member of `owner`'s Workspace at `role`, acting in it. */
async function aMemberOf(owner: Account, role: MemberRole): Promise<Account> {
  const member = await signUp("Sam Okoro")
  await db
    .insert(members)
    .values({ workspaceId: owner.workspaceId, userId: member.userId, role })
  return { ...member, workspaceId: owner.workspaceId, ws: owner.ws }
}

/** Creates a Project over HTTP; the response, so a test can expect a refusal. */
function create(
  account: Account,
  name: string,
  extra: Record<string, unknown> = {}
): request.Test {
  return write(
    "post",
    `/workspaces/${account.ws}/projects`,
    account.cookie
  ).send({ name, ...extra })
}

async function aProject(account: Account, name: string): Promise<string> {
  const created = await create(account, name).expect(201)
  return uuidOf(created.body.data.id as string)
}

function patch(
  account: Account,
  projectId: string,
  body: Record<string, unknown>
): request.Test {
  return write(
    "patch",
    `/projects/${uuidToId(projectId, "proj")}`,
    account.cookie
  ).send(body)
}

function remove(account: Account, projectId: string): request.Test {
  return write(
    "delete",
    `/projects/${uuidToId(projectId, "proj")}`,
    account.cookie
  )
}

async function projectRow(projectId: string) {
  const [row] = await db
    .select()
    .from(projects)
    .where(eq(projects.id, projectId))
  return row ?? null
}

function entries(workspaceId: string, event: AuditEvent) {
  return db
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.workspaceId, workspaceId),
        eq(auditEvents.event, event)
      )
    )
}

/** Free's refusal of a fourth active Project, and the body that names it. */
function expectProjectsFull(response: request.Response): void {
  expect(response.body).toMatchObject({
    type: "urn:acme:problem:plan_limit_reached",
    status: 403,
    code: "plan_limit_reached",
    limit: { key: "projects", value: 3 },
    current: 3,
    upgrade_path: "pro",
  })
  expect(isPlanLimitProblem(response.body)).toBe(true)
}

describe("creating a Project", () => {
  it("answers 201 with the Project in its shared shape, created by the caller", async () => {
    const owner = await signUp()

    const created = await create(owner, "Checkout revamp", {
      description: "Guest checkout.",
    }).expect(201)

    const project = envelopeSchema(projectSchema).parse(created.body).data
    expect(project).toMatchObject({
      workspace_id: owner.ws,
      name: "Checkout revamp",
      slug: "checkout-revamp",
      description: "Guest checkout.",
      state: "active",
      created_by: uuidToId(owner.userId, "usr"),
      archived_at: null,
    })
    const detail = await read(`/projects/${project.id}`, owner.cookie).expect(
      200
    )
    expect(detail.body.data).toEqual(project)
  })

  it("derives a slug of its own for a name another Project took, and keeps one it was given", async () => {
    const owner = await signUp()
    await create(owner, "Checkout").expect(201)

    const second = await create(owner, "Checkout").expect(201)
    expect(second.body.data.slug).toBe("checkout-2")
    const chosen = await create(owner, "Payments", {
      slug: "billing",
    }).expect(201)
    expect(chosen.body.data.slug).toBe("billing")
  })

  it("refuses a reserved slug, and a name that leaves no slug at all", async () => {
    const owner = await signUp()

    // `settings` and `new` are the web's words for a Project's pages.
    const typed = await create(owner, "Anything", { slug: "settings" }).expect(
      422
    )
    expect(typed.body.errors[0]).toMatchObject({ path: "slug" })
    const unusable = await create(owner, "!!!").expect(422)
    expect(unusable.body.code).toBe("validation_failed")
    expect(
      await db
        .select()
        .from(projects)
        .where(eq(projects.workspaceId, owner.workspaceId))
    ).toHaveLength(0)
  })

  it("derives a suffixed slug for a name whose own slug is reserved", async () => {
    const owner = await signUp()

    // The caller chose a name, not a slug, so a reserved word moves on to
    // its first free suffix rather than refusing the Project.
    const settings = await create(owner, "Settings").expect(201)
    expect(settings.body.data).toMatchObject({
      name: "Settings",
      slug: "settings-2",
    })
    const fresh = await create(owner, "New").expect(201)
    expect(fresh.body.data.slug).toBe("new-2")
  })
})

describe("the Project limit (active Projects, scope 06)", () => {
  it("refuses a fourth active Project on Free as 403 plan_limit_reached, naming the limit and the upgrade path", async () => {
    const owner = await signUp()
    for (const name of ["First", "Second", "Third"]) {
      await aProject(owner, name)
    }

    const refused = await create(owner, "Fourth").expect(403)
    expectProjectsFull(refused)
    expect(refused.body.detail).toBe(
      "The Free plan includes 3 active projects, and this workspace has 3. Upgrade to Pro for more."
    )
    const named = await db
      .select()
      .from(projects)
      .where(
        and(
          eq(projects.workspaceId, owner.workspaceId),
          eq(projects.name, "Fourth")
        )
      )
    expect(named).toHaveLength(0)
    expect(await entries(owner.workspaceId, "project.created")).toHaveLength(3)
  })

  it("counts only active Projects: archiving frees a slot, and restoring past the limit is refused the same way", async () => {
    const owner = await signUp()
    await aProject(owner, "First")
    const second = await aProject(owner, "Second")
    await aProject(owner, "Third")
    await patch(owner, second, { archived: true }).expect(200)
    await aProject(owner, "Fourth")

    const refused = await patch(owner, second, { archived: false }).expect(403)
    expectProjectsFull(refused)
    expect((await projectRow(second))!.archivedAt).not.toBeNull()
    expect(await entries(owner.workspaceId, "project.restored")).toHaveLength(0)
  })

  it("takes no slot to 'restore' a Project that is already active", async () => {
    const owner = await signUp()
    const first = await aProject(owner, "First")
    await aProject(owner, "Second")
    const third = await aProject(owner, "Third")

    await patch(owner, third, { archived: false }).expect(200)
    await patch(owner, first, { name: "Renamed", archived: false }).expect(200)
    expect((await projectRow(first))!.name).toBe("Renamed")
    expect(await entries(owner.workspaceId, "project.restored")).toHaveLength(0)
  })

  it("gives the last slot to one of two creates racing for it", async () => {
    const owner = await signUp()
    await aProject(owner, "First")
    await aProject(owner, "Second")

    const raced = await Promise.all([
      create(owner, "Left"),
      create(owner, "Right"),
    ])
    expect(raced.map((response) => response.status).sort()).toEqual([201, 403])
    expectProjectsFull(raced.find((response) => response.status === 403)!)
  })

  it("counts nothing on Pro, whose projects are unlimited", async () => {
    const owner = await signUp()
    await onPlan(db, owner.workspaceId, "pro")
    for (const name of ["First", "Second", "Third", "Fourth", "Fifth"]) {
      await aProject(owner, name)
    }
  })
})

describe("who may do what to a Project (architecture 02)", () => {
  it("answers a member's archived: true with 403, and changes nothing", async () => {
    const owner = await signUp()
    const member = await aMemberOf(owner, "member")
    const projectId = await aProject(owner, "Checkout")

    const refused = await patch(member, projectId, {
      archived: true,
    }).expect(403)
    expect(refused.body).toMatchObject({
      code: "forbidden",
      detail:
        "Only an admin or the owner can archive a project; your role is member.",
    })
    // The whole patch is refused, the fields beside `archived` too.
    await patch(member, projectId, {
      name: "Renamed",
      archived: true,
    }).expect(403)

    const row = (await projectRow(projectId))!
    expect(row.archivedAt).toBeNull()
    expect(row.name).toBe("Checkout")
    expect(await entries(owner.workspaceId, "project.archived")).toHaveLength(0)
  })

  it("answers a member's restore and delete with 403 too", async () => {
    const owner = await signUp()
    const member = await aMemberOf(owner, "member")
    const projectId = await aProject(owner, "Archived")
    await patch(owner, projectId, { archived: true }).expect(200)

    await patch(member, projectId, { archived: false }).expect(403)
    await remove(member, projectId).expect(403)
    expect((await projectRow(projectId))!.archivedAt).not.toBeNull()
  })

  it("lets a member create a Project and edit its other fields", async () => {
    const owner = await signUp()
    const member = await aMemberOf(owner, "member")

    const projectId = await aProject(member, "Checkout")
    const renamed = await patch(member, projectId, {
      name: "Guest checkout",
      description: "Pay without an account.",
    }).expect(200)
    expect(renamed.body.data).toMatchObject({
      name: "Guest checkout",
      description: "Pay without an account.",
      state: "active",
      created_by: uuidToId(member.userId, "usr"),
    })
  })

  it("lets a viewer read Projects and refuses them every write", async () => {
    const owner = await signUp()
    const viewer = await aMemberOf(owner, "viewer")
    const projectId = await aProject(owner, "Read only")
    const project = uuidToId(projectId, "proj")

    await read(`/workspaces/${owner.ws}/projects`, viewer.cookie).expect(200)
    await read(`/projects/${project}`, viewer.cookie).expect(200)
    for (const refused of [
      () => create(viewer, "Not mine"),
      () => patch(viewer, projectId, { name: "Not mine" }),
      () => remove(viewer, projectId),
    ]) {
      const response = await refused().expect(403)
      expect(response.body.code).toBe("forbidden")
    }
    expect((await projectRow(projectId))!.name).toBe("Read only")
  })

  it("lets an admin archive, restore and delete", async () => {
    const owner = await signUp()
    const admin = await aMemberOf(owner, "admin")
    const projectId = await aProject(owner, "Short-lived")

    const archived = await patch(admin, projectId, { archived: true }).expect(
      200
    )
    expect(archived.body.data.state).toBe("archived")
    const restored = await patch(admin, projectId, { archived: false }).expect(
      200
    )
    expect(restored.body.data.state).toBe("active")
    await remove(admin, projectId).expect(204)
    expect(await projectRow(projectId)).toBeNull()
  })
})

describe("deleting a Project", () => {
  it("deletes it whole, and its audit events stay behind it", async () => {
    const owner = await signUp()
    const projectId = await aProject(owner, "Never needed")

    await remove(owner, projectId).expect(204)

    expect(await projectRow(projectId)).toBeNull()
    for (const event of ["project.created", "project.deleted"] as const) {
      expect(await entries(owner.workspaceId, event), event).toEqual([
        expect.objectContaining({
          payload: { project_id: projectId, name: "Never needed" },
        }),
      ])
    }
  })

  it("answers 404 to its id from then on, a second delete included", async () => {
    const owner = await signUp()
    const projectId = await aProject(owner, "Gone")
    await remove(owner, projectId).expect(204)

    await read(`/projects/${uuidToId(projectId, "proj")}`, owner.cookie).expect(
      404
    )
    await patch(owner, projectId, { name: "Back" }).expect(404)
    await remove(owner, projectId).expect(404)
    expect(await entries(owner.workspaceId, "project.deleted")).toHaveLength(1)
  })

  it("deletes an archived Project too, freeing nothing it did not hold", async () => {
    const owner = await signUp()
    const projectId = await aProject(owner, "Archived first")
    await patch(owner, projectId, { archived: true }).expect(200)

    await remove(owner, projectId).expect(204)

    expect(await projectRow(projectId)).toBeNull()
  })
})

describe("an archived Project (scope 03: out of the default list, read-only)", () => {
  /** The `proj_` ids a list read returns. */
  async function listed(owner: Account, query = ""): Promise<string[]> {
    const page = await read(
      `/workspaces/${owner.ws}/projects${query}`,
      owner.cookie
    ).expect(200)
    return (page.body.data as { id: string }[]).map((project) => project.id)
  }

  it("leaves the default list, and comes back with include_archived", async () => {
    const owner = await signUp()
    const projectId = await aProject(owner, "Old checkout")
    const wireId = uuidToId(projectId, "proj")
    expect(await listed(owner)).toContain(wireId)

    await patch(owner, projectId, { archived: true }).expect(200)

    expect(await listed(owner)).not.toContain(wireId)
    const all = await read(
      `/workspaces/${owner.ws}/projects?include_archived=true`,
      owner.cookie
    ).expect(200)
    expect(all.body.data).toContainEqual(
      expect.objectContaining({ id: wireId, state: "archived" })
    )
    // Still readable by its id.
    await read(`/projects/${wireId}`, owner.cookie).expect(200)
  })

  it("refuses a change to its fields with 409 until the same patch restores it", async () => {
    const owner = await signUp()
    const projectId = await aProject(owner, "Old checkout")
    await patch(owner, projectId, { archived: true }).expect(200)

    const refused = await patch(owner, projectId, { name: "Renamed" }).expect(
      409
    )
    expect(refused.body).toMatchObject({
      code: "conflict",
      detail: ARCHIVED_READ_ONLY,
    })
    // Archiving it again changes no field, so it is not refused.
    await patch(owner, projectId, { archived: true }).expect(200)
    await patch(owner, projectId, {
      archived: true,
      description: "Still archived.",
    }).expect(409)
    const kept = (await projectRow(projectId))!
    expect(kept.name).toBe("Old checkout")
    expect(kept.description).toBeNull()
    expect(kept.archivedAt).not.toBeNull()

    const restored = await patch(owner, projectId, {
      archived: false,
      name: "Renamed",
    }).expect(200)
    expect(restored.body.data).toMatchObject({
      name: "Renamed",
      state: "active",
    })
  })

  it("refuses an edit that waited on an archive landing first", async () => {
    const owner = await signUp()
    const projectId = await aProject(owner, "Old checkout")

    // This test archives the Project and holds the commit until the edit
    // waits on the row, as an archive a moment ahead of it would.
    let sent: Promise<request.Response> | undefined
    await db.transaction(async (tx) => {
      await tx
        .update(projects)
        .set({ archivedAt: new Date() })
        .where(eq(projects.id, projectId))
      const { rows } = await tx.execute<{ pid: number }>(
        sql`select pg_backend_pid() as pid`
      )
      sent = patch(owner, projectId, {
        name: "Written as it was archived",
      }).then((response) => response)
      await waitingBehind(db, rows[0]!.pid, 1)
    })

    const refused = await sent!
    expect(refused.status).toBe(409)
    expect(refused.body).toMatchObject({
      code: "conflict",
      detail: ARCHIVED_READ_ONLY,
    })
    expect((await projectRow(projectId))!.name).toBe("Old checkout")
  })
})

/**
 * Each table's rows carrying `workspace_id`. The tables are read from the
 * catalogue, so one added later is counted without this test changing.
 */
async function rowsCarrying(
  workspaceId: string
): Promise<Record<string, number>> {
  const { rows: tables } = await db.execute<{ table_name: string }>(sql`
    select table_name from information_schema.columns
    where table_schema = 'public' and column_name = 'workspace_id'
    order by table_name`)
  const counts: Record<string, number> = {}
  for (const { table_name: table } of tables) {
    const { rows } = await db.execute<{ count: number }>(
      sql`select count(*)::int as count from ${sql.identifier(table)} where workspace_id = ${workspaceId}`
    )
    counts[table] = rows[0]!.count
  }
  return counts
}

describe("deleting a Workspace (scope 02, Delete rules)", () => {
  it("is the owner's alone, and leaves zero rows carrying its workspace_id, the audit log's included", async () => {
    const owner = await signUp()
    await onPlan(db, owner.workspaceId, "pro")
    const admin = await aMemberOf(owner, "admin")
    await aProject(owner, "Checkout")
    await create(owner, "Keyed")
      .set(IDEMPOTENCY_KEY_HEADER, randomUUID())
      .expect(201)
    await write("post", `/workspaces/${owner.ws}/members`, owner.cookie)
      .send({ email: `e2e-${randomUUID()}@example.com`, role: "viewer" })
      .expect(201)
    await aServiceTokenIn(db, {
      workspaceId: owner.workspaceId,
      createdBy: owner.userId,
      scopes: ["projects:read"],
    })
    const before = await rowsCarrying(owner.workspaceId)
    expect(before).toMatchObject({
      members: 2,
      projects: 2,
      invitations: 1,
      service_tokens: 1,
      idempotency_keys: 1,
    })
    expect(before["audit_events"]).toBeGreaterThan(0)

    await write("delete", `/workspaces/${owner.ws}`, admin.cookie).expect(403)
    await write("delete", `/workspaces/${owner.ws}`, owner.cookie).expect(204)

    const after = await rowsCarrying(owner.workspaceId)
    expect(after).toEqual(
      Object.fromEntries(Object.keys(before).map((table) => [table, 0]))
    )
    await read(`/workspaces/${owner.ws}`, owner.cookie).expect(404)
  })
})
