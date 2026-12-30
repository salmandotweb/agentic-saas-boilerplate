import { randomUUID } from "node:crypto"

import { sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/node-postgres"
import { Pool } from "pg"

import {
  assertRuntimeRole,
  UnsafeRuntimeRoleError,
} from "../src/database/assert-runtime-role.js"
import { databaseConfig } from "../src/database/database.config.js"
import type { Database } from "../src/database/database.types.js"
import { PG_RESTRICT_VIOLATION, pgErrorOf } from "../src/database/pg-errors.js"
import * as schema from "../src/database/schema/index.js"
import { withTenant } from "../src/database/tenant.js"
import { hashSecret } from "../src/modules/auth/core/session-token.js"

import {
  anAuditEventIn,
  aProjectIn,
  aServiceTokenIn,
  aWorkspace,
  type BuiltWorkspace,
} from "./builders.js"
import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * The security floor `0001_security.sql` lays (ADR-005; architecture 02 §
 * Invariants), read from the catalogue and tried from the runtime login the
 * API and the worker use: a role that owns no table and cannot bypass
 * row-level security; `workspace_isolation` on every table that carries a
 * `workspace_id`, and on `workspaces` — `billing_events`' own
 * `billing_event_scope` the one documented exception; the ten
 * cross-Workspace lookups in
 * `acme_private`, the only functions that login may call; `memberships_for`
 * shaped like `workspaces`; and an audit log it may append to and read, but
 * never change.
 *
 * The runtime login is this worker's `<db>_test_runtime`, a member of
 * `databaseConfig.runtimeRole` as a deployment's login is (`global-setup.ts`).
 * One pool of one connection, so a scope that leaked would be seen by the
 * next statement. Run it with `pnpm --filter api test:e2e`.
 */

const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 })
const runtime = drizzle({ client: pool, schema, casing: "snake_case" })
const owner = fixtureDatabase()
const RUNTIME_ROLE = databaseConfig.runtimeRole

afterAll(async () => {
  await pool.end()
})

/** The lookups the runtime role may call, each `SECURITY DEFINER`. */
const LOOKUPS = [
  "invitation_by_hash",
  "item_scope",
  "lock_memberships",
  "membership_for",
  "memberships_for",
  "owned_workspaces",
  "taken_slugs",
  "workspace_for_billing",
  "workspaces_with_expired_keys",
  "workspaces_with_stale_replies",
]

/**
 * The tables that carry `workspace_id` under a policy of their own rather
 * than `workspace_isolation`, and why: `billing_events` is written by the
 * billing webhook before any Workspace is known, so its policy also admits
 * the rows no Workspace holds yet (architecture 11; tried in the case
 * "shows the runtime role a billing event…" below).
 */
const OWN_POLICIES: Readonly<Record<string, string>> = {
  billing_events: "billing_event_scope",
}

/** The owner's helpers in the same schema, which nobody else may call. */
const OWNER_ONLY = ["audit_events_block_mutation", "enable_tenant_rls"]

/** What a statement failed with, from under Drizzle's wrapper. */
async function sqlstateOf(statement: Promise<unknown>): Promise<string> {
  try {
    await statement
  } catch (error) {
    const code = pgErrorOf(error)?.code
    if (code) return code
    throw error
  }
  throw new Error("The statement went through")
}

/** Every table in `public` that carries a `workspace_id`. */
async function tenantTables(): Promise<string[]> {
  const { rows } = await owner.execute<{ table_name: string }>(sql`
    select table_name from information_schema.columns
    where table_schema = 'public' and column_name = 'workspace_id'`)
  return rows.map((row) => row.table_name).sort()
}

it("uses a non-owner runtime role that cannot bypass RLS", async () => {
  await expect(assertRuntimeRole(pool)).resolves.toBeUndefined()
  const { rows } = await pool.query<{ role: string; member: boolean }>(
    "select current_user as role, pg_has_role(current_user, $1, 'MEMBER') as member",
    [RUNTIME_ROLE]
  )
  expect(rows[0]!.role).toMatch(/_test_runtime$/)
  expect(rows[0]!.member).toBe(true)
})

it("refuses the owner's login as the runtime role", async () => {
  // The login a migration runs as owns every table, so no policy binds it:
  // a process that booted on it would make row-level security decorative.
  // Every pool passes this check before anything is handed it
  // (`database.providers.ts`); here it meets a real owner, not a scripted one.
  const asOwner = new Pool({
    connectionString: process.env.DATABASE_MIGRATION_URL,
    max: 1,
  })
  try {
    await expect(assertRuntimeRole(asOwner)).rejects.toBeInstanceOf(
      UnsafeRuntimeRoleError
    )
  } finally {
    await asOwner.end()
  }
})

it("has a workspace policy on every tenant table and on workspaces", async () => {
  const { rows } = await owner.execute(sql`
    select c.table_name from information_schema.columns c
    join pg_class t on t.relname = c.table_name
    join pg_namespace n on n.oid = t.relnamespace and n.nspname = c.table_schema
    where c.table_schema = 'public' and (c.column_name = 'workspace_id' or c.table_name = 'workspaces')
      and (not t.relrowsecurity or not exists (select 1 from pg_policy p where p.polrelid = t.oid
        and p.polname = coalesce(${JSON.stringify(OWN_POLICIES)}::jsonb ->> c.table_name, 'workspace_isolation')))`)
  expect(rows).toEqual([])
  expect(await tenantTables()).toEqual(
    expect.arrayContaining(["audit_events", "members", "projects"])
  )
})

it("lets the runtime role execute exactly the ten lookups in acme_private, and PUBLIC none", async () => {
  const { rows } = await owner.execute<{
    name: string
    definer: boolean
    config: string[] | null
    publicExecute: boolean
    runtimeExecute: boolean
  }>(sql`
    select p.proname as name, p.prosecdef as definer, p.proconfig as config,
      exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
        where acl.grantee = 0 and acl.privilege_type = 'EXECUTE') as "publicExecute",
      has_function_privilege(${RUNTIME_ROLE}, p.oid, 'EXECUTE') as "runtimeExecute"
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'acme_private'
    order by p.proname`)

  expect(rows.map((fn) => fn.name)).toEqual([...LOOKUPS, ...OWNER_ONLY].sort())
  expect(rows.filter((fn) => fn.runtimeExecute).map((fn) => fn.name)).toEqual(
    LOOKUPS
  )
  for (const fn of rows) {
    expect(fn.publicExecute, fn.name).toBe(false)
    expect(fn.config, fn.name).toContain("search_path=pg_catalog, public")
    // A lookup reads across Workspaces as its owner; a helper runs as its caller.
    expect(fn.definer, fn.name).toBe(LOOKUPS.includes(fn.name))
  }

  // The login inherits exactly that: a lookup answers, a helper is refused.
  await runtime.execute(
    sql`select * from acme_private.taken_slugs(${`none-${randomUUID()}`})`
  )
  expect(
    await sqlstateOf(
      runtime.execute(
        sql`select acme_private.enable_tenant_rls('public.projects'::regclass)`
      )
    )
  ).toBe("42501")
})

it("returns every column of workspaces, then role, from memberships_for", async () => {
  const { rows: columns } = await owner.execute<{
    name: string
    type: string
  }>(sql`
    select column_name as name, data_type as type from information_schema.columns
    where table_schema = 'public' and table_name = 'workspaces'
    order by ordinal_position`)
  const { rows: returned } = await owner.execute<{
    name: string
    type: string
    udt: string
  }>(sql`
    select p.parameter_name as name, p.data_type as type, p.udt_name as udt
    from information_schema.parameters p
    join information_schema.routines r on r.specific_name = p.specific_name
    where r.routine_schema = 'acme_private' and r.routine_name = 'memberships_for'
      and p.parameter_mode = 'OUT'
    order by p.ordinal_position`)

  // A column added to `workspaces` without re-creating the function with it
  // is a column the switcher and `GET /workspaces` could never read.
  expect(columns.length).toBeGreaterThan(0)
  expect(returned.map(({ name, type }) => ({ name, type }))).toEqual([
    ...columns,
    { name: "role", type: "USER-DEFINED" },
  ])
  expect(returned.at(-1)?.udt).toBe("member_role")
})

it("returns every column of invitations, then what the landing page shows, from invitation_by_hash", async () => {
  const { rows: columns } = await owner.execute<{
    name: string
    type: string
  }>(sql`
    select column_name as name, data_type as type from information_schema.columns
    where table_schema = 'public' and table_name = 'invitations'
    order by ordinal_position`)
  const { rows: returned } = await owner.execute<{
    name: string
    type: string
  }>(sql`
    select p.parameter_name as name, p.data_type as type
    from information_schema.parameters p
    join information_schema.routines r on r.specific_name = p.specific_name
    where r.routine_schema = 'acme_private' and r.routine_name = 'invitation_by_hash'
      and p.parameter_mode = 'OUT'
    order by p.ordinal_position`)

  expect(returned).toEqual([
    ...columns,
    { name: "workspace_name", type: "text" },
    { name: "workspace_slug", type: "text" },
    { name: "invited_by_name", type: "text" },
  ])
})

describe("the audit log", () => {
  it("lets the runtime role read and append to audit_events, and never update or delete them", async () => {
    const { rows } = await owner.execute<{
      select: boolean
      insert: boolean
      update: boolean
      delete: boolean
    }>(sql`
      select has_table_privilege(${RUNTIME_ROLE}, 'public.audit_events', 'SELECT') as select,
        has_table_privilege(${RUNTIME_ROLE}, 'public.audit_events', 'INSERT') as insert,
        has_table_privilege(${RUNTIME_ROLE}, 'public.audit_events', 'UPDATE') as update,
        has_table_privilege(${RUNTIME_ROLE}, 'public.audit_events', 'DELETE') as delete`)
    expect(rows).toEqual([
      { select: true, insert: true, update: false, delete: false },
    ])

    // Tried, in the event's own Workspace, where the policy would let it by.
    const { workspaceId } = await aWorkspace(owner)
    const event = await anAuditEventIn(owner, { workspaceId })
    for (const change of [
      sql`update audit_events set event = 'project.deleted' where id = ${event}`,
      sql`delete from audit_events where id = ${event}`,
    ]) {
      expect(
        await sqlstateOf(
          withTenant(runtime, { workspaceId }, (tx) => tx.execute(change))
        )
      ).toBe("42501")
    }
    await withTenant(runtime, { workspaceId }, async (tx) => {
      expect(
        (await tx.execute(sql`select id from audit_events where id = ${event}`))
          .rows
      ).toEqual([{ id: event }])
    })
  })

  it("refuses an owner's UPDATE with SQLSTATE 23001 outside a Workspace's deletion", async () => {
    const { workspaceId } = await aWorkspace(owner)
    const event = await anAuditEventIn(owner, { workspaceId })

    expect(
      await sqlstateOf(
        owner.execute(
          sql`update audit_events set payload = '{"rewritten":true}' where id = ${event}`
        )
      )
    ).toBe(PG_RESTRICT_VIOLATION)
    const { rows } = await owner.execute<{
      enabled: string
      events: number
    }>(sql`
      select t.tgenabled as enabled, t.tgtype::integer as events
      from pg_trigger t join pg_proc p on p.oid = t.tgfoid
      join pg_namespace n on n.oid = p.pronamespace
      where t.tgrelid = 'public.audit_events'::regclass
        and n.nspname = 'acme_private' and p.proname = 'audit_events_block_mutation'
        and t.tgname = 'audit_events_no_update_delete' and not t.tgisinternal`)
    // ROW (1) + BEFORE (2) + DELETE (8) + UPDATE (16): both changes are refused.
    expect(rows).toEqual([{ enabled: "O", events: 27 }])
  })
})

it("blocks unscoped reads and cross-tenant hand-written reads and writes, then clears the pooled scope", async () => {
  const first = await aWorkspace(owner)
  const second = await aWorkspace(owner)
  const firstId = randomUUID()
  const secondId = randomUUID()
  await owner.insert(schema.projects).values([
    {
      id: firstId,
      workspaceId: first.workspaceId,
      name: "First",
      slug: `first-${firstId}`,
    },
    {
      id: secondId,
      workspaceId: second.workspaceId,
      name: "Second",
      slug: `second-${secondId}`,
    },
  ])
  expect((await runtime.execute(sql`select id from projects`)).rows).toEqual([])
  await withTenant(runtime, { workspaceId: first.workspaceId }, async (tx) => {
    expect(
      (await tx.execute(sql`select id from projects where id = ${secondId}`))
        .rows
    ).toEqual([])
    expect((await tx.execute(sql`select id from projects`)).rows).toEqual([
      { id: firstId },
    ])
    expect(
      (
        await tx.execute(
          sql`update projects set name = 'Not allowed' where id = ${secondId} returning id`
        )
      ).rows
    ).toEqual([])
    expect(
      (
        await tx.execute(
          sql`delete from projects where id = ${secondId} returning id`
        )
      ).rows
    ).toEqual([])
  })
  await expect(
    withTenant(runtime, { workspaceId: first.workspaceId }, async (tx) => {
      await tx.insert(schema.projects).values({
        workspaceId: second.workspaceId,
        name: "Not allowed",
        slug: `foreign-${randomUUID()}`,
      })
    })
  ).rejects.toMatchObject({ cause: { code: "42501" } })
  expect((await runtime.execute(sql`select id from projects`)).rows).toEqual([])
  await withTenant(runtime, { workspaceId: second.workspaceId }, async (tx) => {
    expect((await tx.execute(sql`select id from projects`)).rows).toEqual([
      { id: secondId },
    ])
  })
})

/**
 * One row in each tenant table for a Workspace, written by the owner. A new
 * tenant table fails the case below until it has a row here, so its policy
 * is tried, not merely present.
 */
const TENANT_ROWS: Record<
  string,
  (db: Database, home: BuiltWorkspace) => Promise<unknown>
> = {
  ai_generations: (db, home) =>
    db.insert(schema.aiGenerations).values({
      workspaceId: home.workspaceId,
      createdBy: home.ownerId,
      model: "anthropic:claude-opus-5-6",
      prompt: "An isolated prompt.",
    }),
  audit_events: (db, home) =>
    anAuditEventIn(db, { workspaceId: home.workspaceId }),
  // An event the worker has applied, so its Workspace holds it; one no
  // Workspace holds yet is the case below.
  billing_events: (db, home) =>
    db.insert(schema.billingEvents).values({
      id: `msg_rls_${randomUUID()}`,
      type: "subscription.active",
      workspaceId: home.workspaceId,
      payload: { type: "subscription.active", data: {} },
      processedAt: new Date(),
    }),
  idempotency_keys: (db, home) =>
    db.insert(schema.idempotencyKeys).values({
      workspaceId: home.workspaceId,
      key: randomUUID(),
      requestHash: hashSecret(randomUUID()),
      responseStatus: 201,
      responseBody: { data: {} },
      expiresAt: new Date(Date.now() + 60_000),
    }),
  invitations: (db, home) =>
    db.insert(schema.invitations).values({
      workspaceId: home.workspaceId,
      email: `rls-${randomUUID()}@example.com`,
      tokenHash: hashSecret(randomUUID()),
      invitedBy: home.ownerId,
      expiresAt: new Date(Date.now() + 60_000),
    }),
  // `aWorkspace` writes the owner's row.
  members: async () => undefined,
  projects: (db, home) => aProjectIn(db, { workspaceId: home.workspaceId }),
  service_tokens: (db, home) =>
    aServiceTokenIn(db, {
      workspaceId: home.workspaceId,
      createdBy: home.ownerId,
      scopes: ["projects:read"],
    }),
  conversations: (db, home) =>
    db.insert(schema.conversations).values({
      workspaceId: home.workspaceId,
      title: "Isolated",
      model: "anthropic:claude-opus-5-6",
      createdBy: home.ownerId,
    }),
  messages: (db, home) =>
    db.insert(schema.messages).values({
      workspaceId: home.workspaceId,
      role: "user",
      state: "completed",
      parts: [{ type: "text", text: "An isolated message." }],
      createdBy: home.ownerId,
    }),
  // A reply's stream events while it is being written (ADR-014), under the
  // reply they belong to.
  message_chunks: async (db, home) => {
    const [reply] = await db
      .insert(schema.messages)
      .values({
        workspaceId: home.workspaceId,
        role: "assistant",
        state: "streaming",
        model: "anthropic:claude-opus-5-6",
      })
      .returning({ id: schema.messages.id })
    await db.insert(schema.messageChunks).values({
      workspaceId: home.workspaceId,
      messageId: reply!.id,
      seq: 1,
      kind: "text",
      payload: { delta: "An isolated word." },
    })
  },
}

it("isolates the rows of every tenant table and of workspaces themselves", async () => {
  const tables = await tenantTables()
  expect(Object.keys(TENANT_ROWS).sort()).toEqual(tables)
  const first = await aWorkspace(owner)
  const second = await aWorkspace(owner)
  for (const home of [first, second]) {
    for (const table of tables) await TENANT_ROWS[table]!(owner, home)
  }

  for (const table of [...tables, "workspaces"]) {
    const column = sql.identifier(
      table === "workspaces" ? "id" : "workspace_id"
    )
    const ours = sql`select distinct ${column} as workspace_id from ${sql.identifier(table)} where ${column} in (${first.workspaceId}::uuid, ${second.workspaceId}::uuid)`
    expect((await runtime.execute(ours)).rows, table).toEqual([])
    await withTenant(
      runtime,
      { workspaceId: first.workspaceId },
      async (tx) => {
        expect((await tx.execute(ours)).rows, table).toEqual([
          { workspace_id: first.workspaceId },
        ])
        // The audit log is refused any update whoever's it is (above).
        if (table === "audit_events") return
        expect(
          (
            await tx.execute(
              sql`update ${sql.identifier(table)} set ${column} = ${column} where ${column} = ${second.workspaceId}::uuid returning ${column}`
            )
          ).rows,
          table
        ).toEqual([])
      }
    )
  }
})

it("shows the runtime role a billing event only while no Workspace holds it, and then in that Workspace's scope alone", async () => {
  const first = await aWorkspace(owner)
  const second = await aWorkspace(owner)
  const seen = (id: string) =>
    sql`select id, workspace_id from billing_events where id = ${id}`
  const stored = async () => {
    const id = `msg_rls_${randomUUID()}`
    // The webhook's insert: no scope, and no Workspace yet.
    await runtime.insert(schema.billingEvents).values({
      id,
      type: "subscription.active",
      payload: { type: "subscription.active", data: {} },
    })
    return id
  }

  const event = await stored()
  expect((await runtime.execute(seen(event))).rows).toEqual([
    { id: event, workspace_id: null },
  ])
  // Unassigned, every scope sees it, so the worker can find what to apply…
  await withTenant(runtime, { workspaceId: second.workspaceId }, async (tx) => {
    expect((await tx.execute(seen(event))).rows).toEqual([
      { id: event, workspace_id: null },
    ])
  })
  // …but no statement outside a Workspace's scope can hand it to one, and no
  // scope can hand it to another Workspace, or plant one there.
  expect(
    await sqlstateOf(
      runtime.execute(
        sql`update billing_events set workspace_id = ${first.workspaceId} where id = ${event}`
      )
    )
  ).toBe("42501")
  expect(
    await sqlstateOf(
      withTenant(runtime, { workspaceId: first.workspaceId }, (tx) =>
        tx.execute(
          sql`update billing_events set workspace_id = ${second.workspaceId} where id = ${event}`
        )
      )
    )
  ).toBe("42501")
  expect(
    await sqlstateOf(
      runtime.insert(schema.billingEvents).values({
        id: `msg_rls_${randomUUID()}`,
        type: "subscription.active",
        workspaceId: first.workspaceId,
        payload: {},
      })
    )
  ).toBe("42501")

  // The Workspace's own scope takes it, as the worker's apply does.
  await withTenant(runtime, { workspaceId: first.workspaceId }, (tx) =>
    tx.execute(
      sql`update billing_events set workspace_id = ${first.workspaceId}, processed_at = now() where id = ${event}`
    )
  )
  // Taken, it has left the unscoped view and every other scope…
  expect((await runtime.execute(seen(event))).rows).toEqual([])
  await withTenant(runtime, { workspaceId: second.workspaceId }, async (tx) => {
    expect((await tx.execute(seen(event))).rows).toEqual([])
    expect(
      (
        await tx.execute(
          sql`update billing_events set processed_at = null where id = ${event} returning id`
        )
      ).rows
    ).toEqual([])
  })
  // …and stays in its own.
  await withTenant(runtime, { workspaceId: first.workspaceId }, async (tx) => {
    expect((await tx.execute(seen(event))).rows).toEqual([
      { id: event, workspace_id: first.workspaceId },
    ])
  })
})

it("finds the Workspace that holds a subscription, else a customer, through workspace_for_billing", async () => {
  const home = await aWorkspace(owner)
  const other = await aWorkspace(owner)
  const tag = randomUUID()
  for (const [workspace, billing] of [
    [
      home,
      { billingSubscriptionId: `sub_${tag}`, billingCustomerId: `cus_${tag}` },
    ],
    [other, { billingCustomerId: `cus_other_${tag}` }],
  ] as const) {
    await owner
      .update(schema.workspaces)
      .set(billing)
      .where(sql`id = ${workspace.workspaceId}`)
  }
  // Before any scope, as the worker asks it: the id, and nothing else.
  const lookup = async (subscription: string | null, customer: string | null) =>
    (
      await runtime.execute(
        sql`select * from acme_private.workspace_for_billing(${subscription}::text, ${customer}::text)`
      )
    ).rows

  expect(await lookup(`sub_${tag}`, null)).toEqual([{ id: home.workspaceId }])
  expect(await lookup(null, `cus_${tag}`)).toEqual([{ id: home.workspaceId }])
  expect(await lookup(`sub_unknown_${tag}`, `cus_other_${tag}`)).toEqual([
    { id: other.workspaceId },
  ])
  // The subscription wins over another Workspace's customer.
  expect(await lookup(`sub_${tag}`, `cus_other_${tag}`)).toEqual([
    { id: home.workspaceId },
  ])
  expect(await lookup(`sub_unknown_${tag}`, null)).toEqual([])
  expect(await lookup(null, null)).toEqual([])
})

it("names the Workspaces a scheduled clean-up has work in through the two maintenance lookups, by id and nothing else", async () => {
  const home = await aWorkspace(owner)
  const other = await aWorkspace(owner)
  // `home` holds a reply an hour in flight and a stored answer an hour
  // expired; `other` holds a settled reply and an answer still replayed.
  for (const [workspace, stale] of [
    [home, true],
    [other, false],
  ] as const) {
    const conversationId = randomUUID()
    await owner.insert(schema.conversations).values({
      id: conversationId,
      workspaceId: workspace.workspaceId,
      title: "Looked up",
      model: "anthropic:claude-opus-5-6",
      createdBy: workspace.ownerId,
    })
    await owner.insert(schema.messages).values({
      workspaceId: workspace.workspaceId,
      conversationId,
      role: "assistant",
      state: stale ? "streaming" : "completed",
      model: "anthropic:claude-opus-5-6",
      createdAt: sql`now() - interval '1 hour'`,
    })
    await owner.insert(schema.idempotencyKeys).values({
      workspaceId: workspace.workspaceId,
      key: `lookup-${randomUUID()}`,
      requestHash: "0".repeat(64),
      responseStatus: 201,
      responseBody: { data: { secret: "never returned" } },
      expiresAt: sql`now() + ${stale ? "-1 hour" : "1 hour"}::interval`,
    })
  }
  // Before any scope, as the worker asks them: Workspace ids, in order.
  const stale = (
    await runtime.execute(
      sql`select * from acme_private.workspaces_with_stale_replies(${10 * 60_000}::integer, ${null}::uuid, ${500}::integer)`
    )
  ).rows
  const expired = (
    await runtime.execute(
      sql`select * from acme_private.workspaces_with_expired_keys(now(), ${null}::uuid, ${500}::integer)`
    )
  ).rows

  for (const rows of [stale, expired]) {
    expect(rows).toContainEqual({ id: home.workspaceId })
    expect(rows).not.toContainEqual({ id: other.workspaceId })
    expect(rows.every((row) => Object.keys(row).join() === "id")).toBe(true)
    const ids = rows.map((row) => String(row.id))
    expect(ids).toEqual([...new Set(ids)].sort())
  }
  // A page starts past the id it is given, and holds no more than asked.
  for (const lookup of [
    sql`acme_private.workspaces_with_stale_replies(${10 * 60_000}::integer, ${home.workspaceId}::uuid, ${500}::integer)`,
    sql`acme_private.workspaces_with_expired_keys(now(), ${home.workspaceId}::uuid, ${500}::integer)`,
  ]) {
    const { rows } = await runtime.execute(sql`select * from ${lookup}`)
    expect(rows).not.toContainEqual({ id: home.workspaceId })
  }
  for (const lookup of [
    sql`acme_private.workspaces_with_stale_replies(${10 * 60_000}::integer, ${null}::uuid, ${1}::integer)`,
    sql`acme_private.workspaces_with_expired_keys(now(), ${null}::uuid, ${1}::integer)`,
  ]) {
    const { rows } = await runtime.execute(sql`select * from ${lookup}`)
    expect(rows).toHaveLength(1)
  }
  // Neither answers a wider question than its clean-up asks: an answer
  // still replayed and a reply begun this second name no Workspace, whatever
  // the arguments.
  await owner.insert(schema.messages).values({
    workspaceId: other.workspaceId,
    conversationId: (
      await owner
        .insert(schema.conversations)
        .values({
          workspaceId: other.workspaceId,
          title: "Just begun",
          model: "anthropic:claude-opus-5-6",
          createdBy: other.ownerId,
        })
        .returning({ id: schema.conversations.id })
    )[0]!.id,
    role: "assistant",
    state: "queued",
    model: "anthropic:claude-opus-5-6",
  })
  for (const lookup of [
    sql`acme_private.workspaces_with_stale_replies(${0}::integer, ${null}::uuid, ${500}::integer)`,
    sql`acme_private.workspaces_with_expired_keys('infinity'::timestamptz, ${null}::uuid, ${500}::integer)`,
  ]) {
    const { rows } = await runtime.execute(sql`select * from ${lookup}`)
    expect(rows).toContainEqual({ id: home.workspaceId })
    expect(rows).not.toContainEqual({ id: other.workspaceId })
  }
  // The rows themselves stay out of reach of the same handle.
  await expect(
    runtime.execute(
      sql`select id from messages where workspace_id = ${home.workspaceId}`
    )
  ).resolves.toMatchObject({ rows: [] })
  await expect(
    runtime.execute(
      sql`select id from idempotency_keys where workspace_id = ${home.workspaceId}`
    )
  ).resolves.toMatchObject({ rows: [] })
})

it("scopes a Project by its id alone through item_scope, and nothing else", async () => {
  const home = await aWorkspace(owner)
  const projectId = await aProjectIn(owner, { workspaceId: home.workspaceId })

  const scopeOf = async (kind: string, id: string) =>
    (
      await runtime.execute(
        sql`select * from acme_private.item_scope(${kind}, ${id}::uuid)`
      )
    ).rows

  expect(await scopeOf("project", projectId)).toEqual([
    { workspace_id: home.workspaceId, project_id: projectId },
  ])
  expect(await scopeOf("project", randomUUID())).toEqual([])
  // A kind the function has no branch for resolves to nothing at all.
  expect(await scopeOf("workspace", home.workspaceId)).toEqual([])
})

it("scopes an AI generation by its id alone through item_scope, with no Project", async () => {
  const home = await aWorkspace(owner)
  const [generation] = await owner
    .insert(schema.aiGenerations)
    .values({
      workspaceId: home.workspaceId,
      model: "anthropic:claude-opus-5-6",
      prompt: "A scoped prompt.",
    })
    .returning({ id: schema.aiGenerations.id })

  const scopeOf = async (kind: string, id: string) =>
    (
      await runtime.execute(
        sql`select * from acme_private.item_scope(${kind}, ${id}::uuid)`
      )
    ).rows

  expect(await scopeOf("ai_generation", generation!.id)).toEqual([
    { workspace_id: home.workspaceId, project_id: null },
  ])
  expect(await scopeOf("ai_generation", randomUUID())).toEqual([])
  // A generation's id names no Project, whatever kind it is asked as.
  expect(await scopeOf("project", generation!.id)).toEqual([])
})

it("scopes a conversation by its id alone through item_scope, with no Project", async () => {
  const home = await aWorkspace(owner)
  const [row] = await owner
    .insert(schema.conversations)
    .values({
      workspaceId: home.workspaceId,
      title: "Isolated",
      model: "anthropic:claude-opus-5-6",
    })
    .returning({ id: schema.conversations.id })

  const scopeOf = async (kind: string, id: string) =>
    (
      await runtime.execute(
        sql`select * from acme_private.item_scope(${kind}, ${id}::uuid)`
      )
    ).rows

  expect(await scopeOf("conversation", row!.id)).toEqual([
    { workspace_id: home.workspaceId, project_id: null },
  ])
  expect(await scopeOf("conversation", randomUUID())).toEqual([])
  // No other kind resolves this row.
  expect(await scopeOf("project", row!.id)).toEqual([])
})

it("scopes a message by its id alone through item_scope, with no Project", async () => {
  const home = await aWorkspace(owner)
  const [row] = await owner
    .insert(schema.messages)
    .values({
      workspaceId: home.workspaceId,
      role: "user",
      state: "completed",
      parts: [{ type: "text", text: "A scoped message." }],
    })
    .returning({ id: schema.messages.id })

  const scopeOf = async (kind: string, id: string) =>
    (
      await runtime.execute(
        sql`select * from acme_private.item_scope(${kind}, ${id}::uuid)`
      )
    ).rows

  expect(await scopeOf("message", row!.id)).toEqual([
    { workspace_id: home.workspaceId, project_id: null },
  ])
  expect(await scopeOf("message", randomUUID())).toEqual([])
  // No other kind resolves this row.
  expect(await scopeOf("project", row!.id)).toEqual([])
})
