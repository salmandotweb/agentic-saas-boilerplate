import { randomUUID } from "node:crypto"

import type { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import {
  BROWSER_MARKER_HEADER,
  BROWSER_MARKER_VALUE,
  MAX_PAGE_SIZE,
} from "@acme/shared/constants/app"
import {
  defaultWorkspaceName,
  onboardingFacts,
  onboardingProgress,
  type OnboardingProgress,
} from "@acme/shared/constants/derived-state"
import type { MemberRole } from "@acme/shared/constants/enums"
import {
  invitationSchema,
  memberSchema,
  projectSchema,
  sessionEnvelopeSchema,
} from "@acme/shared/schemas"
import { sql } from "drizzle-orm"
import request from "supertest"

import { AppModule } from "../src/app.module.js"
import { configureApp } from "../src/app.setup.js"
import { API_BASE_PATH } from "../src/common/api.constants.js"
import { ProblemDetailsFilter } from "../src/common/problems/problem-details.filter.js"
import type { Env } from "../src/config/env.js"
import type { Database } from "../src/database/database.types.js"
import { members } from "../src/database/schema/index.js"
import { uuidOf, verifyEmail } from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * Scope 08's "Onboarding card" row over HTTP, against the real PostgreSQL
 * from `DATABASE_URL`: the card's three steps — name the Workspace, invite a
 * teammate, create a Project — derived exactly as `/dashboard` derives them,
 * the shared `onboardingProgress()` over the envelope, the Members, the
 * Projects and, for `admin` and above, the open invitations, from the routes
 * a Member of each role may read. A rename, an invitation and a first
 * Project each tick one step; "Got it" hides the card without ticking any;
 * a `viewer` reads the same steps without the invitations, which refuse them
 * naming the role; and no table stores any of it.
 *
 * Run it with `pnpm --filter api test:e2e` after `pnpm db:up`
 * (its global setup migrates a database per worker).
 */

const PASSWORD = "correct horse battery staple"

let app: INestApplication
let db: Database
let origin: string

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile()

  app = configureApp(fixture.createNestApplication({ logger: false }))
  app.useGlobalFilters(new ProblemDetailsFilter())
  await app.init()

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
  /** The User's `usr_` id. */
  user: string
  /** The Workspace this account is in: its `ws_` id. */
  ws: string
}

/** A signed-up account whose address is confirmed, so it may invite. */
async function signUp(name: string): Promise<Account> {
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
  return {
    cookie,
    user: response.body.data.user.id as string,
    ws: envelope.workspaces[0]!.id,
  }
}

/** Another account, a Member of `owner`'s Workspace at `role`. */
async function aMemberOf(
  owner: Account,
  role: MemberRole,
  name: string
): Promise<Account> {
  const member = await signUp(name)
  await db.insert(members).values({
    workspaceId: uuidOf(owner.ws),
    userId: uuidOf(member.user),
    role,
  })
  return { ...member, ws: owner.ws }
}

/**
 * The card as `account` sees it on `/dashboard` in `workspace`: the envelope
 * for the name, the role and the dismissal; the Members for the owner and the
 * head count; the Projects, archived ones included; and — only for `admin`
 * and above, as the web reads them — the invitations, of which the pending
 * ones hold a seat (`onboardingFacts`).
 */
async function cardFor(
  account: Account,
  workspace = account.ws
): Promise<OnboardingProgress> {
  const envelope = sessionEnvelopeSchema.parse(
    (await read("/auth/me", account.cookie).expect(200)).body.data
  )
  const here = envelope.workspaces.find((entry) => entry.id === workspace)!
  const listed = memberSchema
    .array()
    .parse(
      (
        await read(`/workspaces/${workspace}/members`, account.cookie).expect(
          200
        )
      ).body.data
    )
  const projects = projectSchema
    .array()
    .parse(
      (
        await read(
          `/workspaces/${workspace}/projects?include_archived=true&limit=${MAX_PAGE_SIZE}`,
          account.cookie
        ).expect(200)
      ).body.data
    )
  const invitations =
    here.role === "owner" || here.role === "admin"
      ? invitationSchema
          .array()
          .parse(
            (
              await read(
                `/workspaces/${workspace}/invitations`,
                account.cookie
              ).expect(200)
            ).body.data
          )
      : null

  // The same reading of the lists `apps/web`'s onboarding card does.
  return onboardingProgress({
    workspaceName: here.name,
    ...onboardingFacts(listed, invitations),
    projects: projects.length,
    dismissedAt: envelope.preferences.onboarding_dismissed_at,
  })
}

function createProject(account: Account, name: string): request.Test {
  return write(
    "post",
    `/workspaces/${account.ws}/projects`,
    account.cookie
  ).send({ name })
}

describe("the onboarding card on a new Workspace", () => {
  it("waits on three steps; a rename, an invitation and a first Project each tick one, and the last one hides it", async () => {
    const owner = await signUp("Ada Lovelace")

    const fresh = await cardFor(owner)
    expect(fresh).toEqual({
      steps: {
        name_workspace: false,
        invite_teammate: false,
        create_project: false,
      },
      done: 0,
      complete: false,
      hidden: false,
    })

    await write("patch", `/workspaces/${owner.ws}`, owner.cookie)
      .send({ name: "Analytical Engines" })
      .expect(200)
    const renamed = await cardFor(owner)
    expect(renamed.steps).toEqual({
      name_workspace: true,
      invite_teammate: false,
      create_project: false,
    })
    expect(renamed.done).toBe(1)

    await write("post", `/workspaces/${owner.ws}/members`, owner.cookie)
      .send({ email: `e2e-${randomUUID()}@example.com`, role: "member" })
      .expect(201)
    const invited = await cardFor(owner)
    expect(invited.steps.invite_teammate).toBe(true)
    expect(invited.done).toBe(2)

    await createProject(owner, "First launch").expect(201)
    const created = await cardFor(owner)
    expect(created).toEqual({
      steps: {
        name_workspace: true,
        invite_teammate: true,
        create_project: true,
      },
      done: 3,
      complete: true,
      hidden: true,
    })

    // A reload reads everything again, and nothing has un-ticked.
    expect((await cardFor(owner)).complete).toBe(true)
  })

  it("hides the card on Got it, ticking no step", async () => {
    const owner = await signUp("Hedy Lamarr")

    await write("patch", "/auth/me/preferences", owner.cookie)
      .send({ onboarding_dismissed_at: new Date().toISOString() })
      .expect(200)

    expect(await cardFor(owner)).toEqual({
      steps: {
        name_workspace: false,
        invite_teammate: false,
        create_project: false,
      },
      done: 0,
      complete: false,
      hidden: true,
    })
  })

  it("derives the invitation step, so revoking the only invitation opens it again", async () => {
    const owner = await signUp("Grace Hopper")
    const invited = await write(
      "post",
      `/workspaces/${owner.ws}/members`,
      owner.cookie
    )
      .send({ email: `e2e-${randomUUID()}@example.com`, role: "viewer" })
      .expect(201)
    expect((await cardFor(owner)).steps.invite_teammate).toBe(true)

    await write(
      "delete",
      `/workspaces/${owner.ws}/invitations/${invited.body.data.id as string}`,
      owner.cookie
    ).expect(204)

    expect((await cardFor(owner)).steps.invite_teammate).toBe(false)
  })

  it("counts an archived Project as made, and opens the step again once none is left", async () => {
    const owner = await signUp("Barbara Liskov")
    const created = await createProject(owner, "Short-lived").expect(201)
    const project = created.body.data.id as string

    await write("patch", `/projects/${project}`, owner.cookie)
      .send({ archived: true })
      .expect(200)
    expect((await cardFor(owner)).steps.create_project).toBe(true)

    await write("delete", `/projects/${project}`, owner.cookie).expect(204)
    expect((await cardFor(owner)).steps.create_project).toBe(false)
  })

  it("compares the name with the default sign-up gave the owner", async () => {
    const owner = await signUp("Katherine Johnson")
    const envelope = sessionEnvelopeSchema.parse(
      (await read("/auth/me", owner.cookie).expect(200)).body.data
    )
    expect(envelope.workspaces[0]!.name).toBe(
      defaultWorkspaceName("Katherine Johnson")
    )
    expect((await cardFor(owner)).steps.name_workspace).toBe(false)
  })
})

describe("a viewer's card", () => {
  it("reads the same three steps from what a viewer may read", async () => {
    const owner = await signUp("Ada Lovelace")
    const viewer = await aMemberOf(owner, "viewer", "Sam Okoro")

    // The invitations are admin and up; the refusal names the role it needs.
    const refused = await read(
      `/workspaces/${owner.ws}/invitations`,
      viewer.cookie
    ).expect(403)
    expect(refused.body.code).toBe("forbidden")
    expect(refused.body.detail).toBe(
      "Only admins and the owner can do this. You're a viewer."
    )

    const card = await cardFor(viewer, owner.ws)
    expect(card.steps).toEqual({
      // Still the owner's default, whoever is looking.
      name_workspace: false,
      // A viewer's Workspace holds two Members by being theirs.
      invite_teammate: true,
      create_project: false,
    })

    // A Project the owner makes ticks the viewer's step too.
    await createProject(owner, "Shared").expect(201)
    expect((await cardFor(viewer, owner.ws)).steps.create_project).toBe(true)

    // "Got it" is the User's own: the viewer's does not dismiss the owner's.
    await write("patch", "/auth/me/preferences", viewer.cookie)
      .send({ onboarding_dismissed_at: new Date().toISOString() })
      .expect(200)
    expect((await cardFor(viewer, owner.ws)).hidden).toBe(true)
    expect((await cardFor(owner)).hidden).toBe(false)
  })
})

describe("onboarding progress", () => {
  it("is stored nowhere but the one dismissal column", async () => {
    const tables = await db.execute<{ table_name: string }>(sql`
      select table_name from information_schema.tables
      where table_schema = 'public' and table_name like '%onboarding%'
    `)
    expect(tables.rows).toEqual([])

    const columns = await db.execute<{
      table_name: string
      column_name: string
    }>(sql`
      select table_name, column_name from information_schema.columns
      where table_schema = 'public' and column_name like '%onboarding%'
    `)
    expect(columns.rows).toEqual([
      {
        table_name: "user_preferences",
        column_name: "onboarding_dismissed_at",
      },
    ])
  })
})
