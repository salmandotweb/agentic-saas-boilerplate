import { randomUUID } from "node:crypto"

import type { INestApplication } from "@nestjs/common"
import { INTERCEPTORS_METADATA, PATH_METADATA } from "@nestjs/common/constants"
import { ConfigService } from "@nestjs/config"
import { DiscoveryService, Reflector } from "@nestjs/core"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
  IDEMPOTENCY_KEY_HEADER,
} from "@acme/shared/constants/app"
import { sessionEnvelopeSchema } from "@acme/shared/schemas"
import { and, eq, sql } from "drizzle-orm"
import type { Pool } from "pg"
import request from "supertest"
import type { MockInstance } from "vitest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { apiConfig } from "../src/common/api.config.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { IdempotencyRepository } from "../src/common/idempotency/idempotency.repository.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import { ROUTE_CLASS_KEY } from "../src/common/route-class.decorator.js"
import { TenantTransactionInterceptor } from "../src/common/tenant/tenant-transaction.interceptor.js"
import { TenantStorage, tenantDb } from "../src/common/tenant/tenant.storage.js"
import type { Env } from "../src/config/env.js"
import type { Database } from "../src/database/database.types.js"
import { PG_POOL } from "../src/database/inject-database.decorator.js"
import type { MemberRole } from "../src/database/schema/enums.js"
import {
  auditEvents,
  invitations,
  members,
  projects,
} from "../src/database/schema/index.js"
import type { MailQueue } from "../src/modules/mail/mail.service.js"
import { ProjectsRepository } from "../src/modules/projects/projects.repository.js"
import { WorkspacesService } from "../src/modules/workspaces/workspaces.service.js"
import {
  mailQueuedTo,
  onPlan,
  spyOnMailQueue,
  uuidOf,
  verifyEmail,
  waitingBehind,
} from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"
import { listening } from "./setup/listening.js"

/**
 * Tenant transactions (scope 10, "Tenant transactions and enqueue after
 * commit"; architecture 02 § Reaching the database), over HTTP against the
 * real PostgreSQL: a scoped request runs in one transaction for its
 * Workspace, at its `@RouteClass()`'s statement timeout, on one pooled
 * connection from its first read to its commit; a throw anywhere in it
 * undoes every write it made, with the mail it had asked for; and two
 * requests writing one row take turns on it, the second reading what the
 * first committed.
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`
 * (its global setup migrates a database per worker).
 */

const PASSWORD = "correct horse battery staple"

let app: INestApplication
let db: Database
let pool: Pool
let origin: string
let workspaces: WorkspacesService
let mailJobs: MockInstance<MailQueue["add"]>

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await listening(app)

  db = fixtureDatabase()
  pool = app.get<Pool>(PG_POOL)
  workspaces = app.get(WorkspacesService)
  mailJobs = spyOnMailQueue(app)
  const config = app.get<ConfigService<Env, true>>(ConfigService)
  origin = config.get("CORS_ORIGIN", { infer: true }).split(",")[0]!.trim()
})

afterAll(async () => {
  await app?.close()
})

afterEach(() => {
  vi.restoreAllMocks()
  mailJobs = spyOnMailQueue(app)
})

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

interface Home {
  cookie: string
  email: string
  user: string
  ws: string
  /** A Project the owner made in it. */
  project: string
}

/** A signed-up account, its address confirmed so it may invite, and a Project. */
async function aHome(): Promise<Home> {
  const email = `e2e-${randomUUID()}@example.com`
  const response = await request(app.getHttpServer())
    .post(`${API_BASE_PATH}/auth/register`)
    .set("Origin", origin)
    .set(BROWSER_MARKER_HEADER, BROWSER_MARKER_VALUE)
    .send({ email, password: PASSWORD, name: "Ada Lovelace" })
    .expect(201)
  await verifyEmail(db, uuidOf(response.body.data.user.id as string))
  const cookie = (response.headers["set-cookie"] as unknown as string[])
    .find((line) => line.startsWith("acme_session="))!
    .split(";")[0]!
  const session = sessionEnvelopeSchema.parse(
    (await read("/auth/me", cookie).expect(200)).body.data
  )
  const ws = session.workspaces[0]!.id
  const project = (
    await write("post", `/workspaces/${ws}/projects`, cookie)
      .send({ name: "Checkout" })
      .expect(201)
  ).body.data.id as string
  return { cookie, email, user: session.user.id, ws, project }
}

/** Another account, a Member of `home`'s Workspace at `role`. */
async function aMemberOf(home: Home, role: MemberRole): Promise<Home> {
  const member = await aHome()
  await db.insert(members).values({
    workspaceId: uuidOf(home.ws),
    userId: uuidOf(member.user),
    role,
  })
  return { ...member, ws: home.ws }
}

/** What the request's own transaction says about itself, from inside it. */
interface Seen {
  scoped: boolean
  workspaceId: string
  projectId: string
  timeoutMs: number
}

/**
 * Records, at each permission check a handler makes, the scope it runs in,
 * read from its own transaction: the check is the first thing nearly every
 * scoped handler does.
 */
function watchScopes(): Seen[] {
  const seen: Seen[] = []
  const check = workspaces.requirePermission.bind(workspaces)
  vi.spyOn(workspaces, "requirePermission").mockImplementation(
    async (...args) => {
      const { rows } = await tenantDb().execute<{
        workspace_id: string
        project_id: string
        timeout_ms: number
      }>(sql`
        select current_setting('app.workspace_id') as workspace_id,
               current_setting('app.project_id') as project_id,
               (extract(epoch from current_setting('statement_timeout')::interval) * 1000)::int as timeout_ms`)
      seen.push({
        scoped: TenantStorage.current()?.context !== undefined,
        workspaceId: rows[0]!.workspace_id,
        projectId: rows[0]!.project_id,
        timeoutMs: rows[0]!.timeout_ms,
      })
      return check(...args)
    }
  )
  return seen
}

/** The most pooled connections checked out at once while `fn` runs. */
async function peakConnections(fn: () => Promise<unknown>): Promise<number> {
  let out = 0
  let peak = 0
  const acquire = () => {
    out += 1
    peak = Math.max(peak, out)
  }
  const release = () => {
    out -= 1
  }
  pool.on("acquire", acquire)
  pool.on("release", release)
  try {
    await fn()
  } finally {
    pool.off("acquire", acquire)
    pool.off("release", release)
  }
  return peak
}

describe("the route table", () => {
  it("runs every route under TenantTransactionInterceptor, each with its @RouteClass()", () => {
    const discovery = app.get(DiscoveryService, { strict: false })
    const reflector = app.get(Reflector, { strict: false })
    const outside: string[] = []
    const classless: string[] = []
    let routes = 0
    for (const { metatype, instance } of discovery.getControllers()) {
      if (!metatype || !instance) continue
      const prototype = Object.getPrototypeOf(instance) as Record<
        string,
        unknown
      >
      const onClass = (
        (reflector.get(INTERCEPTORS_METADATA, metatype) as unknown[]) ?? []
      ).includes(TenantTransactionInterceptor)
      for (const method of Object.getOwnPropertyNames(prototype)) {
        const handler = prototype[method]
        if (typeof handler !== "function" || method === "constructor") continue
        if (reflector.get(PATH_METADATA, handler) === undefined) continue
        routes += 1
        const name = `${metatype.name}.${method}`
        const onMethod = (
          (reflector.get(INTERCEPTORS_METADATA, handler) as unknown[]) ?? []
        ).includes(TenantTransactionInterceptor)
        if (!onClass && !onMethod) outside.push(name)
        if (reflector.get(ROUTE_CLASS_KEY, handler) === undefined) {
          classless.push(name)
        }
      }
    }
    expect(routes).toBeGreaterThanOrEqual(40)
    expect(outside).toEqual([])
    expect(classless).toEqual([])
  })
})

describe("a scoped request", () => {
  it("runs in one tenant scope for its Workspace, at its route class's statement timeout", async () => {
    const home = await aHome()
    const seen = watchScopes()

    await read(`/workspaces/${home.ws}/members`, home.cookie).expect(200)
    await read(`/projects/${home.project}`, home.cookie).expect(200)
    await write("post", `/workspaces/${home.ws}/projects`, home.cookie)
      .send({ name: "Second" })
      .expect(201)
    const other = await write("post", "/workspaces", home.cookie)
      .send({ name: "Short lived" })
      .expect(201)
    await write(
      "delete",
      `/workspaces/${other.body.data.id}`,
      home.cookie
    ).expect(204)

    const { statementTimeouts } = apiConfig
    expect(seen).toEqual([
      {
        scoped: true,
        workspaceId: uuidOf(home.ws),
        projectId: "",
        timeoutMs: statementTimeouts.list,
      },
      // A route addressed by a Project's id is scoped to its Project too.
      {
        scoped: true,
        workspaceId: uuidOf(home.ws),
        projectId: uuidOf(home.project),
        timeoutMs: statementTimeouts.detail,
      },
      {
        scoped: true,
        workspaceId: uuidOf(home.ws),
        projectId: "",
        timeoutMs: statementTimeouts.mutation,
      },
      // The Workspace deletion's cascade reaches every tenant table.
      {
        scoped: true,
        workspaceId: uuidOf(other.body.data.id as string),
        projectId: "",
        timeoutMs: statementTimeouts.admin,
      },
    ])
  })

  it.each([
    ["the Projects, a keyset page", "projects"],
    ["the Members, read with their accounts", "members"],
    ["the audit log, which names each actor", "audit-events"],
  ])("holds one pooled connection at a time: %s", async (_, list) => {
    const home = await aHome()
    await onPlan(db, uuidOf(home.ws), "pro")
    const peak = await peakConnections(() =>
      read(`/workspaces/${home.ws}/${list}`, home.cookie).expect(200)
    )
    expect(peak).toBe(1)
  })

  it("holds one pooled connection at a time through an invite and its mail", async () => {
    const home = await aHome()
    const peak = await peakConnections(() =>
      write("post", `/workspaces/${home.ws}/members`, home.cookie)
        .send({ email: `e2e-${randomUUID()}@example.com`, role: "viewer" })
        .expect(201)
    )
    expect(peak).toBe(1)
  })

  it("writes a patch's fields and its archive together or not at all", async () => {
    const home = await aHome()
    vi.spyOn(ProjectsRepository.prototype, "setArchived").mockRejectedValueOnce(
      new Error("the archive write fails")
    )

    await write("patch", `/projects/${home.project}`, home.cookie)
      .send({ name: "After", archived: true })
      .expect(500)

    const [row] = await db
      .select({ name: projects.name, archivedAt: projects.archivedAt })
      .from(projects)
      .where(eq(projects.id, uuidOf(home.project)))
    expect(row).toEqual({ name: "Checkout", archivedAt: null })
  })
})

describe("a request that fails after asking for its mail", () => {
  it("queues none, and leaves no invitation and no audit event", async () => {
    const home = await aHome()
    const email = `e2e-${randomUUID()}@example.com`
    // The last write of a keyed invite is its stored answer, after the
    // invitation, its `member.invited` and the mail's request.
    vi.spyOn(IdempotencyRepository.prototype, "store").mockRejectedValueOnce(
      new Error("the stored answer fails")
    )

    await write("post", `/workspaces/${home.ws}/members`, home.cookie)
      .set(IDEMPOTENCY_KEY_HEADER, randomUUID())
      .send({ email, role: "viewer" })
      .expect(500)

    expect(mailQueuedTo(mailJobs, email)).toHaveLength(0)
    expect(
      await db.select().from(invitations).where(eq(invitations.email, email))
    ).toEqual([])
    expect(
      await db
        .select()
        .from(auditEvents)
        .where(
          and(
            eq(auditEvents.workspaceId, uuidOf(home.ws)),
            eq(auditEvents.event, "member.invited")
          )
        )
    ).toEqual([])
  })

  it("keeps the committed answer when only the mail fails to queue", async () => {
    const home = await aHome()
    const email = `e2e-${randomUUID()}@example.com`
    mailJobs.mockRejectedValueOnce(new Error("the queue is down"))

    await write("post", `/workspaces/${home.ws}/members`, home.cookie)
      .send({ email, role: "viewer" })
      .expect(201)

    // The invitation stands; the admin resends once the queue is back.
    expect(
      await db.select().from(invitations).where(eq(invitations.email, email))
    ).toHaveLength(1)
  })
})

// A removal and a role change of one Member both lock its row first, so the
// one behind waits for the other rather than both reading the role it
// replaces, and then reads what the other committed.
describe("two writes to one Member", () => {
  it("take turns on the row: a role change behind a removal finds nobody to change", async () => {
    const home = await aHome()
    const target = await aMemberOf(home, "member")
    const path = `/workspaces/${home.ws}/members/${target.user}`

    let ended: Promise<request.Response[]> = Promise.resolve([])
    await db.transaction(async (tx) => {
      await tx
        .select({ userId: members.userId })
        .from(members)
        .where(
          and(
            eq(members.workspaceId, uuidOf(home.ws)),
            eq(members.userId, uuidOf(target.user))
          )
        )
        .for("update")
      const { rows } = await tx.execute<{ pid: number }>(
        sql`select pg_backend_pid() as pid`
      )
      const removed = write("delete", path, home.cookie).then(
        (response) => response
      )
      await waitingBehind(db, rows[0]!.pid, 1)
      const promoted = write("patch", path, home.cookie)
        .send({ role: "admin" })
        .then((response) => response)
      await waitingBehind(db, rows[0]!.pid, 2)
      ended = Promise.all([removed, promoted])
    })
    const [removal, change] = await ended

    expect(removal?.status).toBe(204)
    expect(change?.status).toBe(404)
    const events = await db
      .select({ event: auditEvents.event })
      .from(auditEvents)
      .where(
        and(
          eq(auditEvents.workspaceId, uuidOf(home.ws)),
          eq(auditEvents.actorId, uuidOf(home.user))
        )
      )
    expect(events.map((row) => row.event)).not.toContain("member.role_changed")
    expect(events.map((row) => row.event)).toContain("member.removed")
    await read(`/workspaces/${home.ws}`, target.cookie).expect(404)
  })
})
