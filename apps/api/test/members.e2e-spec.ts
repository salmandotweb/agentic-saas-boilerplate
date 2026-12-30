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
import { sessionEnvelopeSchema } from "@acme/shared/schemas"
import { uuidToId } from "@acme/shared/types/ids"
import { and, eq, sql } from "drizzle-orm"
import request from "supertest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { Env } from "../src/config/env.js"
import type { Database } from "../src/database/database.types.js"
import type { MemberRole } from "../src/database/schema/enums.js"
import {
  invitations,
  members,
  workspaces,
} from "../src/database/schema/index.js"
import { AuditService } from "../src/modules/audit/audit.service.js"
import { uuidOf, waitingBehind } from "./builders.js"

/**
 * The routes behind `/settings` and `/settings/members`: scope 02's
 * "Members, the four roles, role floors", "Workspace switcher and
 * multi-workspace membership" and, of "Workspace at sign-up, slug, settings,
 * danger zone", the reserved slug and the transfer — over HTTP against the
 * real PostgreSQL from `DATABASE_URL`. A `viewer` is refused each write the
 * settings pages offer, one case each; removing another Member asks
 * `member:remove` past the route's `viewer` floor, one case per role; the
 * `owner`'s role changes only by a transfer (`409`), which only the owner may
 * make and only to a Member; a removed Member, or one who left, is at once a
 * stranger to the Workspace (`404`); and the Workspace chosen last is the one
 * the next sign-in returns to.
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`
 * (its global setup migrates a database per worker).
 */

const PASSWORD = "correct horse battery staple"

let app: INestApplication
let db: Database
let audit: AuditService
let origin: string

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await listening(app)

  db = fixtureDatabase()
  audit = app.get(AuditService)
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
  /** The User's `usr_` id, which a Member path carries. */
  user: string
  /** The Workspace this account is in: its `ws_` id. */
  ws: string
}

/** The `acme_session` pair a response set, as a `Cookie` header. */
function sessionCookieOf(response: request.Response): string {
  return (response.headers["set-cookie"] as unknown as string[])
    .find((line) => line.startsWith("acme_session="))!
    .split(";")[0]!
}

async function envelopeOf(cookie: string) {
  return sessionEnvelopeSchema.parse(
    (await read("/auth/me", cookie).expect(200)).body.data
  )
}

async function signUp(name = "Ada Lovelace"): Promise<Account> {
  const email = `e2e-${randomUUID()}@example.com`
  const response = await write("post", "/auth/register")
    .send({ email, password: PASSWORD, name })
    .expect(201)
  const cookie = sessionCookieOf(response)
  return {
    email,
    cookie,
    user: response.body.data.user.id as string,
    ws: (await envelopeOf(cookie)).workspaces[0]!.id,
  }
}

/** `account` joins `owner`'s Workspace at `role`, without an invitation. */
async function join(
  account: Account,
  owner: Account,
  role: MemberRole
): Promise<void> {
  await db.insert(members).values({
    workspaceId: uuidOf(owner.ws),
    userId: uuidOf(account.user),
    role,
  })
}

/** Another account, a Member of `owner`'s Workspace at `role`. */
async function aMemberOf(owner: Account, role: MemberRole): Promise<Account> {
  const member = await signUp("Sam Okoro")
  await join(member, owner, role)
  return { ...member, ws: owner.ws }
}

async function roleOf(account: Account): Promise<MemberRole | null> {
  const [row] = await db
    .select({ role: members.role })
    .from(members)
    .where(
      and(
        eq(members.workspaceId, uuidOf(account.ws)),
        eq(members.userId, uuidOf(account.user))
      )
    )
  return row?.role ?? null
}

async function workspaceRow(ws: string) {
  const [row] = await db
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, uuidOf(ws)))
  return row ?? null
}

describe("a viewer is refused each write the settings pages offer", () => {
  let owner: Account
  let viewer: Account
  let member: Account

  beforeAll(async () => {
    owner = await signUp()
    viewer = await aMemberOf(owner, "viewer")
    member = await aMemberOf(owner, "member")
  })

  it("an invitation: 403, and none is written", async () => {
    await write("post", `/workspaces/${owner.ws}/members`, viewer.cookie)
      .send({ email: `e2e-${randomUUID()}@example.com`, role: "viewer" })
      .expect(403)

    const rows = await db
      .select()
      .from(invitations)
      .where(eq(invitations.workspaceId, uuidOf(owner.ws)))
    expect(rows).toHaveLength(0)
  })

  it("a role change: 403, and the role stands", async () => {
    await write(
      "patch",
      `/workspaces/${owner.ws}/members/${member.user}`,
      viewer.cookie
    )
      .send({ role: "viewer" })
      .expect(403)

    expect(await roleOf(member)).toBe("member")
  })

  it("removing another Member: 403, and they stay", async () => {
    await write(
      "delete",
      `/workspaces/${owner.ws}/members/${member.user}`,
      viewer.cookie
    ).expect(403)

    expect(await roleOf(member)).toBe("member")
  })

  it("a rename: 403, and the name stands", async () => {
    const before = await workspaceRow(owner.ws)

    await write("patch", `/workspaces/${owner.ws}`, viewer.cookie)
      .send({ name: "Renamed by a viewer" })
      .expect(403)

    expect((await workspaceRow(owner.ws))?.name).toBe(before?.name)
  })

  it("deleting the Workspace: 403, and it stays", async () => {
    await write("delete", `/workspaces/${owner.ws}`, viewer.cookie).expect(403)

    expect(await workspaceRow(owner.ws)).not.toBeNull()
  })

  it("still reads the Members list, but not the invitations", async () => {
    const listed = await read(
      `/workspaces/${owner.ws}/members`,
      viewer.cookie
    ).expect(200)
    expect(
      (listed.body.data as { user_id: string }[]).map((m) => m.user_id)
    ).toEqual(expect.arrayContaining([owner.user, viewer.user]))

    await read(`/workspaces/${owner.ws}/invitations`, viewer.cookie).expect(403)
  })
})

describe("the owner's role changes only by a transfer", () => {
  it("demoting the owner is 409, from an admin or the owner, and changes nothing", async () => {
    const owner = await signUp()
    const admin = await aMemberOf(owner, "admin")

    for (const actor of [admin, owner]) {
      const refused = await write(
        "patch",
        `/workspaces/${owner.ws}/members/${owner.user}`,
        actor.cookie
      )
        .send({ role: "admin" })
        .expect(409)
      expect(refused.body.code).toBe("conflict")
    }
    expect(await roleOf(owner)).toBe("owner")
  })

  it("removing the owner is 409, and they stay", async () => {
    const owner = await signUp()
    const admin = await aMemberOf(owner, "admin")

    const refused = await write(
      "delete",
      `/workspaces/${owner.ws}/members/${owner.user}`,
      admin.cookie
    ).expect(409)

    expect(refused.body.code).toBe("conflict")
    expect(await roleOf(owner)).toBe("owner")
  })
})

describe("removing another Member asks member:remove, admin and above (architecture 02)", () => {
  // The route's floor is `viewer`, because leaving is removing yourself; the
  // service asks `member:remove` of anyone removing someone else, past the
  // floor `role-floors.e2e-spec.ts` walks. The target is the lowest role, so
  // only the permission refuses, never the rule against a higher role.
  it.each(["viewer", "member"] as const)(
    "is 403 from a %s, and the Member stays",
    async (role) => {
      const owner = await signUp()
      const caller = await aMemberOf(owner, role)
      const target = await aMemberOf(owner, "viewer")

      const refused = await write(
        "delete",
        `/workspaces/${owner.ws}/members/${target.user}`,
        caller.cookie
      ).expect(403)

      expect(refused.body).toMatchObject({
        code: "forbidden",
        detail: `Your role (${role}) cannot member remove.`,
      })
      expect(await roleOf(target)).toBe("viewer")
    }
  )

  // The target is the highest role either may remove: another admin.
  it.each(["admin", "owner"] as const)(
    "is 204 from an %s, and the Member is gone",
    async (role) => {
      const owner = await signUp()
      const caller = role === "owner" ? owner : await aMemberOf(owner, role)
      const target = await aMemberOf(owner, "admin")

      await write(
        "delete",
        `/workspaces/${owner.ws}/members/${target.user}`,
        caller.cookie
      ).expect(204)

      expect(await roleOf(target)).toBeNull()
      await read(`/workspaces/${owner.ws}`, target.cookie).expect(404)
    }
  )
})

describe("removing a Member", () => {
  it("ends their access at once: their next request to the Workspace is 404", async () => {
    const owner = await signUp()
    const member = await aMemberOf(owner, "member")
    await read(`/workspaces/${owner.ws}`, member.cookie).expect(200)

    await write(
      "delete",
      `/workspaces/${owner.ws}/members/${member.user}`,
      owner.cookie
    ).expect(204)

    await read(`/workspaces/${owner.ws}`, member.cookie).expect(404)
    await read(`/workspaces/${owner.ws}/members`, member.cookie).expect(404)
    expect(await roleOf(member)).toBeNull()
  })
})

describe("renaming and re-slugging the Workspace", () => {
  it("refuses a reserved slug with 409 and keeps the one it had", async () => {
    const owner = await signUp()
    const before = await workspaceRow(owner.ws)

    const refused = await write(
      "patch",
      `/workspaces/${owner.ws}`,
      owner.cookie
    )
      .send({ slug: "settings" })
      .expect(409)

    expect(refused.body.code).toBe("conflict")
    expect((await workspaceRow(owner.ws))?.slug).toBe(before?.slug)
  })

  it("answers every word of the one reserved list with the same 409", async () => {
    // One list answers them all (`RESERVED_SLUGS`): `dashboard` and `docs`
    // come from the web's route table and the marketing routes it walks,
    // `pricing` from the marketing pages, `terms` and `privacy` from the
    // legal pages beside them, and `api` from the web host's rewrite to this
    // API.
    const owner = await signUp()
    const before = await workspaceRow(owner.ws)

    for (const slug of [
      "pricing",
      "dashboard",
      "docs",
      "terms",
      "privacy",
      "api",
    ]) {
      const refused = await write(
        "patch",
        `/workspaces/${owner.ws}`,
        owner.cookie
      )
        .send({ slug })
        .expect(409)
      expect(refused.body.code, slug).toBe("conflict")
      expect(refused.body.detail, slug).toBe(`"${slug}" is reserved.`)
    }
    const created = await write("post", "/workspaces", owner.cookie)
      .send({ name: "Pricing", slug: "pricing" })
      .expect(409)
    expect(created.body.code).toBe("conflict")
    expect((await workspaceRow(owner.ws))?.slug).toBe(before?.slug)
  })

  it("moves a slug derived from a name off a reserved word rather than refusing it", async () => {
    const owner = await signUp()

    const created = await write("post", "/workspaces", owner.cookie)
      .send({ name: "Dashboard" })
      .expect(201)

    expect(created.body.data.name).toBe("Dashboard")
    // `dashboard-2`, or past the numbers another case left, a random tail.
    expect(created.body.data.slug).toMatch(/^dashboard-[0-9a-f]+$/)
    await write(
      "delete",
      `/workspaces/${created.body.data.id}`,
      owner.cookie
    ).expect(204)
  })

  it("lets an admin rename it, with only the fields sent changing", async () => {
    const owner = await signUp()
    const admin = await aMemberOf(owner, "admin")
    const before = await workspaceRow(owner.ws)

    const renamed = await write(
      "patch",
      `/workspaces/${owner.ws}`,
      admin.cookie
    )
      .send({ name: "Northwind" })
      .expect(200)

    expect(renamed.body.data).toMatchObject({
      id: owner.ws,
      name: "Northwind",
      slug: before?.slug,
    })
    expect(uuidToId(before!.id, "ws")).toBe(owner.ws)
  })
})

async function ownersOf(ws: string) {
  return db
    .select({ userId: members.userId })
    .from(members)
    .where(and(eq(members.workspaceId, uuidOf(ws)), eq(members.role, "owner")))
}

describe("transferring ownership", () => {
  function transfer(owner: Account, to: string, cookie = owner.cookie) {
    return write("post", `/workspaces/${owner.ws}/transfer`, cookie).send({
      user_id: to,
    })
  }

  it("makes the Member the owner and owner_id, and the owner an admin, in one step", async () => {
    const owner = await signUp()
    const member = await aMemberOf(owner, "member")

    const moved = await transfer(owner, member.user).expect(200)

    expect(moved.body.data).toMatchObject({
      id: owner.ws,
      owner_id: member.user,
    })
    expect((await workspaceRow(owner.ws))?.ownerId).toBe(uuidOf(member.user))
    expect(await roleOf(member)).toBe("owner")
    expect(await roleOf(owner)).toBe("admin")
    expect(await ownersOf(owner.ws)).toHaveLength(1)
    // The envelope says so at once, to both of them.
    const roleIn = async (account: Account) =>
      (await envelopeOf(account.cookie)).workspaces.find(
        (workspace) => workspace.id === owner.ws
      )?.role
    expect(await roleIn(owner)).toBe("admin")
    expect(await roleIn(member)).toBe("owner")
  })

  it("is 403 from an admin or a viewer, one case each, and nothing moves", async () => {
    const owner = await signUp()
    const admin = await aMemberOf(owner, "admin")
    const viewer = await aMemberOf(owner, "viewer")

    for (const [actor, to] of [
      [admin, admin.user],
      [viewer, admin.user],
    ] as const) {
      const refused = await transfer(owner, to, actor.cookie).expect(403)
      expect(refused.body.code).toBe("forbidden")
    }
    expect(await roleOf(owner)).toBe("owner")
    expect(await roleOf(admin)).toBe("admin")
    expect((await workspaceRow(owner.ws))?.ownerId).toBe(uuidOf(owner.user))
  })

  it("is 404 to a User who is not a Member, and nothing moves", async () => {
    const owner = await signUp()
    const stranger = await signUp("Lee Park")

    for (const to of [stranger.user, "usr_01j9xk3m4np6q7r8s9t0v1w2x9"]) {
      const refused = await transfer(owner, to).expect(404)
      expect(refused.body.code).toBe("not_found")
    }
    expect(await roleOf(owner)).toBe("owner")
    expect((await workspaceRow(owner.ws))?.ownerId).toBe(uuidOf(owner.user))
  })

  it("is 409 to the owner themself, and 422 for an id that names no User", async () => {
    const owner = await signUp()

    const self = await transfer(owner, owner.user).expect(409)
    expect(self.body.code).toBe("conflict")
    const malformed = await transfer(owner, owner.ws).expect(422)
    expect(malformed.body.code).toBe("validation_failed")
    expect(await roleOf(owner)).toBe("owner")
  })

  it("leaves one owner when two transfers race from the same one: a 200 and a 403", async () => {
    const owner = await signUp()
    const first = await aMemberOf(owner, "admin")
    const second = await aMemberOf(owner, "member")

    const statuses = (
      await Promise.all([
        transfer(owner, first.user),
        transfer(owner, second.user),
      ])
    )
      .map((response) => response.status)
      .sort()

    expect(statuses).toEqual([200, 403])
    const owners = await ownersOf(owner.ws)
    expect(owners).toHaveLength(1)
    expect((await workspaceRow(owner.ws))?.ownerId).toBe(owners[0]!.userId)
    expect(await roleOf(owner)).toBe("admin")
  })

  it("refuses the owner's delete that queued behind their own transfer: a 200 and a 403", async () => {
    const owner = await signUp()
    const heir = await aMemberOf(owner, "admin")

    // The transfer is inside its transaction, holding the Workspace row, when
    // the owner's delete arrives: it passes the checks made against what is
    // committed — the caller still owns it — and queues on that row.
    let deleting: Promise<request.Response> | undefined
    const record = audit.record.bind(audit)
    const held = vi
      .spyOn(audit, "record")
      .mockImplementationOnce(async (tx, entry) => {
        const { rows } = await tx.execute<{ pid: number }>(
          sql`select pg_backend_pid() as pid`
        )
        deleting = write(
          "delete",
          `/workspaces/${owner.ws}`,
          owner.cookie
        ).then((response) => response)
        await waitingBehind(db, rows[0]!.pid, 1)
        return record(tx, entry)
      })
    try {
      await transfer(owner, heir.user).expect(200)
    } finally {
      held.mockRestore()
    }

    // Once the transfer commits, the delete reads `owner_id` again under the
    // row's lock, finds an admin, and deletes nothing.
    const refused = await deleting!
    expect(refused.status).toBe(403)
    expect(refused.body.code).toBe("forbidden")
    expect((await workspaceRow(owner.ws))?.ownerId).toBe(uuidOf(heir.user))
    expect(await roleOf(heir)).toBe("owner")
  })

  it("frees the former owner: leaving and deleting their account, both 409 before, go through", async () => {
    const owner = await signUp()
    const admin = await aMemberOf(owner, "admin")

    // While the Workspace is theirs, neither is allowed (scopes 01 and 02).
    await write(
      "delete",
      `/workspaces/${owner.ws}/members/${owner.user}`,
      owner.cookie
    ).expect(409)
    await write("delete", "/auth/me", owner.cookie).expect(409)

    await transfer(owner, admin.user).expect(200)
    // Leaving writes one `member.removed`; deleting the account, which would
    // have removed the same row, then finds nothing left to own or leave.
    await write(
      "delete",
      `/workspaces/${owner.ws}/members/${owner.user}`,
      owner.cookie
    ).expect(204)
    expect(await roleOf(owner)).toBeNull()
    await write("delete", "/auth/me", owner.cookie).expect(204)

    expect(await roleOf(admin)).toBe("owner")
    expect(await ownersOf(owner.ws)).toEqual([{ userId: uuidOf(admin.user) }])
  })
})

describe("leaving a Workspace", () => {
  function leave(account: Account) {
    return write(
      "delete",
      `/workspaces/${account.ws}/members/${account.user}`,
      account.cookie
    )
  }

  it("lets a viewer remove themselves: 204, and their next request to it is 404", async () => {
    const owner = await signUp()
    const viewer = await aMemberOf(owner, "viewer")
    await read(`/workspaces/${owner.ws}`, viewer.cookie).expect(200)

    await leave(viewer).expect(204)

    expect(await roleOf(viewer)).toBeNull()
    await read(`/workspaces/${owner.ws}`, viewer.cookie).expect(404)
    await read(`/workspaces/${owner.ws}/members`, viewer.cookie).expect(404)
    // The switcher no longer lists it; the home sign-up gave them stays.
    const left = await envelopeOf(viewer.cookie)
    expect(left.workspaces.map((workspace) => workspace.id)).not.toContain(
      owner.ws
    )
    expect(left.workspaces).toHaveLength(1)
  })

  it("is open to every role but the owner", async () => {
    const owner = await signUp()
    for (const role of ["member", "admin"] as const) {
      const member = await aMemberOf(owner, role)
      await leave(member).expect(204)
      expect(await roleOf(member)).toBeNull()
    }
  })

  it("is 409 for the owner, who transfers first, and they stay", async () => {
    const owner = await signUp()
    await aMemberOf(owner, "admin")

    const refused = await leave(owner).expect(409)

    expect(refused.body.code).toBe("conflict")
    expect(refused.body.detail).toMatch(/Transfer it to another member/)
    expect(await roleOf(owner)).toBe("owner")
  })
})

describe("the Workspace switcher and multi-workspace membership", () => {
  it("lists both Workspaces with the role in each, and the next sign-in returns to the one chosen last", async () => {
    const ada = await signUp("Ada Lovelace")
    const grace = await signUp("Grace Hopper")
    await join(ada, grace, "member")

    const before = await envelopeOf(ada.cookie)
    expect(before.workspaces.map(({ id, role }) => ({ id, role }))).toEqual([
      { id: ada.ws, role: "owner" },
      { id: grace.ws, role: "member" },
    ])
    expect(before.preferences.last_workspace_id).toBeNull()

    // What the top bar's switcher writes, then a sign-out and a fresh
    // sign-in.
    await write("patch", "/auth/me/preferences", ada.cookie)
      .send({ last_workspace_id: grace.ws })
      .expect(200)
    await write("post", "/auth/logout", ada.cookie).expect(204)
    await read("/auth/me", ada.cookie).expect(401)
    const signedIn = await write("post", "/auth/login")
      .send({ email: ada.email, password: PASSWORD })
      .expect(200)

    const after = await envelopeOf(sessionCookieOf(signedIn))
    expect(after.preferences.last_workspace_id).toBe(grace.ws)
    expect(after.workspaces.map(({ id }) => id)).toEqual([ada.ws, grace.ws])
  })
})
