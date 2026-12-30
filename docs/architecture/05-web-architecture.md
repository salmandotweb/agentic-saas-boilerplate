# 05 · Web architecture

**Scope refs:** 01, 02, 03, 08, 09, 10 · **Decisions:** ADR-006, ADR-008

How `apps/web` is put together: its route groups, the session gate, how it
reads and writes data, how a feature is laid out, how every state is drawn,
and the gallery that keeps the design system honest. Next.js 16 App Router,
React 19, Tailwind v4 and the `@acme/ui` components; the rules an agent
follows day to day are `apps/web/AGENTS.md`.

## Route groups

| Group         | Paths                                                              | Layout                                          |
| ------------- | ------------------------------------------------------------------ | ----------------------------------------------- |
| `(marketing)` | `/`, `/pricing`, `/docs/:slug*`, `/terms`, `/privacy`              | the public header and footer; no session        |
| `(auth)`      | `/sign-in`, `/sign-up`, `/verify`, `/reset`, `/invite/:token`      | one centred card each; public                   |
| `(app)`       | `/dashboard`, `/projects/**`, `/ai`, `/settings/**`, `/account/**` | the session gate and the shell                  |
| —             | `/design-system`                                                   | outside every group; `notFound()` in production |

Every page is a row of `ROUTE_TABLE` in `lib/routes.ts`, which is the
registry's [Web routes](00-registry.md#web-routes) table row for row:
`lib/routes.test.ts` holds the two to each other and derives
`RESERVED_SLUGS` (`@acme/shared/constants/slugs`) from the first segments, and
`app/route-table.test.tsx` holds every row to exactly one page under `app/`.
A new page is a registry row and a `ROUTE_TABLE` row in the same change.
Nothing else hand-writes a path: `lib/routes.ts` names every one, with
builders such as `projectPath(id)`, `signInUrl(next)` and `auditLogPath({…})`.

Routes are flat (ADR-006): the active Workspace comes from the session, never
from a path segment, and an item page is addressed by its id alone —
`/projects/:projectId`. The web host also answers `/api/v1/*` when
`API_INTERNAL_URL` is set, a rewrite to the API (`next.config.ts`), which is
why `api` is a reserved slug.

## Rendering

- **Server Components by default.** A file is `"use client"` only because it
  needs state, an effect, an event handler or a browser API, and the directive
  sits on the smallest component that does: a client boundary high in the tree
  drags everything under it into the bundle.
- **Pages stay thin**: resolve the params, read the session, make the page's
  server reads, and hand the result to a client container as initial data.
  The logic is the feature's (below), not `page.tsx`'s.
- The root layout is a Server Component; client-wide context — `next-themes`,
  React Query, the tooltip provider — is `app/providers.tsx`.
- `params` and `searchParams` are Promises and are awaited.
- **Every route that fetches ships a `loading.tsx` and an `error.tsx`.** The
  skeleton is at the page's final shape, never a spinner. `error.tsx` is a
  client component taking `{ error, retry }` (Next 16.3 passes `retry`) and
  renders `RouteError` — or `AuthRouteError` on an auth card — which shows the
  failure's reference and a working retry.
- **A page of several panels streams each behind its own `Suspense`**, reads it
  through `readPanel()` (`lib/panel-read.ts`), and a panel that fails shows
  `ServerPanelError` in its place — its reference and a retry — while the rest
  of the page stands (`/dashboard`). Nothing lands above a panel already on
  screen: a panel whose appearance the page cannot predict is read before the
  page paints, not streamed.

## The session

The API owns the session; the web only carries its cookie.

1. **`proxy.ts`, the cheap check.** An app path (`isAppPath()`) requested with
   no `acme_session` cookie is redirected to `/sign-in?next=<path>`, so a
   signed-out visitor never sees a shell. A cookie proves nothing, so a request
   carrying one passes, with its path recorded in `x-pathname` for the layout.
2. **The `(app)` layout, the real gate.** `requireSession()` (`lib/session.ts`,
   `server-only`) reads `GET /auth/me` with the cookie, and a session the API
   no longer accepts goes to sign-in with `next` and the reason
   (`sessionEndedUrl`, `lib/session-ended.ts`), as a `401` on a client request
   does from `lib/query-client.ts`. The envelope feeds the shell
   through `SessionProvider`.
3. **Each page checks again.** A layout does not re-render on a client-side
   navigation and renders in parallel with its page, so a page never trusts it
   to have checked: its reads go through `withSession((init) => …)`, which
   forwards the cookie, sends a session that ended mid-visit to sign-in, and
   carries a `403`'s sentence to the route's `error.tsx` in the error's digest
   (`carryRefusal`), since Next strips everything else. `readSession()` is
   memoised per request, so the layout and the page share one `/auth/me`.

Client components read the envelope with `useSession()`
(`hooks/use-session.ts`) and never fetch `/auth/me` again; a change that moves
it — a Workspace switch, an accepted invitation, a verified address —
refreshes the route and the layout reads it afresh. The **active Workspace** is
`activeWorkspace(envelope)` (`lib/active-workspace.ts`): the User's
`last_workspace_id` while they are still a Member of it, else the first
Workspace listed; `null` only for a User who belongs to none, whose pages say
so and offer to create one. The shell's preferences are written from
`hooks/use-session.ts` alone — `useSwitchWorkspace`, `useRememberWorkspace`,
`useToggleTheme`, `useSaveRail`, `useDismissOnboarding`,
`useSavePreferences` — never by a component calling
`PATCH /auth/me/preferences` itself.

The auth pages send a signed-in visitor on (`hasLiveSession()`, then
`nextOrHome(next)`); `next` is only ever a path on this origin
(`safeNextPath()`), because an open redirect turns a sign-in page into a
phishing hop.

## Data

- **One door to the API: `lib/api.ts`.** `api<T>(path, init)` builds the URL
  from the shared `API_BASE_PATH` — `API_INTERNAL_URL` on the server when set,
  `NEXT_PUBLIC_API_URL` in the browser — sends the cookie
  (`credentials: "include"`) and `X-Requested-With: acme-web` on every request, bounds it at
  15 seconds, and turns any non-2xx into an `ApiError` carrying the problem's
  `code`, `detail`, `request_id`, field `errors`, `Retry-After` and extension
  members. `apiData<T>()` unwraps `{ data }`, `apiPage<T>()` reads one cursor
  page, and `apiAll<T>()` follows `next_cursor` for a screen that must show a
  whole list (up to 20 pages). Nothing else builds an API URL or calls
  `fetch` against it.
- **Branch on the code**: `isApiError(error, "plan_limit_reached")`, never on
  the status or the text; `planLimitOf(error)` reads a limit refusal's
  members.
- **Writes that create send an `Idempotency-Key`**, minted with
  `newIdempotencyKey()` when the action is first submitted and sent again when
  that action is retried with the same body — never one key per session. The
  invite dialog keeps one per address and role while it is open
  (`useInviteRun`); `+ New project` one per body (architecture 04 §
  Idempotency).
- **Client data goes through React Query.** Each feature exports
  `queryOptions(...)` builders beside a key factory (`projectKeys.list(id)`),
  never an inline array key; a mutation updates or invalidates the keys it
  changes, and calls `router.refresh()` when server-rendered data moved. The
  client (`lib/query-client.ts`) keeps data 30 seconds, does not refetch on
  focus, retries a failed query once and only a `5xx`, sends an
  `unauthenticated` answer to sign-in and toasts a `429` — each opt-out per
  query with `meta: { skipAuthRedirect: true }` or
  `meta: { skipRateLimitToast: true }` where the form says it in place.
- **Server reads** live in the feature's `read.ts` (`server-only`), memoised
  with React's `cache` where a page and its layout share them
  (`readProject`).
- `process.env` is read in exactly one file, `lib/env.ts` (the Zod-validated
  `env`); a `NEXT_PUBLIC_*` value is inlined at build time.

## Feature folders

A feature is a folder under `features/<area>/`:

| File or folder | Holds                                                                                            |
| -------------- | ------------------------------------------------------------------------------------------------ |
| `components/`  | views — pure, prop-driven, the only thing tests render — and the containers that feed them       |
| `hooks/`       | the feature's queries and mutations (`use-projects.ts`: key factory, `queryOptions`, mutations)  |
| `read.ts`      | its server-only reads, through `withSession`                                                     |
| pure modules   | the rules the feature applies in the browser, each with its test (`project-form.ts`, `seats.ts`) |
| `fixtures.ts`  | sample data for tests and the gallery **only**                                                   |

Cross-feature components are `components/` (the shell, `RouteError`,
`DangerZone`, `Timestamp`, `SettingsSection`…), app-wide hooks `hooks/`, and
the infrastructure `lib/`. A fixture never reaches a product file: the `(app)`
and `(auth)` pages, the shell, `hooks/`, `lib/` and every feature but the
marketing site's and the docs' are refused a `fixtures` import by lint
(`eslint.config.js`, proved by `eslint.config.test.ts`), so sample data can
never be rendered to a signed-in Member. A surface with no data shows its empty
state, never a stand-in.

## States

Every screen draws every state it can be in, from components the gallery
shows:

| State           | Drawn by                                                                                                                                                                                                          |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading         | the route's `loading.tsx` or the panel's `Suspense` skeleton, at the final shape; `aria-busy` on the region                                                                                                       |
| Empty           | `EmptyState`: one sentence on what belongs there and one action — never "No data", never a blank panel                                                                                                            |
| Failed          | `RouteError` for a route, `PanelError` / `ServerPanelError` for a panel: what failed, its reference, a retry; `role="alert"`                                                                                      |
| Refused         | `RoleRefusal`: the API's sentence naming the role, and whom to ask (`whoMay()`), linking to Members                                                                                                               |
| Over a limit    | `PlanLimitNotice` from `planLimitOf(error)`, naming the limit and the plan that lifts it, inline where the action was refused                                                                                     |
| Not on the plan | `PlanFeatureNotice`, naming the first plan that has the feature                                                                                                                                                   |
| Not found       | `notFound()` → `(app)/not-found.tsx`, inside the shell: an unknown, foreign (`404`) or malformed (`422`) id. An address no page matches → `app/not-found.tsx`: the public site's header and footer around its 404 |

A list from a query picks its state with `listState(query)`
(`lib/list-state.ts`): a failed query with nothing to show is its error, never
its empty state. What a screen offers by role comes from `ROLE_FLOOR` and
`roleAllows()` in `lib/roles.ts`; a control below its floor is left out or
disabled with the reason, and the API refuses the request either way. A count
shown against a limit reads the envelope's `limits`, never a plan constant.

## The shell

`ShellFrame` (`components/app-shell.tsx`) is the `(app)` frame and owns the
page's width and outer padding — pages never add their own wrapper:

- the **sidebar**, collapsible (remembered in `sidebar_collapsed`), a `Sheet`
  below 768px, listing `APP_NAV` (`components/app-nav.ts`) with Settings
  pinned;
- the **top bar**: the Workspace switcher — the location, since there is no
  breadcrumb — the search field, the theme, and the screen's one
  brand-coloured action, `New project`, for a role that may take it. It has
  no navigation of its own: the sidebar holds the sections, and a page with
  tabs (a Project, Settings, the account) draws them under its header;
- the **verify notice** between the top bar and the page while the address is
  unconfirmed;
- the **command palette** (`⌘K` / `Ctrl+K`, `components/command-palette.tsx`):
  pages, Workspaces, the active Workspace's Projects and actions, searched
  locally — the Projects come from the Projects query, fetched when the palette
  opens — so typing never sends a request; a pasted prefixed id opens its item;
  recent picks are kept per User and Workspace under
  `acme:palette:v1:<user>:<workspace>` in `localStorage`, a convenience only;
- the **keyboard shortcuts** (`components/keyboard-shortcuts.tsx`): `g` then a
  key goes to a section (`GO_CHORDS`), `?` opens the shortcut sheet, `D`
  toggles the theme. Every shortcut yields to typing, composition, a modifier
  and an open overlay (`isShortcutBlocked()` from `@acme/ui/lib/keyboard`).

## Theming

The theme is a class on `<html>` (`next-themes`): `system`, `light` or `dark`.
The account's stored choice (`user_preferences.theme`) is applied once as the
shell mounts, and `next-themes` keeps a local copy so later loads paint in it
from the first frame; the marketing pages have no session and keep the local
preference alone. Every colour is a token in
`packages/ui/src/styles/globals.css`, and `.dark` redefines every one of them,
including the brand's dark shade (ADR-008). Nothing in `apps/web` names a
colour: the gallery's tests fail on a raw hex, an arbitrary colour or
Tailwind's own palette.

The favicon, the home-screen icon and the image a shared link shows
(`app/icon.tsx`, `app/apple-icon.tsx`, `app/opengraph-image.tsx`) are pictures
drawn at build time, outside the page and its stylesheet. They name no colour
either: `lib/brand-image.tsx` reads the light theme's tokens from `globals.css`
with the contrast check's own reader, so a palette changed there, or the brand
`init:project` writes, is what they draw. They are light in both themes, since
a picture cannot follow one, and the icon is the mark on an ink tile so it
shows on a light tab strip and a dark one. The share image is set in the image
renderer's own face: it cannot read the variable WOFF2 the design system ships.

## The design-system gallery

`/design-system` (`app/design-system/`) renders every `packages/ui`
component, every token and utility in `globals.css`, and every pattern the
app draws — each route boundary and `Suspense` fallback, each `EmptyState`,
each panel failure, each state a component draws from a prop — from the
real components fed with fixtures. It is a drift detector, and its tests are
what make it one:

| Test                   | Fails on                                                                                            |
| ---------------------- | --------------------------------------------------------------------------------------------------- |
| `gallery.test.ts`      | a component or token not listed; a colour outside the tokens; a faded or missing focus mark         |
| `showcase.test.tsx`    | a listed component that does not render in its section                                              |
| `patterns.test.tsx`    | a boundary, fallback, empty state, failure or `status` state the app draws and the gallery does not |
| `contrast.test.ts`     | a colour pair below WCAG 2.2 AA in either theme, whatever brand `init:project` wrote                |
| `field-focus.test.tsx` | an invalid field whose focus is not drawn apart from its invalid state, compiled through Tailwind   |

It is served in development only.

## Marketing and docs

The marketing pages and the docs are Server Components with no session. The
docs are MDX under `apps/web/content/docs`, listed in reading order by
`DOC_PAGES` (`features/docs/content.ts`); the API reference is rendered from
`apps/api/openapi.json`, so it cannot drift from the API (scope 09). The
public price list is one of the two files allowed to name plans.

The Terms of Service and the Privacy Policy are MDX too, under
`apps/web/content/legal`, drawn by `LegalPage` in the docs' typography: their
`ArticleHeader` for the title and `mdx-components.tsx` for the text. There is
no frontmatter plugin, so a file says what it is with two exports, `status`
and `lastUpdated`;
`features/legal/documents.ts` is the one module that imports the files,
checks both values as it loads and stops the build on any other, and hands
the pages their metadata and the sitemap its published paths. A draft is
`noindex` in its metadata rather than disallowed in `robots.txt`, since a
crawler has to fetch a page to read that it should not index it. The routes
are `LEGAL_ROUTES` in `lib/routes.ts`, public like the rest of the group.

`status` decides everything a visitor meets, so the module is `server-only`
and what leaves it is plain data. `publishedLegalLinks()` returns a
`{ label, href }` for each published page: the site's layout and
`app/not-found.tsx` hand it to the footer through `MarketingFrame`, and the
sign-up and sign-in pages hand it to their cards, where `LegalConsent` draws
one line or, for an empty list, nothing. Sign-in passes the list on only
while the providers query has a button to show (`useOffersProvider`). No
client component imports the module or an `.mdx` file, which the build and
`documents.test.tsx` both hold. `LegalDocumentPage` (`document-page.tsx`)
is apart from the reading module so that a page asking only what is
published does not load the article's view. Vitest compiles `.mdx` with the
same options as `next.config.ts` (`vitest.config.mts`), so a test imports a
page as the app does.

## Logging

Server-side lines go through `lib/logger.ts` (`server-only`): the same JSON
shape the API writes, with the same redaction list plus `set-cookie`.
`instrumentation.ts` logs every server error Next catches as one line with
its digest — the reference `error.tsx` shows the user — and its path through
`scrubUrl`, deduplicated per incident. Nothing else writes to the console
(`no-console`).

## Invariants

1. Every page is a row of `ROUTE_TABLE` and of the registry, and every row
   resolves to one page (`lib/routes.test.ts`, `app/route-table.test.tsx`).
2. An `(app)` route never renders without a live session (`lib/session.test.ts`,
   `app/(app)/layout.test.tsx`, `proxy.test.ts`).
3. Every route that fetches has a `loading.tsx` skeleton and an `error.tsx`
   with a working retry (`app/route-boundaries.test.tsx`).
4. Every list the shell reaches has an empty state with one sentence and one
   action (`app/empty-states.test.tsx`); an unknown id is a 404 inside the
   shell (`app/(app)/unknown-id.test.tsx`).
5. Plan logic lives in the API: no file but the price list and
   `plan-feature-notice.tsx` imports `PLAN_LIMITS`, `PLAN_FEATURES`,
   `withinLimit` or `hasFeature` (`eslint.config.js`, proved by
   `eslint.config.test.ts`; scope 06).
6. Fixtures stay out of product files (the same lint rule and test).
7. A screen holds at most one brand-coloured action, and every moment on it
   goes through `Timestamp` (`app/screens.test.ts`).
8. The gallery shows every component, token and pattern
   (`app/design-system/*.test.*`).

## Open items

- No browser test drives the app end to end: its flows are proved by the
  views' component tests and the API's e2e suites (architecture 08 § Open
  items).
