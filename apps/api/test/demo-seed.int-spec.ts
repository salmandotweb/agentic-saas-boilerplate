import type { INestApplication } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { Test } from "@nestjs/testing"
import { eq } from "drizzle-orm"

import type { Database } from "../src/database/database.types.js"
import { demoSeedConfig } from "../src/database/demo-seed.config.js"
import { DemoSeedModule } from "../src/database/demo-seed.module.js"
import { DemoSeedService } from "../src/database/demo-seed.service.js"
import {
  auditEvents,
  members,
  projects,
  userPreferences,
  users,
} from "../src/database/schema/index.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * `pnpm db:seed` (`DemoSeedService`) against the real PostgreSQL, under
 * row-level security as the runtime role: the first run makes the demo —
 * three verified accounts on its three roles, three Projects through
 * `ProjectsService` (one archived) and the audit events they leave, each
 * account opening on it — and a second run changes nothing. Production is
 * refused before anything is written.
 *
 * One module against the same database, no HTTP (architecture 08).
 */

let app: INestApplication
let db: Database

beforeAll(async () => {
  const fixture = await Test.createTestingModule({
    imports: [DemoSeedModule],
  }).compile()
  app = fixture.createNestApplication({ logger: false })
  await app.init()
  db = fixtureDatabase()
})

afterAll(async () => {
  await app?.close()
})

afterEach(() => {
  vi.restoreAllMocks()
})

const { workspaceId } = demoSeedConfig

describe("the demo seed", () => {
  it("makes the demo once, and changes nothing the second time", async () => {
    const seed = app.get(DemoSeedService)

    expect(await seed.seed()).toEqual({ created: true, workspaceId })
    expect(await seed.seed()).toEqual({ created: false, workspaceId })

    const people = await db
      .select({ role: members.role, verified: users.emailVerifiedAt })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(eq(members.workspaceId, workspaceId))
    expect(people.map(({ role }) => role).sort()).toEqual([
      "member",
      "owner",
      "viewer",
    ])
    expect(people.every(({ verified }) => verified !== null)).toBe(true)

    const made = await db
      .select({ name: projects.name, archivedAt: projects.archivedAt })
      .from(projects)
      .where(eq(projects.workspaceId, workspaceId))
    expect(made).toHaveLength(demoSeedConfig.projects.length)
    expect(made.filter(({ archivedAt }) => archivedAt !== null)).toHaveLength(1)

    const events = await db
      .select({ event: auditEvents.event })
      .from(auditEvents)
      .where(eq(auditEvents.workspaceId, workspaceId))
    expect(events.map(({ event }) => event).sort()).toEqual([
      "member.joined",
      "member.joined",
      "member.joined",
      "project.archived",
      "project.created",
      "project.created",
      "project.created",
    ])

    const opened = await db
      .select({ last: userPreferences.lastWorkspaceId })
      .from(userPreferences)
      .where(eq(userPreferences.userId, demoSeedConfig.people[0].id))
    expect(opened).toEqual([{ last: workspaceId }])
  })

  it("refuses production before writing anything", async () => {
    const config = app.get(ConfigService)
    const real = config.get.bind(config)
    vi.spyOn(config, "get").mockImplementation(((
      key: string,
      options?: unknown
    ) =>
      key === "NODE_ENV"
        ? "production"
        : real(key, options as never)) as typeof config.get)

    await expect(app.get(DemoSeedService).seed()).rejects.toThrow(
      "local development only"
    )
  })
})
