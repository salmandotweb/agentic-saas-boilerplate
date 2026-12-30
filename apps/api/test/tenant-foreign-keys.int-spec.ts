import { sql, TransactionRollbackError } from "drizzle-orm"

import type { Database } from "../src/database/database.types.js"

import { fixtureDatabase } from "./setup/fixture-database.js"

/**
 * A foreign key between two tables a Workspace owns carries the Workspace:
 * `(workspace_id, <other>_id)` to the other table's `(workspace_id, id)`
 * (architecture 03; `messages` is the model). Row-level security hides
 * another Workspace's row from a read, but a key on the id alone would still
 * let a row point at it, and cascade through it.
 *
 * Read from the catalogue as the owner, so a table added later is held to
 * the rule without being listed here. Run it with
 * `pnpm --filter api test:e2e`.
 */
const owner = fixtureDatabase()

/**
 * Keys allowed to leave the Workspace out, by constraint name, each with the
 * reason a reviewer accepted. Empty, and meant to stay so.
 */
const ALLOWED: Readonly<Record<string, string>> = {}

interface TenantKey {
  name: string
  child: string
  parent: string
  carries: boolean
}

/** Every foreign key from one table with a `workspace_id` to another. */
async function tenantKeys(
  db: Pick<Database, "execute"> = owner
): Promise<TenantKey[]> {
  const { rows } = await db.execute<{
    name: string
    child: string
    parent: string
    carries: boolean
  }>(sql`
    select
      con.conname as name,
      child.relname as child,
      parent.relname as parent,
      exists (
        select 1
        from generate_subscripts(con.conkey, 1) as i
        where con.conkey[i] = child_ws.attnum
          and con.confkey[i] = parent_ws.attnum
      ) as carries
    from pg_constraint con
    join pg_class child on child.oid = con.conrelid
    join pg_class parent on parent.oid = con.confrelid
    join pg_namespace ns on ns.oid = child.relnamespace
    join pg_attribute child_ws
      on child_ws.attrelid = child.oid
      and child_ws.attname = 'workspace_id'
      and not child_ws.attisdropped
    join pg_attribute parent_ws
      on parent_ws.attrelid = parent.oid
      and parent_ws.attname = 'workspace_id'
      and not parent_ws.attisdropped
    where con.contype = 'f' and ns.nspname = 'public'
    order by child.relname, con.conname
  `)
  return rows.map((row) => ({
    name: row.name,
    child: row.child,
    parent: row.parent,
    carries: row.carries,
  }))
}

it("carries workspace_id in every foreign key between two tenant tables", async () => {
  const keys = await tenantKeys()
  // The model the rule names is there, so an empty answer below means every
  // key holds the rule, not that the catalogue was read wrongly.
  expect(keys).toContainEqual(
    expect.objectContaining({
      child: "messages",
      parent: "conversations",
      carries: true,
    })
  )

  const crossing = keys
    .filter((key) => !key.carries && !Object.hasOwn(ALLOWED, key.name))
    .map((key) => `${key.child} → ${key.parent} (${key.name})`)
  expect(crossing).toEqual([])
})

it("allows no exception that is no longer there", async () => {
  const names = new Set((await tenantKeys()).map((key) => key.name))
  expect(Object.keys(ALLOWED).filter((name) => !names.has(name))).toEqual([])
})

it("names a key that leaves the Workspace out", async () => {
  // A table nobody else sees: made, read and rolled back in one transaction.
  let found: TenantKey[] = []
  await owner
    .transaction(async (tx) => {
      await tx.execute(sql`
        create table public.probe_notes (
          id uuid primary key,
          workspace_id uuid not null,
          conversation_id uuid not null,
          constraint probe_notes_conversation_id_fkey
            foreign key (conversation_id) references public.conversations (id)
        )
      `)
      found = await tenantKeys(tx)
      tx.rollback()
    })
    .catch((error: unknown) => {
      if (!(error instanceof TransactionRollbackError)) throw error
    })

  expect(found).toContainEqual({
    name: "probe_notes_conversation_id_fkey",
    child: "probe_notes",
    parent: "conversations",
    carries: false,
  })
  expect((await tenantKeys()).map((key) => key.child)).not.toContain(
    "probe_notes"
  )
})
