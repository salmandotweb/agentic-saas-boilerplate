# Acme — project

> A multi-tenant SaaS starter: accounts, workspaces with members and roles, an
> example resource, an append-only audit log, service tokens, AI generations,
> AI chat and billing — built to production standards, so the first week of a new
> product is spent on the product.

This is the orienting document. Read it before [`docs/scope/`](scope/README.md)
(what the template does) or [`docs/architecture/`](architecture/README.md)
(how it is built). "Acme" is a placeholder: `pnpm init:project` renames it.

---

## 1. What this is, and who it is for

Acme is a template for a B2B web product where a team works together inside a
**Workspace**: a TypeScript monorepo with a Next.js web app, a NestJS API and a
queue worker, over one PostgreSQL database. It is for a small team, or one
developer, who wants the parts every such product needs — sign-up, teams,
roles, plans, an audit trail, an API for machines, background work, a design
system, CI and a deploy — done properly once, and then wants to spend their
time on the one resource their product is about.

It is not a framework and hides nothing: every rule is in the code, named in
[the registry](architecture/00-registry.md), and held by a test. You are
expected to read it, keep what fits and change what does not.

| Area                  | What you get                                                                                                         | Scope |
| --------------------- | -------------------------------------------------------------------------------------------------------------------- | ----- |
| Accounts              | Email and password, GitHub and Google sign-in, email verification, password reset, a sessions list, account deletion | 01    |
| Workspaces and people | The tenant, four roles, invitations, ownership transfer, a danger zone                                               | 02    |
| Projects              | The example resource: list, create, edit, archive, restore, delete — the module to copy                              | 03    |
| Audit log             | Who did what, append-only, filterable                                                                                | 04    |
| Service tokens        | A Workspace's API keys, scoped and revocable                                                                         | 05    |
| Billing and plans     | Free, Pro and Enterprise; limits enforced by the API; Dodo Payments checkout and portal                              | 06    |
| AI generations        | A prompt sent to Anthropic or OpenAI from the worker, never from a request                                           | 07    |
| AI chat               | Conversations whose replies stream as the worker writes them, with tools, stop and retry                             | 11    |
| App shell             | Sidebar, Workspace switcher, command palette, keyboard shortcuts, onboarding, themes                                 | 08    |
| Marketing and docs    | Landing page, pricing, documentation with a generated API reference                                                  | 09    |
| Cross-cutting         | Tenant transactions, idempotency, rate limits, logging, accessibility, formatting, the definition of done            | 10    |
| Delivery              | GitHub Actions CI, pinned Docker images, Railway project as code, Dependabot                                         | —     |

What it deliberately leaves out: SSO and SAML, per-seat billing, usage
metering beyond one monthly counter, more than one locale, multi-region
deployment, and a mobile app.

## 2. The domain in one page

Names and their spelling live in
[`docs/architecture/00-registry.md`](architecture/00-registry.md); this section
is what they mean. A new name goes there **first**.

```
User ─┬─ Session            one browser's sign-in
      ├─ Identity           a linked GitHub or Google account
      ├─ Auth token         an emailed verify or reset link, hashed
      ├─ Preferences        theme, time zone, sidebar, last Workspace
      └─ Member (role) ───▶ Workspace         the tenant: plan, billing state, one owner
                              ├─ Invitation      an emailed offer of a role
                              ├─ Project         the example resource
                              ├─ Audit event     append-only: who did what
                              ├─ Service token   the Workspace's API key
                              ├─ AI generation   a prompt and the model's answer
                              └─ Conversation    a chat with a model: messages and streamed replies
Billing event   a payment provider's webhook, kept once by its id
```

**Users and accounts.** A User is one person, global, one row per email
address (compared case-insensitively). A User signs in with a password or a
linked OAuth identity and holds up to twenty sessions. Deleting an account
scrubs the row — the address, the avatar, the password, every session and
identity — but keeps it, with its name, so the audit log still says who did
what.

**Workspaces, the tenant.** Everything a team owns hangs off exactly one
Workspace: its Members, invitations, Projects, audit log, service tokens and
AI generations. Sign-up creates the User's first Workspace in the same
transaction, named after them; a User may belong to many. The Workspace is
session context, never part of a URL: routes are flat and an item is
addressed by its id alone (ADR-006).

**Members and roles.** A Member is a User's membership of one Workspace, with
one role: `viewer` reads, `member` does the work, `admin` manages people,
tokens and settings, and `owner` — exactly one per Workspace — holds billing,
deletion and ownership transfer. Each role holds every permission of the ones
below it. The table is the registry's
[Roles and permissions](architecture/00-registry.md#roles-and-permissions).

**Invitations.** The only way into a Workspace. An `admin` invites an email
address with a role below `owner`; the invitation is emailed as a single-use
link that works for seven days, and only an account with that address can
accept it. An open invitation holds a seat.

**Projects, the example resource.** A named thing a Workspace owns, with a
list, a detail page, settings, archive and restore, and a delete. It exists to
be copied: every house rule a tenant resource needs is in its table, module,
schemas, screens and tests (§6).

**The audit log.** One append-only record per consequential change —
membership, Projects, the plan — written in the same transaction as the change
it records, by a named actor: a User, a service token, or the system itself.

**Service tokens.** A Workspace's API keys, for scripts and integrations: a
secret shown once, stored as a hash, limited to the scopes it was given
(`projects:read`, `projects:write`), with an expiry and immediate revocation.
A token acts as a `member` at most and never reaches anything that manages
people, billing or tokens.

**AI generations**. A Member sends a prompt; the API queues it;
the worker calls the model provider and records the answer and its token
usage. A request never waits on a model (ADR-010).

**AI chat.** A Workspace's conversations with a model. A Member sends a
message; the worker writes the reply — calling the model, running any tool it
asks for with that Member's permissions — and the browser reads it as it is
written, over a stream it can drop and pick up again. A reply can be stopped
and a failed one tried again (ADR-014).

**Billing and plans.** Every Workspace is on a plan, and the plan sets its
limits and features, which the API enforces and the session envelope reports:

| Plan         | Seats     | Active projects | AI generations a month | Chat messages a month | Features                      |
| ------------ | --------- | --------------- | ---------------------- | --------------------- | ----------------------------- |
| `free`       | 3         | 3               | 50                     | 100                   | —                             |
| `pro`        | unlimited | unlimited       | 2,000                  | 5,000                 | `audit_log`, `service_tokens` |
| `enterprise` | unlimited | unlimited       | unlimited              | unlimited             | every feature                 |

The owner buys Pro, monthly or yearly, through Dodo Payments' hosted checkout;
the plan changes only when the provider's webhook says so (ADR-011).
Enterprise is set by hand for a contract.

## 3. The two guarantees

Everything else in the code base is negotiable. These two are not: a change
that makes either conditional is a defect, whatever else it improves, and the
tests that hold them are never skipped or weakened.

### Tenant isolation

> **No request, job or query can read or write another Workspace's rows.**

Every tenant row carries `workspace_id`. Every query against one runs inside a
tenant transaction — opened by `TenantTransactionInterceptor` for a request,
or by `TenantScopes.run` for a job — which sets `app.workspace_id` on the
connection. The API and the worker connect as a runtime role, `acme_runtime`,
that owns no table and cannot bypass PostgreSQL row-level security, and every
tenant table carries the `workspace_isolation` policy, which admits only the
rows of the Workspace the transaction names. Repositories also filter on
`workspace_id` explicitly: the predicate is what the index serves and a
reviewer reads; the policy is the floor under a predicate someone forgot. The
few reads that must cross Workspaces before a scope exists — which Workspace
an id belongs to, a User's memberships, an invitation's token — are fixed
security-definer functions in `acme_private`, and the files allowed to use the
root pool are listed in a lint rule.

The design and the full list of exceptions are
[architecture 02](architecture/02-tenancy-auth-access.md); the decision is
[ADR-005](architecture/decisions/ADR-005-tenant-isolation.md). The suites that
hold it are `apps/api/test/row-level-security.int-spec.ts`,
`test/tenant-transactions.e2e-spec.ts`, `test/flat-routes.e2e-spec.ts` and
`test/role-floors.e2e-spec.ts`.

### The audit log is append-only

> **An audit event, once written, is never changed or removed.**

`AuditService.record(tx, …)` is the only writer, and it writes inside the
transaction of the change it records, so a change and its record commit
together or not at all. The runtime role has no `UPDATE` or `DELETE` on
`audit_events`, and a trigger refuses both from anyone, the owner included —
the one exception being the cascade of the Workspace's own deletion. A payload
carries ids and roles, never an email address or a secret, so an account can
be erased without editing the log. See
[ADR-009](architecture/decisions/ADR-009-append-only-audit-log.md) and
`test/audit-append-only.int-spec.ts`.

## 4. Shape of the system

```
apps/web          Next.js 16 · App Router · React 19 · Tailwind v4 · shadcn/ui on Base UI   :3000
apps/api          NestJS 12 (ESM) · Drizzle · PostgreSQL · BullMQ on PostgreSQL            :4000
packages/shared   Zod schemas, types and constants both apps compile against
packages/ui       the design system: tokens, fonts, components
packages/email    transactional mail templates (React Email) and their renderer
```

Three processes in production — the web server, the API and the worker (the
API's image with another entrypoint) — and one PostgreSQL database, which also
holds the queues: there is no Redis. Slow work — mail, AI calls, billing
webhooks — is always queued, never done on a request. Read
[architecture 01](architecture/01-system-overview.md) next.

## 5. Principles

1. **Isolation is structural.** A tenant boundary a developer has to remember
   is one they will eventually forget, so the database enforces it too.
2. **Names first.** A table, id prefix, route, header, queue, env var or
   problem code is added to the registry before the code uses it, and tests
   read the registry.
3. **Queue everything slow.** Requests return immediately; the worker does the
   rest and survives a deploy.
4. **The API decides; the web shows.** Plan limits, features and permissions
   are computed by the API and read from the session envelope. The web decides
   what to offer, never what is allowed.
5. **One implementation each.** One API client, one formatter, one id helper,
   one list of each enumeration — enforced by lint and CI guards.
6. **Configuration is code.** Env vars are only secrets and per-environment
   infrastructure (ADR-007); everything else is a reviewed constant.
7. **One brand colour, one loud action.** The palette is neutral with a single
   brand colour, and a screen has at most one brand-coloured action (ADR-008).

## 6. Start your product from it

1. **Rename it.** `node scripts/bootstrap.mjs --name "<Product>"` does this
   step and everything up to `pnpm dev` in one command. By hand: right after
   cloning, run `pnpm init:project` (it asks for
   the product name, the package slug and the brand colour; `--dry-run` shows
   the changes). It renames `Acme`, `@acme/*`, the `acme` database roles,
   cookies and token prefix everywhere, moves the local PostgreSQL port to a
   free one from the template's default up, writes the brand colour for both
   themes with a readable foreground, creates the local env files,
   reinstalls and formats. Then
   follow the root `README.md` to run it.
2. **Add your resource.** `pnpm gen:resource --name "<singular>"` writes
   one end to end and registers it everywhere a list is kept: the table and
   its migration (row-level security and the `item_scope` branch included),
   the module, the shared schemas, an end-to-end suite, the id prefix, the
   audit verbs, the permissions and the registry rows; and its screens — a
   list with its empty, loading and error states, an item page by id, and
   create, rename and delete at the API's role floors — with their rows in
   `lib/routes.ts`, the sidebar, the command palette and the gallery
   (`--no-web` leaves the screens out). What it writes is
   small on purpose — a name, its creator, two timestamps; a `viewer` reads
   and a `member` writes — and it passes `pnpm verify` and `pnpm test:e2e`
   as it stands. Grow it from there, with Projects as the model for what a
   full resource carries:

   | Layer    | Copy                                                                                                                                                                                                                                                                                                          |
   | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | Names    | Registry rows first: the Domain table and its id prefix (`ID_PREFIXES`), the web and API routes, the audit verbs (`AUDIT_EVENT`), any permission (the Permission row, which `roles.spec.ts` reads)                                                                                                            |
   | Shared   | `packages/shared/src/schemas/project.ts`: the wire schema, the create and patch bodies, the list query                                                                                                                                                                                                        |
   | Database | `apps/api/src/database/schema/projects.ts`, then `db:generate`; the migration adds `SELECT acme_private.enable_tenant_rls('public.<table>')`, and for id-addressed routes a branch of `acme_private.item_scope`, a row of `ItemKind` (`workspaces.repository.ts`) and of `SCOPING_PARAMS` (`access.guard.ts`) |
   | API      | `apps/api/src/modules/projects/`: module, controller (flat routes, `@Auth`, `@Roles`, `@RouteClass`, `@Idempotent` on the create), service (permission re-check, plan limit, audit event), repository (`tenantDb()`, keyset pages), DTOs; register the module in `app.module.ts`                              |
   | Web      | `apps/web/features/projects/` and `app/(app)/projects/**` (each route with `loading.tsx` and `error.tsx`); the rows in `lib/routes.ts`, `components/app-nav.ts` and `components/shortcuts.ts`; gallery specimens for any new state                                                                            |
   | Tests    | The service's spec, `test/projects.e2e-spec.ts` as the model e2e; the role-floor walk, the flat-route check and the RLS suite pick a new route and table up by themselves, given a body in `role-floors.e2e-spec.ts`                                                                                          |
   | Docs     | A scope file from `docs/scope/_template.md`, the concept page under `apps/web/content/docs/concepts/`                                                                                                                                                                                                         |

   The generator covers the Names, Shared, Database, API and Tests rows for
   its small resource. The Web row, a plan limit, a service-token scope and
   the Docs row are yours to add, by the table. Delete Projects once yours
   works, or keep it if your resource lives inside one.

3. **Seed a new Workspace.** `WorkspacesService.createHome` runs in the
   sign-up transaction; add your product's starting rows there, so a new
   account never lands on an empty product by accident.
4. **Set your plans.** `PLAN_LIMITS` and `PLAN_FEATURES` in
   `packages/shared/src/constants/plans.ts`, and the Pro products in Dodo
   Payments ([architecture 11](architecture/11-billing.md)).
5. **Leave off what you do not need.** Nothing has to be removed to start.
   AI generations and chat, billing and email delivery each switch on with their keys
   in `apps/api/.env` and stay off without them: the API answers
   `409 provider_unavailable`, no provider is called and nothing is charged,
   and mail is written to the log. `pnpm env:status` lists which keys are
   set.

   Taking AI generations or billing out of the source is a larger change
   than its folder suggests, and there is no command for it: beyond its own
   module each is named in about a hundred files — plan limits, permissions,
   the id and route tables, the migration the two share, the docs. To do it,
   delete the module's folders and its registry rows, then follow
   `pnpm verify` and `pnpm test:e2e` until both pass: the type checker and
   the registry tests name every place that is left. Finish with a migration
   that drops its tables and re-creates `item_scope` without its branch.

6. **Add what is optional.** A feature most products want and not all is a
   module a command adds, never code a script removes
   ([ADR-013](architecture/decisions/ADR-013-add-on-modules.md)).
   `pnpm add:module --list` names the modules and `pnpm add:module <name>`
   installs one: its table and migration (row-level security and the
   `item_scope` branch included), its API module, shared schemas, web data
   layer, env keys, registry rows and tests, and its own page under
   `docs/modules/`. `--dry-run` lists the files first, and
   `node scripts/bootstrap.mjs --name "<Product>" --with <module,...>` adds
   modules during setup. `uploads` is the first: files a Workspace owns, sent
   straight to an S3-compatible bucket on a link the API signs, with a plan
   limit on stored megabytes; it answers `409 provider_unavailable` until its
   five `STORAGE_*` keys are set. Installing is one-way: read what it wrote,
   run `pnpm verify` and `pnpm test:e2e`, and commit it as one change. A
   module of your own is a directory under `scripts/templates/modules/` — a
   `module.mjs` manifest and its templates — and `scripts/add-module.test.mjs`
   runs its every edit against the repository.

## 7. Where things live

| I want to…                  | Read                                                                          |
| --------------------------- | ----------------------------------------------------------------------------- |
| know what the template does | `docs/scope/` — one file per area, and the definition of done in 10           |
| know how it is built        | `docs/architecture/` — start at `01-system-overview.md`                       |
| look up a name              | `docs/architecture/00-registry.md`                                            |
| understand a past decision  | `docs/architecture/decisions/`                                                |
| work on the code            | the root `AGENTS.md`, then `apps/api/AGENTS.md` or `apps/web/AGENTS.md`       |
| deploy it                   | `deploy/railway/README.md`, or `deploy/compose/README.md` on your own machine |
