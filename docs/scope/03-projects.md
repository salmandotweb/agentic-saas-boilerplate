# 03 · Projects

**Status:** Built · **Architecture:** 02, 03, 04, 05 · **Decisions:** ADR-004,
ADR-005, ADR-006, ADR-009

## Goal

A Project is the template's example resource: a named piece of a team's work
that a Workspace owns, with a list, a page, settings, an archive and a delete.
It is deliberately simple, because it exists to be copied — its table, module,
schemas, screens and tests carry every rule a tenant resource must follow
(`PROJECT.md` §6). Replace it with your product's resource, or keep it as the
container your resource lives in.

## Behaviour

| Feature                        | What the user sees                                                                                                                                                                               | Proved by                                                                           |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| Project record, list, settings | `/projects` lists the active Projects, newest first, and the archived ones on their own tab; a Project's page shows its record; its settings edit the name, slug and description                 | `test/projects.e2e-spec.ts`, `project-list.test.tsx`, `project-settings.test.tsx`   |
| Creating a Project             | "New project" (a `member` or above) asks for a name, and optionally a slug and a description; the new Project opens; a retry after a lost answer creates no second one                           | `test/projects.e2e-spec.ts`, `new-project.test.tsx`, `test/idempotency.e2e-spec.ts` |
| Archiving and restoring        | An admin archives a Project out of the way — it leaves the default list and becomes read-only — and restores it, from its settings or its banner                                                 | `test/projects.e2e-spec.ts`, `project-danger-zone.test.tsx`                         |
| Deleting a Project             | An admin deletes it for good, by typing its name; its audit events stay                                                                                                                          | `test/projects.e2e-spec.ts`                                                         |
| Slugs                          | A slug is derived from the name when none is given — "Website refresh" is `website-refresh` — unique in the Workspace, a taken one getting a number; `settings` and `new` are refused when typed | `slug.spec.ts`, `project.test.ts`                                                   |
| Access by service token        | A token with `projects:read` lists and reads Projects; one with `projects:write` also creates and edits them; no token archives, restores or deletes                                             | `test/oauth-and-tokens.e2e-spec.ts`                                                 |

## API

The registry's Project rows
([API routes](../architecture/00-registry.md#api-routes)):

| Route                                    | Answers                                                                                                                         |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `GET /workspaces/:workspaceId/projects`  | a cursor page, newest first; archived Projects only with `?include_archived=true`                                               |
| `POST /workspaces/:workspaceId/projects` | `201`, the Project (`createProjectSchema`); with an `Idempotency-Key`; `403 plan_limit_reached` past the plan's active Projects |
| `GET /projects/:projectId`               | the Project, by its id alone; `404` for an unknown id or one in another Workspace, `422` for a malformed one                    |
| `PATCH /projects/:projectId`             | a merge-patch (`updateProjectSchema`): `name`, `slug`, `description` (`null` clears it), `archived`                             |
| `DELETE /projects/:projectId`            | `204`; session only                                                                                                             |

`archived: true` archives and `archived: false` restores; there is no
`/archive` verb and no state column. A patch that carries `archived` needs an
admin: a `member`'s is `403` whole, and nothing in it changes. An archived
Project's fields are read-only — a patch to them is `409 conflict` unless the
same patch restores it.

## States

| State      | Means                                                | Stored as                                       |
| ---------- | ---------------------------------------------------- | ----------------------------------------------- |
| `active`   | listed by default, editable, counts against the plan | `archived_at` null                              |
| `archived` | on the Archived tab, read-only, not counted          | `archived_at` set (`projectState()` derives it) |

Deleted is gone: the row is removed, and its `project.deleted` event outlives
it.

## Roles and plan gates

| Action                   | Floor    | Permission       |
| ------------------------ | -------- | ---------------- |
| List and read            | `viewer` | `project:read`   |
| Create and edit          | `member` | `project:write`  |
| Archive, restore, delete | `admin`  | `project:manage` |

A service token acts as a `member` within its scopes. Creating a Project and
restoring one each need room under the plan's **active projects** — three on
Free — checked with the Workspace row held so two creates racing for the last
one take turns; archiving one frees its place (scope 06). Every create,
archive, restore and delete writes its audit event (`project.*`, with the
Project's id and name) in the same transaction.

## UI

- **`/projects`**: the page header with "New project" (for `member` and
  above), tabs for Active and Archived (`?state=archived`), and cards with each
  Project's name, description and when it was created or archived. The empty
  state says what a Project is for, with the create action; the archived tab's
  says where archived Projects come from.
- **The create dialog**: the name, an optional slug and description; where
  the plan limits active Projects, the count against the limit shows under the
  title before anything is typed, with the remedy (archive one, or upgrade)
  once none is left; a `plan_limit_reached` refusal is shown inline, naming the
  limit and the plan that lifts it. `/projects?create=1` opens it.
- **`/projects/:projectId`**: the header with the Project's name, state and
  tabs for Overview and Settings; an archived Project shows a banner with
  Restore for an admin. The overview shows the record — and is where your
  resource's panels go.
- **`/projects/:projectId/settings`**: the fields form (read-only while
  archived) and the danger zone — archive or restore, and delete with the
  name typed out.
- An unknown or foreign id is the in-shell 404, never an error page.

## Tests

- API: `test/projects.e2e-spec.ts` (the lifecycle, the limit, the archive
  rules, deleting a Workspace with Projects in it), `test/flat-routes.e2e-spec.ts`,
  `test/role-floors.e2e-spec.ts`, `test/idempotency.e2e-spec.ts`,
  `test/audit.e2e-spec.ts` (the events it writes).
- Web: `features/projects/**/*.test.*`, `app/(app)/projects/page.test.tsx`,
  `app/(app)/unknown-id.test.tsx`.

## Out of scope

Moving a Project between Workspaces, per-Project membership or permissions,
favourites, and search beyond the command palette's.
