<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# apps/web

The Acme web app. Read `docs/PROJECT.md` and the repo-root `AGENTS.md`
first; this file only adds what is specific to Next.js. The design behind it
is `docs/architecture/05-web-architecture.md`.

## Rendering

- **Server Components by default.** A file gets `"use client"` only because it
  needs state, an effect, an event handler or a browser API — never because it
  was easier.
- **`"use client"` belongs at the leaves.** Push the directive down to the
  smallest component that needs it. A client boundary high in the tree drags
  everything below it into the browser bundle.
- Pages stay thin: resolve params, read the session, do the page's server
  reads, hand the result to a client container as initial data. Business logic
  lives in the feature folder, not in `page.tsx`.
- The root layout is a Server Component and stays one. Client context goes in
  `app/providers.tsx`.
- `await` `params` and `searchParams` — both are Promises.
- Every route that fetches ships a `loading.tsx` and an `error.tsx` beside it.
  `error.tsx` is a client component and takes `{ error, retry }` — Next 16.3
  passes `retry`; the `unstable_retry` of 16.2 is gone — and renders
  `RouteError` (or the auth card's `AuthRouteError`), whose reference is
  `failureOf(error)`'s. `app/route-boundaries.test.tsx` holds every route to
  both files and every boundary to a working retry.
- A page of several panels streams each behind its own `Suspense`, with a
  skeleton at the panel's final size, and reads it through `readPanel`
  (`lib/panel-read.ts`): a panel that fails shows `ServerPanelError` in its
  place — the reference and a retry — and the rest of the page stands
  (`/dashboard`). Nothing lands above a panel already on screen: a panel the
  envelope cannot say will appear is read before the page paints rather than
  streamed, and the route's `loading.tsx` is then the header alone.

## Data

- **All API access goes through `lib/api.ts`.** No other file builds a URL to
  the API, calls `fetch` against it, or invents an error shape. A non-2xx
  response throws `ApiError`; branch on it with `isApiError(error, "code")`.
  One resource comes back as `{ data }` and a list as
  `{ data, next_cursor, has_more }`: read them with `apiData<T>()`,
  `apiPage<T>()` and — for a screen that must show a whole list —
  `apiAll<T>()`, never by unwrapping by hand. Ids are prefixed (`proj_…`) and
  item routes take one id alone: `/projects/:projectId`,
  `/ai-generations/:generationId`.
- A write architecture 04 § Idempotency names sends `Idempotency-Key`: mint
  it with `newIdempotencyKey()` from `lib/api.ts` when the action is first
  submitted and send the same one when that action is tried again with the
  same body, never one per session. The invite dialog keeps one per address
  and role while it is open (`useInviteRun`); `+ New project` one per body.
- Server Components have no ambient cookie jar. `lib/session.ts` (`server-only`)
  reads the session cookie from `next/headers` and passes it on: `requireSession()`
  is the envelope or a redirect to `/sign-in?next=`, and a page's own read goes
  through `withSession((init) => apiPage(path, { ...init }))`, so a session that
  ended mid-visit lands on sign-in too. The `(app)` layout does not re-render on a
  client-side navigation, so a page never trusts it to have checked.
- Client components under `(app)` read the session with `useSession()` from
  `hooks/use-session.ts`, never by fetching `/auth/me` again; the active Workspace
  is `activeWorkspace()` from `lib/active-workspace.ts` — the last one the User
  chose while they are still a Member of it, else the first.
- Client data goes through React Query. Export `queryOptions(...)` next to the
  feature and a key factory beside it (`projectKeys.list(workspaceId)`) —
  never an inline array key. A mutation updates or invalidates the keys it
  changes, and calls `router.refresh()` when server-rendered data moved.
- `features/<area>/fixtures.ts` is test and gallery input only. The `(app)` and
  `(auth)` pages, the shell, `hooks/`, `lib/` and every feature module but the
  marketing site's and the docs' never import one (`eslint.config.js`, proved by
  `eslint.config.test.ts`; `lint` fails on any warning). A surface with nothing
  to show draws its empty state; it never shows sample data.
- What a screen offers by role comes from `ROLE_FLOOR` and `roleAllows()` in
  `lib/roles.ts` — architecture 02's floors. A control below its floor is left out or
  disabled with the reason; the API refuses the request either way, so this decides
  what is offered, never what is allowed.
- A list from a React Query query picks its state with `listState(query)`
  (`lib/list-state.ts`): a failed query with nothing to show is its error,
  never its empty state. Every list the shell reaches has an `EmptyState` with
  one sentence and one action (`app/empty-states.test.tsx`), with one
  exception that test holds to its reason: an empty Invitations list is left
  out, since the Members toolbar beside it already offers the invite.
- A `403 forbidden` names the role it needs and who can grant it: the API's
  sentence plus `RoleRefusal` (`components/role-refusal.tsx`), whose link
  "Ask an admin or the owner" (`whoMay("manageMembers")`) opens Members, where
  each admin and the owner is listed; and `whoMay()` in `lib/roles.ts` wherever
  a control's floor is above the caller's role, phrased as whom to ask ("Ask an
  admin or the owner to invite people."). A page's own read meets one through
  `withSession`, which carries the sentence to the route's `error.tsx` in the
  error's digest (`carryRefusal`), since Next strips everything else; read a
  server-side refusal through `withSession`, never around it.
- A `429` a form says in place — the sign-in lockout, a password change — opts
  out of the query client's toast with `meta: { skipRateLimitToast: true }` and
  says the wait with `rateLimited()` (`features/auth/form-errors.ts`), so the
  reader is told once.
- A `403 plan_limit_reached` shows inline where the action was refused, as
  `PlanLimitNotice` from `planLimitOf(error)`, naming the limit and the plan that
  lifts it — in a `DangerConfirm`, through its `notice`, never inside the
  `failure` box; a `403 feature_not_available` page shows `PlanFeatureNotice`,
  naming the first plan that has the feature. A count shown against a limit
  reads the envelope's `limits`, never a plan constant. Nothing in `apps/web`
  imports `PLAN_LIMITS`, `PLAN_FEATURES`, `withinLimit` or `hasFeature` — tests
  and fixtures included — but the two files that name plans rather than decide
  anything: the public price list (`features/marketing/**`) and
  `components/plan-feature-notice.tsx` (`eslint.config.js`, proved by
  `eslint.config.test.ts`).
- `process.env` is read in exactly one place, `lib/env.ts`. Everywhere else
  import `env`. A new variable goes in the Zod schema, `.env.example`, the
  registry and the root `turbo.json` `globalEnv`, in the same commit.
- Anything both apps must agree on — the API prefix, header names, error codes,
  domain types and enums — is imported from `@acme/shared`, never retyped. An
  enumeration's values are its shared tuple (`PROJECT_STATE`,
  `INVITATION_STATE.filter(…)` for a subset) and its type the shared one
  (`Plan`, `MemberRole`, `Exclude<ActorType, "system">` for a subset). A moment is
  `Timestamp`'s (`components/timestamp.tsx`, or `useTimestamp` for a sentence that
  phrases it): the User's zone, relative under a day, exact on hover and focus, never a
  `<time>` or a date formatter of a screen's own (`app/screens.test.ts`); it takes
  focus, so a card that links puts its time beside the link, not inside it. A window is the
  same file's too: `WindowRange` for a list's date chip, `useDayRange` for a caption. A figure is
  `@acme/ui/lib/format`'s (`formatCount`, `formatCents`, `formatDecimal`, …) and a short id is
  `displayId()`'s: `scripts/check-shared-helpers.mjs` fails CI on a restated tuple or
  union type, a `toFixed(`, a `toLocaleString(`, an `Intl.NumberFormat` or an id sliced
  by hand (scope 10).
- Paths are named in `lib/routes.ts`. Nothing hand-writes `/sign-in` or decides
  for itself whether a path needs a session. Routes are flat (ADR-006): the
  active Workspace comes from the session provider, never from a path segment;
  item routes are by id, and list routes take query parameters for their views
  and dialogs (`?state=archived`, `?create=1`, `?invite=1`). `ROUTE_TABLE` there
  is the registry's Web routes table row for row, `lib/routes.test.ts` holds it
  to the registry and derives `RESERVED_SLUGS` from it, and
  `app/route-table.test.tsx` holds every row to one page: a new route is a
  registry row, a `ROUTE_TABLE` row and its page in the same change.
- The shell's preferences are written from `hooks/use-session.ts`, never by a
  component calling `PATCH /auth/me/preferences` itself: `useToggleTheme` (the
  theme, which `SessionProvider` applies once as the shell mounts),
  `useSaveRail` (`sidebar_collapsed`), `useSwitchWorkspace`,
  `useRememberWorkspace`, `useDismissOnboarding` and `useSavePreferences`.
- A keyboard shortcut yields to typing, composition and an open overlay:
  check `isShortcutBlocked()` from `@acme/ui/lib/keyboard` first. The
  shell's own live in `components/keyboard-shortcuts.tsx` (`g` chords from
  `GO_CHORDS` in `components/shortcuts.ts`, `?`, `D`) and `command-palette.tsx`
  (`⌘K`); the palette searches only what the shell holds — the envelope, and
  the active Workspace's Projects, fetched when it opens — so typing sends no
  request, and only a pick may write.
- Server-side logging goes through `lib/logger.ts`, which is `server-only`, and nothing
  else writes to the console (`no-console`, `eslint.config.js`).

## UI/UX research and copy

Follow the repo-root [UI work](../../AGENTS.md#ui-work) and
[customer-facing copy](../../AGENTS.md#customer-facing-copy) rules before any
new or changed UI: inspect real products' screens and flow steps for the task
at hand, and record what informed the work. Write for the user's task in plain
language, with one-line headings and labels, descriptions of at most two lines,
and short tooltips. Verify the rendered copy at 390, 768 and 1440px; the copy
review is part of the definition of done (`docs/scope/10-cross-cutting.md`).

## Styling

- **Tokens only.** Every colour, radius, font and type step comes from
  `packages/ui/src/styles/globals.css`: `bg-primary`, `text-muted-foreground`,
  `border-border`, `bg-highlight`, `text-destructive`, `type-h1`, `type-label`,
  `type-metric`, `bg-dots`, `bg-glow`.
- No raw hex, no `rgb()`, no arbitrary colour values, no CSS Modules, no
  styled-components, no inline `style` for anything a token covers. Tailwind's
  own palette (`bg-black/30`, `text-red-500`) is not a token either:
  `gallery.test.ts` fails on a class that names it or a literal colour, on a
  string that is a colour or a colour keyword in a `style` outside a fixture's
  data, and on an arbitrary type size, face, line height, tracking or corner.
- Focus is drawn at full strength, never a faded halo: a bordered control
  draws its `border-ring`, and a filled control — ink `primary` or the brand
  `highlight` — draws `ring-ring` past `ring-offset-2 ring-offset-background`. The ring is
  focus's alone: no other state sets one, since Tailwind sorts `aria-invalid:`
  and `data-*:` after `focus-visible:` and such a ring replaces the focus ring.
  An invalid control marks itself with `aria-invalid:border-destructive`, at
  full strength in both themes, and keeps the focus ring past it (a text
  field's and the select's at `ring-2`); a checked swatch draws an outline.
  `gallery.test.ts` fails on a faded focus mark or invalid outline (under any
  invalid variant, and any `destructive/NN` outline in a class list that draws
  focus), a ring under any other state (anywhere in `apps/web`, in a
  `packages/ui` class list that draws focus), a focus that draws a border and
  no ring, a filled control whose ring touches its fill, and a focus colour
  `CONTRAST_PAIRS` does not measure. Those are checks on class names;
  `field-focus.test.tsx` holds the compiled cascade itself: every primitive
  whose classes name `aria-invalid:`, compiled through the app's Tailwind, is
  whole `destructive` and ringless at rest when invalid, and draws a `ring` of
  at least 2px past it when focused, in both themes.
- Never edit `globals.css` to make one screen work. A missing token is a
  design-system change, discussed and made in `packages/ui`.
- Controls come from `@acme/ui/components/*` — the restyled shadcn
  primitives on Base UI. A missing primitive is added to `packages/ui` and
  themed there, not reimplemented in the app.
- Corners are a hard 2px: `--radius` is `0.125rem` and every `rounded-*` step
  derives from it, so `rounded-lg` reads as square and only `rounded-full` is a
  pill (ADR-008). A softer corner is a token change in `packages/ui`, never an
  arbitrary value on one screen.
- The palette is neutral with one brand colour (ADR-008). Ink `primary` is
  buttons, links and active states, and every page-level primary action. The
  brand `highlight` has one job — the single loudest action on a screen: in the
  app, the top bar's `New project`; on the marketing site, the hero's
  `cta-highlight`. Two brand-coloured actions on one screen is a defect
  (`app/screens.test.ts`).
- Semantic HTML for layout, forms and navigation. Every panel that can fail
  carries `role="alert"`; every async region carries `aria-busy`.
- AI has one icon, `BrainCircuitIcon` from `lucide-react`, wherever it is
  drawn: the sidebar, the palette, the marketing site and the AI page's own
  states. Never sparkles, a sparkling wand or a robot, which say "magic"
  rather than what the feature does (`eslint.config.js`, proved by
  `eslint.config.test.ts`).
- `/design-system` (`app/design-system/`) shows every primitive, token and shared
  pattern. A new one — an empty, loading or error state included — joins the gallery in
  the same change, from its own component fed with fixtures; `gallery.test.ts` fails on a
  `packages/ui` component or a `globals.css` token it does not list, and
  `patterns.test.tsx` on a route boundary, a `Suspense` fallback, an `EmptyState`, a
  panel's failure, any state drawn from a prop's `status` — whatever the word:
  loading, failed, saving, sending, sent (a form's pending label, the sessions
  list, the `/verify` card, an invitation's address still sending) — and a failure
  a view is handed in a prop (a form's `failure` or `serverErrors`, a dialog's
  `removeFailure` inside `actions`) the app draws and the gallery does not show, on a
  `Skeleton` none of those accounts for, and on a `role="alert"` in a component the
  gallery never renders — so a view outside a boundary draws its skeleton behind a
  `status` prop the gallery can set. A colour pair a screen draws joins
  `CONTRAST_PAIRS` in `contrast.ts`, which must pass WCAG 2.2 AA in both themes,
  whatever brand `pnpm init:project` wrote; a pair that fails is a token change in
  `globals.css`.
- A destructive action is a row of `DangerZone` (`components/danger-zone.tsx`)
  stating its consequence in a sentence, and goes through `DangerConfirm` — never
  one click, never a hover-reveal — with `typedName` when it cannot be undone
  (scope 02 § Danger zone rules). A choice the action needs — a transfer's new
  owner — goes in its `children`, and `ready` holds the action back until it is made.

## Tests

- Vitest and Testing Library, jsdom environment, the time zone pinned to UTC
  (`vitest.config.mts`) so a date near midnight reads the same on every machine.
- **Colocated**: `thing.tsx` and `thing.test.tsx` side by side. No `__tests__/`
  directory.
- Test the view components, which are pure and prop-driven, in every state they
  draw; do not test the container's fetching.
- The app-wide meta-tests — `app/route-boundaries.test.tsx`,
  `app/route-table.test.tsx`, `app/empty-states.test.tsx`, `app/screens.test.ts`,
  `app/(app)/unknown-id.test.tsx` and the gallery's — walk every route, list and
  screen, so a new page is held to them with no change there.

## Layout

`app/(app)/layout.tsx` is the session gate and renders the shell,
`ShellFrame` (`components/app-shell.tsx`), which owns page width and outer
padding for every app route — the sidebar, the top bar and one content column.
Do not branch the shell width by route or wrap a page in a narrower centred
container. Cards and panels control their own internal spacing. There is no
breadcrumb: the Workspace switcher in the top bar is the location (ADR-006).
The top bar repeats no navigation: the sidebar holds the sections, and a page
with tabs — a Project, Settings, the account — draws them under its header.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
