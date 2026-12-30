# ADR-005 · Tenant isolation: tenant transaction, row-level security, runtime role

**Status:** Accepted · **Date:** 2026-09-28 · **Scope refs:** 02, 10 ·
**Related:** ADR-006, ADR-009

## Context

Every customer's data lives in one database, in shared tables, told apart by
`workspace_id`. One query that forgets its predicate — in a new repository, a
refactor, a report someone writes in a hurry — shows one customer another's
rows. That is the worst defect this product can have, and a convention
("always filter by `workspace_id`") is exactly the kind of rule that holds
until the day it does not.

The template is also a starting point: people who did not write it will add
tables and queries to it. The isolation must survive them.

## Decision

Isolation is enforced in three layers, each catching what the others miss
(architecture 02):

1. **The tenant transaction.** Every query against a tenant table runs inside
   one transaction opened for exactly one Workspace — by
   `TenantTransactionInterceptor` for a request the guard scoped, or by
   `TenantScopes.run` for a job or a Workspace the route cannot name — which
   sets `app.workspace_id` on the connection. Repositories read that
   transaction with `tenantDb()` and never take a handle of their own.
2. **Row-level security as a floor.** Every table with a `workspace_id`, and
   `workspaces` itself, has row-level security enabled and a
   `workspace_isolation` policy admitting only the rows of the Workspace the
   transaction names; with no Workspace set, it admits nothing. A new tenant
   table calls `acme_private.enable_tenant_rls` in its migration.
3. **A runtime role that cannot bypass it.** The API and the worker connect as
   `acme_runtime` (`DATABASE_URL`): no superuser, no `BYPASSRLS`, no
   `CREATEROLE` or `CREATEDB`, owning no table. The owner
   (`DATABASE_MIGRATION_URL`) runs migrations and nothing else. The API and the
   worker refuse to boot as anything stronger (`assertRuntimeRole`).

And explicitly, on top: every repository still filters on `workspace_id`,
because that predicate is what the index serves and what a reviewer reads —
the policy is the floor under the one someone forgot.

The few reads that must cross Workspaces before any scope exists — which
Workspace an id belongs to, a caller's membership, a User's Workspaces, an
invitation's token — are fixed `SECURITY DEFINER` functions in `acme_private`
that the runtime role may execute and nothing else there. The files that may
touch the root pool at all are listed in a lint rule (`ROOT_POOL_EXCEPTIONS`)
and in architecture 02 § Invariants, each with its reason.

## Consequences

- A forgotten predicate returns no rows rather than another tenant's; a write
  aimed at another Workspace fails the policy's `WITH CHECK`.
- A request holds one pooled connection for its whole handler. Nothing inside
  a scope may take a second — `TenantScopes.run` refuses to nest, statements
  run one after another rather than under `Promise.all` — and nothing inside a
  scope calls out of the process (`OutboundHttp` refuses), so a slow vendor
  cannot hold a connection.
- Adding a tenant table is a migration that enables its policy; adding an
  item addressed by id alone is a branch of `acme_private.item_scope`; a
  column on `workspaces` re-creates `memberships_for`. The RLS suite fails
  until each is done.
- The test harness runs as a login with the runtime role's privileges, so the
  e2e suites exercise the policies on every query (architecture 08).
- Two database credentials per environment instead of one, and a
  provisioning step (`pnpm db:runtime`) to set the runtime role's password.

## Alternatives considered

- **Application filtering alone** — one layer, and the one that fails
  silently.
- **A schema or a database per tenant** — strong isolation, but migrations
  run per tenant, connections multiply, and cross-tenant operations (an
  account in several Workspaces, the membership list) become federation.
- **`SET ROLE` per request to a role per tenant** — role management at the
  scale of the customer count.
- **Row-level security with a superuser connection** — a superuser bypasses
  every policy, so the policies would be decoration; the runtime role is what
  makes them bind.
- **An ORM plugin that injects the predicate** — invisible in review, and
  bypassed by the first raw query.

## Revisit when

- A single tenant outgrows the shared tables (its size or its compliance
  terms) — then give that tenant its own database behind the same code, not
  the rest of them.
