---
name: new-resource
description: Add a new tenant resource (a table a Workspace owns, with its API, schemas, screens and tests). Use when a feature needs a new kind of thing stored per Workspace.
---

# New tenant resource

1. **Generate it.** `pnpm gen:resource --name "<singular>"` (`--dry-run`
   lists the files; `--plural` and `--prefix` when the defaults are wrong).
   It writes the table, the migration with row-level security and the
   `item_scope` branch, the API module, the shared schemas, an end-to-end
   suite, and registers the id prefix, audit events, permissions and routes
   in the code and in `docs/architecture/00-registry.md`. It writes the
   screens too, with Projects as the model: the list at `/<names>` with its
   empty, loading and error states, the item page at `/<names>/:<name>Id`,
   create, rename and delete for `member` and above, the rows in
   `lib/routes.ts`, the sidebar and the command palette, their tests, and a
   gallery section of every state. `--no-web` leaves the screens out, for a
   resource only the API serves.
2. **Apply the migration.** Read the SQL under `apps/api/drizzle/`, then
   `pnpm db:migrate`.
3. **Add its fields**, each in one change across five places:
   - the column in `apps/api/src/database/schema/<names>.ts`, then
     `pnpm --filter api db:generate --name <change>` and `pnpm db:migrate`;
   - the wire field in `packages/shared/src/schemas/<name>.ts`, and its test;
   - the DTO in `apps/api/src/modules/<names>/dto/<name>.dto.ts`;
   - the service and repository, where the rule about it lives;
   - its screens: `apps/web/features/<names>/<name>-form.ts` (the fields a
     form edits), the dialog and the settings form that show them, the
     details and the list card, and `fixtures.ts`.
     Then `pnpm --filter @acme/shared build` and `pnpm --filter api openapi`.
4. **Decide its rules.** A `viewer` reads and a `member` writes by default.
   Change the floors in the controller (`@Roles`), the permissions in
   `apps/api/src/modules/workspaces/core/roles.ts`, the registry's
   Permission row and the web's `ROLE_FLOOR` (`apps/web/lib/roles.ts`,
   `edit<Names>`) together. A plan limit goes through
   `WorkspacesService.assertWithinPlan`; a service-token scope through
   `@TokenScope`. Projects shows both.
5. **Make its screens the product's.** They are generated under
   `apps/web/features/<names>/` and `apps/web/app/(app)/<names>/`. Give the
   section its own icon in `components/app-nav.ts`, write the copy in the
   customer's words, point the empty list's guide link at a concept page of
   its own (`apps/web/content/docs/concepts/`), and show every state you add
   in its gallery section (`app/design-system/sections/<names>.tsx`). Read
   the root `AGENTS.md` § UI work first. With `--no-web`, build them by
   hand with Projects as the model.
6. **Prove it.** `pnpm verify:fast`, then `pnpm test:e2e`: the new suite, the
   row-level-security suite and the role walk all cover the new table.

Never scope a query by a body or query parameter, and never read the table
outside `tenantDb()`.

## When it grows past what was generated

- **A field that points at another tenant table.** Make the foreign key the
  pair: `(workspace_id, <other>_id)` to the other table's
  `(workspace_id, id)`. Every generated table has the unique index on that
  pair (`<names>_workspace_id_id_key`) for exactly this. A key on the id
  alone lets a row point into another Workspace.
  `apps/api/src/database/schema/messages.ts` is the model.
- **Something other than `name`.** The generated resource has one field,
  `name`, and it is what a person calls the item: the list, the item page's
  heading, the delete confirmation that asks for it, the fixtures, the
  end-to-end suite and the role walk all use it. Keep it when the resource
  has such a thing. When it does not, change it in the five places of step 3
  and in `apps/api/test/<names>.e2e-spec.ts`, the resource's entries in
  `BODIES` (`apps/api/test/role-floors.e2e-spec.ts`) and the danger zone's
  typed confirmation.
- **A route beyond the generated five.** A change of state the fields cannot
  say is a `POST` to a verb under the item (architecture 04 § Routes); a
  state the item can be in is a field, as a Project's `archived` is. Give it
  its `@Roles` floor, then a valid body in `BODIES` in
  `apps/api/test/role-floors.e2e-spec.ts` (the walk names a route that takes
  a body and has none there) and a row in `OUTCOMES` when a rule of the
  domain, not the floor, answers a role the floor admits. Add its row to the
  registry's routes, then `pnpm --filter api openapi`. A path id under a new
  name also goes in `SCOPING_PARAMS` (`apps/api/src/common/auth/access.guard.ts`)
  and in the walk's `PARAMS`.
- **An audit event beyond created and deleted.** A rename is not recorded by
  default, as a Project's is not; record what the product must be able to
  answer for later. Each new event goes in six places, in one change:
  1. `AUDIT_EVENT` in `packages/shared/src/constants/enums.ts`, and the list
     its test holds;
  2. the service's `record` union and the call, inside the change's own
     transaction, with ids and roles only in the payload;
  3. `PAYLOAD_IDS` in `apps/api/src/modules/audit/dto/audit-event.dto.ts`
     when the payload carries an id under a new key;
  4. its label and sentence in `apps/web/features/audit-log/describe-event.ts`;
  5. its meaning in `apps/web/features/docs/reference-tables.tsx`;
  6. the registry's `AUDIT_EVENT` row.
