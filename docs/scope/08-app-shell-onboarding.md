# 08 · App shell and onboarding

**Status:** Built · **Architecture:** 05 · **Decisions:** ADR-006, ADR-008

## Goal

Everything around the product's own pages: the frame a signed-in Member works
in, how they move between sections and Workspaces, what they see first after
signing up, and how every page behaves while it loads, when it fails, when it
is empty and when an id does not exist. The product's own screens plug into
this frame and inherit all of it.

## Behaviour

| Feature                               | What the user sees                                                                                                                                                                                                                                                                                                          | Proved by                                                                                        |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| The shell                             | A sidebar with the sections (Dashboard, Projects, AI) and Settings pinned and the account menu at its foot, collapsible and remembered per account, a sheet below 768px; a top bar with the Workspace switcher, search, the theme and the screen's one brand-coloured action, **New project**, and no navigation of its own | `app-shell.test.tsx`, `app-sidebar.test.tsx`, `app-topbar.test.tsx`, `app/(app)/layout.test.tsx` |
| The Workspace switcher                | The active Workspace's name — the location, since there is no breadcrumb — and a menu of every Workspace with the role in each, and "New workspace"; switching remembers the choice across browsers                                                                                                                         | `workspace-switcher.test.tsx`, `remember-workspace.test.tsx`                                     |
| Command palette                       | `⌘K` or `Ctrl+K`, or the search button: go to any page, switch Workspace, open a Project, and the actions "New project", "Generate with AI" and "Invite a member" for the roles that may; pasting an id opens its item; recent picks first                                                                                  | `command-palette.test.tsx`, `palette-commands.test.ts`                                           |
| Keyboard shortcuts                    | `g` then `d`, `p`, `a` or `s` goes to Dashboard, Projects, AI or Settings; `?` lists every shortcut; `D` toggles light and dark; none fires while typing or while a dialog or menu is open                                                                                                                                  | `use-palette-shortcut.test.ts`, `command-palette.test.tsx`                                       |
| Theme with system, light and dark     | The account's theme follows it to every browser from the first paint after sign-in; the marketing pages keep the browser's own                                                                                                                                                                                              | `hooks/use-session.test.tsx`, `app/screens.test.ts`                                              |
| The dashboard                         | `/dashboard`, where sign-in lands: the onboarding card while a step is open, the Workspace in three figures (Members, active Projects, plan), and its newest Projects; each panel fails on its own with a retry                                                                                                             | `dashboard-panels.test.tsx`, `test/onboarding.e2e-spec.ts`                                       |
| Onboarding                            | Three steps — name the Workspace, invite a teammate, create a project — each done from the card and ticked as it becomes true; "Dismiss" hides it for good; a step the role cannot take says whom to ask                                                                                                                    | `onboarding-card*.test.tsx`, `derived-state.test.ts`                                             |
| The verify notice                     | While the address is unconfirmed, one line on every app page — why it matters (inviting needs it) and a button for a new link                                                                                                                                                                                               | `verify-email-notice.test.tsx`                                                                   |
| No Workspace                          | A User who belongs to no Workspace — after deleting the last one they owned — sees one sentence and "Create a workspace", on every app page                                                                                                                                                                                 | `no-workspace.test.tsx`                                                                          |
| Skeletons, error boundaries, 404, 403 | Every page loads behind a skeleton of its final shape; a failure shows what failed, a reference and a retry; an unknown id is a 404 inside the shell; a `403` names the role needed and whom to ask                                                                                                                         | `app/route-boundaries.test.tsx`, `app/(app)/unknown-id.test.tsx`, `route-error.test.tsx`         |
| Empty states and the gallery          | Every list that can be empty says in one sentence what belongs there and offers one action; every such state, skeleton and failure is shown in `/design-system`                                                                                                                                                             | `app/empty-states.test.tsx`, `app/design-system/patterns.test.tsx`                               |

## API

The shell reads `GET /auth/me` (the session envelope) once per page load and
writes preferences with `PATCH /auth/me/preferences`: `theme`,
`sidebar_collapsed`, `last_workspace_id`, `onboarding_dismissed_at`,
`timezone`. The dashboard reads the Workspace's Members, invitations (for an
admin) and Projects. The onboarding steps are derived from those reads by
`onboardingProgress()` (`@acme/shared/constants/derived-state`) — the API
and the web share the one function — and never stored.

## States

| Thing       | States                                                        | Stored as                                         |
| ----------- | ------------------------------------------------------------- | ------------------------------------------------- |
| Onboarding  | each step open or done; the card shown, complete or dismissed | derived; only `onboarding_dismissed_at` is stored |
| The sidebar | open or collapsed                                             | `sidebar_collapsed`                               |
| Theme       | `system`, `light`, `dark`                                     | `user_preferences.theme`, and the browser's copy  |

The steps: **name the Workspace** is done once the name is anything but the
default "<first name>'s workspace"; **invite a teammate** once the Workspace
has another Member or a pending invitation; **create a project** once it has
a Project, archived or not.

## Roles and plan gates

The shell is the same for every role and plan. What differs is offered, not
allowed: the top bar's **New project** only to a `member` and above; the
palette's "Invite a member" only to an `admin` and above; an onboarding step the
role cannot take shows whom to ask (`whoMay()`), so every Member sees the same
three steps.

## UI

- One content column: the shell owns the page's width and padding; a page
  never adds a wrapper, and cards own their inner spacing.
- One brand-coloured action per screen — in the app, the top bar's
  **New project**; everything else is neutral ink (ADR-008).
- Headings and labels take one line and descriptions at most two at 390, 768
  and 1440px (scope 10 § Copy).
- A skip link to the content, a visible focus everywhere, and every shortcut
  listed in the `?` sheet.

## Loading and error

| Situation                           | What the reader sees                                                                                                                    |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| A page loading                      | its `loading.tsx`: a skeleton at the page's final shape, busy for assistive technology — never a spinner                                |
| A panel loading                     | its own skeleton, at the panel's size, while the rest of the page shows                                                                 |
| A page's read failing               | the route's `error.tsx`: what could not load, the reference to quote to support, and "Try again", which works                           |
| A panel's read failing              | the panel's error in its place, with its reference and a retry; the rest of the page stands                                             |
| A `403` on a page                   | the API's sentence naming the role, and a link to Members naming who can grant it                                                       |
| An unknown, foreign or malformed id | the 404 page inside the shell, with the rail and the top bar intact                                                                     |
| An address no page matches          | the public site's 404, with its header and footer, offering the docs and home                                                           |
| The root layout itself failing      | `global-error.tsx`: the last resort's panel in a document of its own, styled, in the reader's theme, with the reference and "Try again" |
| A write failing                     | the form or dialog keeps what was typed and says what went wrong in place; a control with nowhere to say it shows a toast               |
| Too many requests                   | a toast with the wait, or the form's own sentence where the form says it (sign-in, a password change)                                   |
| The session ending mid-visit        | sign-in, with `next` back to where the reader was                                                                                       |

## Route map

The pages and their groups are the registry's
[Web routes](../architecture/00-registry.md#web-routes) table, row for row with
`ROUTE_TABLE`; every row resolves to exactly one page (`app/route-table.test.tsx`).

## Screen inventory

Every screen, whole — its page, every layout, loading, error and not-found file
above it, and every module it reaches — is held by `app/screens.test.ts` to
two bars: at most one brand-coloured action, and every moment drawn by
`Timestamp`. The screens: the landing page and pricing (marketing, outside the
app's bar), the docs, the five auth pages, the dashboard, the Projects list, a
Project's overview and settings, AI, Settings (general,
members, billing, audit log, service tokens), and the account
(profile, security).

## Tests

- `app/route-boundaries.test.tsx`, `app/route-table.test.tsx`,
  `app/empty-states.test.tsx`, `app/screens.test.ts`,
  `app/(app)/unknown-id.test.tsx`, `app/(app)/layout.test.tsx`.
- `components/*.test.ts(x)`: the shell, the sidebar, the top bar, the
  switcher, the palette and its index, the danger zone, the route error.
- `features/dashboard/**/*.test.tsx`, `hooks/use-session.test.tsx`,
  `test/onboarding.e2e-spec.ts` (the steps against the API's reads).
- The gallery's tests (architecture 05 § The design-system gallery).

## Out of scope

Notifications and an inbox, a product tour, per-page help panels,
customisable navigation, and several Workspaces open side by side in one
browser.
