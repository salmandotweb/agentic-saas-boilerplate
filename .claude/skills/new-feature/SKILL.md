---
name: new-feature
description: Build a feature the way this repository expects - scope first, names in the registry, then code, tests and docs. Use for any change that adds behaviour a user can see.
---

# New feature

1. **Scope.** Find the area's file in `docs/scope/`, or start one from
   `docs/scope/_template.md`. Write the behaviour, the roles, the states and
   what is out of scope before any code. `docs/BRIEF.md` says what the
   product is for.
2. **Names first.** Every new name goes into
   `docs/architecture/00-registry.md` before the code uses it: entities and
   id prefixes, routes, permissions, enumerations, queues, env vars, problem
   codes. Several tests read that file.
3. **Design.** Read the architecture file for the area. A choice someone
   could reasonably make differently gets a decision record in
   `docs/architecture/decisions/`.
4. **Data.** A new tenant table starts with the `new-resource` skill. A
   change to one: edit the schema, `pnpm --filter api db:generate --name
<change>`, review the SQL, `pnpm db:migrate`. Never `db:push`.
5. **API.** Validation is one Zod schema in `@acme/shared/schemas`
   (`z.strictObject`), applied with `ZodBodyPipe` or `ZodQueryPipe`. The
   service re-checks the permission and records the audit event in the
   request's transaction. Background work and every AI provider call are
   queued, from an `afterTenantCommit` callback.
6. **Web.** Call the API through `lib/api.ts`, build routes in
   `lib/routes.ts`, style with tokens only. Before a new screen, look at how
   real products handle the task and record what you looked at; show every
   new state in `/design-system`.
7. **Tests.** A spec beside the code, an end-to-end suite in
   `apps/api/test` for anything a route does, a component test for a screen.
8. **Check and record.** `pnpm verify`, `pnpm test:e2e`, and update the
   scope file's status and its "Proved by" column.

Use the `add-env-var` skill for configuration, and the `verify` skill to
pick the right check.
