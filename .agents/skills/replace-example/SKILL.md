---
name: replace-example
description: Put the product's own resource where the example Projects sits (the top bar, onboarding, the dashboard, search) and take Projects off the screens. Use after gen:resource when the product is not about projects.
---

# Replace the example: lead with your resource

Projects is the template's example of something a Workspace owns.
`pnpm gen:resource` puts yours beside it: a table, an API, screens, a sidebar
row and a palette entry. The product still _leads_ with Projects in the places
below. Move each one to your resource, `<Thing>` here, whose screens are under
`apps/web/features/<things>/`.

Do section 1 as soon as the resource exists, sections 2 and 3 once it carries
real fields, and section 4 last. Run `pnpm verify:fast` after each section.

## 1. Lead with it

- **The sidebar.** `apps/web/components/app-nav.ts`: move your row above
  Projects and give it an icon of its own.
- **The top bar's one highlighted action.** `ShellPrimaryAction` in
  `apps/web/components/app-shell.tsx` renders `NewProject`. Render your
  `New<Thing>` there with `variant="highlight"`, behind
  `roleAllows(workspace.role, "edit<Things>")`. One control on a screen is
  highlighted and no more: `apps/web/app/screens.test.ts` fails on two.
- **The keyboard.** `GO_CHORDS` in `apps/web/components/shortcuts.ts`: a
  row for yours, on a letter no other row uses.
- **Create and find from anywhere.** `apps/web/components/palette-commands.ts`
  holds the `new-project` action and the group that finds a Project by name;
  `apps/web/components/command-palette.tsx` runs them. Give yours the same
  two, reading names from the options your `use-<things>` hook exports.
- **Onboarding's third step.** `ONBOARDING_STEP` and `onboardingProgress` in
  `packages/shared/src/constants/derived-state.ts` count Projects. The card
  is `apps/web/features/dashboard/components/onboarding-card.tsx` with
  `onboarding-card-view.tsx`, and its facts come from
  `apps/web/features/dashboard/read.ts`. Name the step for yours, count
  yours, then `pnpm --filter @acme/shared build`.
- **The dashboard.** `apps/web/features/dashboard/components/dashboard-panels.tsx`
  shows how many are active and `recent-projects.tsx` the latest ones. Point
  both reads in `apps/web/features/dashboard/read.ts` at your list.
- **The browser test.** `apps/smoke/src/new-user.spec.ts` has a new user
  create a first Project. Have them create a first `<Thing>`.

## 2. Say it in the product's words

These sentences name projects. Rewrite each for what a Workspace owns now,
under the copy rules in the root `AGENTS.md`:

- role descriptions in `apps/web/lib/roles.ts`
- `apps/web/features/settings/components/new-workspace-dialog.tsx` and
  `workspace-danger-zone.tsx`
- the example question in `apps/web/features/chat/components/chat-composer.tsx`
- the public site, `apps/web/features/marketing/content.ts`, and the guides
  `apps/web/content/docs/quickstart.mdx` and `using-the-api.mdx`
- the sample Workspace, `apps/api/src/database/demo-seed.config.ts`, which
  `demo-seed.service.ts` creates

## 3. Decide what Projects still does

Each of these is a product decision. Take it or leave it, on purpose.

- **A plan limit.** `projects` in `PLAN_LIMITS`
  (`packages/shared/src/constants/plans.ts`) caps active Projects on the
  free plan. A limit on yours is a key there, an `assertWithinPlan` call in
  your service's create as `apps/api/src/modules/projects/projects.service.ts`
  has, its words in `apps/web/components/plan-limit-notice.tsx`, and its row
  in the registry. Without one, yours is unlimited on every plan.
- **Service tokens.** `SERVICE_TOKEN_SCOPE` in
  `packages/shared/src/constants/service-tokens.ts` lets a token read and
  write Projects only. To let one act on yours: a scope pair there, `"token"`
  in the route's `@Auth(...)` with its `@TokenScope(...)` as
  `apps/api/src/modules/projects/projects.controller.ts` has, and the labels
  in `apps/web/features/settings/components/service-tokens-settings.tsx`.
- **The chat tool.** `apps/api/src/modules/chat/tools/list-projects.tool.ts`
  lets a reply list the Workspace's Projects; `CHAT_TOOL_CLASSES` in
  `apps/api/src/modules/chat/chat-worker.module.ts` registers it. Write the
  same for yours, reading through your repository inside the job's scope.

## 4. Take Projects off the screens

When nothing above points at it, remove its rows from `APP_NAV`, `GO_CHORDS`
and the palette. Its pages go in one change: the folder
`apps/web/app/(app)/projects/`, its `ROUTE_TABLE` rows in
`apps/web/lib/routes.ts` and the registry's Web routes rows, which
`apps/web/lib/routes.test.ts` and `apps/web/app/route-table.test.tsx` hold
together.

Keep the API module and `apps/web/features/projects/` until yours has what
they show: they are the worked example the generator's files were cut from,
and the suites that hold the two guarantees use Projects as their tenant
resource (`apps/api/test/row-level-security.int-spec.ts`,
`tenant-transactions.e2e-spec.ts`, `flat-routes.e2e-spec.ts`,
`idempotency.e2e-spec.ts`, `role-floors.e2e-spec.ts` and the audit suites).
Deleting the module is a change of its own: move those suites to your
resource first, one at a time, and never by loosening one.
