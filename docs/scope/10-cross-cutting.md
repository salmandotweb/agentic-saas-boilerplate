# 10 · Cross-cutting

**Status:** Built · **Architecture:** 02, 04, 05, 06, 07, 08, 09 ·
**Decisions:** ADR-005, ADR-007, ADR-008, ADR-009

## Goal

The rules every feature follows, whatever it is: how it keeps tenants apart,
how its writes survive a retry, how it is rate-limited, logged, formatted and
made accessible, how its copy is written — and the definition of done that a
feature meets before it ships.

## Behaviour

| Feature                                         | What holds                                                                                                                                                                                                                                   | Proved by                                                                                                                                   |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Tenant isolation                                | Every tenant row carries `workspace_id` and is read and written only in its Workspace's tenant transaction, as a runtime role row-level security binds; every repository reads `tenantDb()`, except architecture 02's root-pool exceptions   | `test/row-level-security.int-spec.ts`, `common/tenant/repositories.spec.ts`, `test/flat-routes.e2e-spec.ts`, `test/role-floors.e2e-spec.ts` |
| Tenant transactions and enqueue after commit    | A scoped request is one transaction on one connection: a failure anywhere undoes every write and every mail it asked for; a job leaves the process only after its rows commit                                                                | `test/tenant-transactions.e2e-spec.ts`, `test/enqueue-after-commit.int-spec.ts`                                                             |
| Idempotency                                     | Every `POST` that creates something honours `Idempotency-Key`, or is named with the reason it cannot; a retry gets the first answer and nothing happens twice                                                                                | `test/idempotency.e2e-spec.ts`, `idempotent-routes.spec.ts`                                                                                 |
| Rate limits                                     | Public auth routes 30 a minute per address, everything else 300 a minute per session or token; sign-in locks an address after 10 failures in 15 minutes                                                                                      | `test/rate-limits.int-spec.ts`, `test/sign-in.int-spec.ts`                                                                                  |
| Logging, request correlation, health endpoints  | One JSON line per request; every line a request or its jobs write carries its `request_id`, which `X-Request-Id` and every problem body quote; `/api/v1/health` checks the database and the queues and fails, not hangs, when either is down | `test/log-redaction.e2e-spec.ts`, `test/health.e2e-spec.ts`, `lib/logger.test.ts`, `instrumentation.test.ts`                                |
| Observability                                   | No `console` in either app: every line goes through the structured logger with its redaction; nothing logs a secret, a header, a body, a prompt or a payload                                                                                 | the `no-console` lint rule, `test/log-redaction.e2e-spec.ts`                                                                                |
| Identifiers, formatters and shared enumerations | One implementation each: ids shortened by `displayId()` and read by `parseId()`; figures through `@acme/ui/lib/format`; moments through `Timestamp`; every enumeration's values from `@acme/shared/constants`                                | `scripts/check-shared-helpers.mjs` and its test, `app/screens.test.ts`                                                                      |
| A pull request fails on a lint error            | Every workspace lints with `--max-warnings 0`, and CI fails on a `lint` script that would pass an error                                                                                                                                      | `scripts/lint-gate.test.mjs`                                                                                                                |
| The contract stays true                         | The OpenAPI document matches the code; the registry names every route, header, env var and problem code                                                                                                                                      | `openapi:check`, the registry-reading specs (architecture 08)                                                                               |

## Performance

Budgets, set in code (ADR-007):

- A request's tenant transaction times out at its route class's budget: 3 s
  for a public route, 5 s for a list or a read, 10 s for a write, 60 s for a
  Workspace's deletion.
- Every list is keyset paged: 25 rows by default, at most 100; no offset, no
  unbounded list.
- A database pool of ten per process fails a new connection after 5 s rather
  than queueing behind a saturated pool.
- The web gives an API call 15 s; a panel's slow read never holds the rest of
  its page.
- Anything that may take longer than a request should — a mail, a model call,
  a webhook's effect — is a job.

## Reliability

- A write that may be retried takes an `Idempotency-Key` (architecture 04 §
  Idempotency); a job has a natural `jobId` where one exists, and its
  processor converges rather than reacts (architecture 06).
- A job is retried on its queue's ladder (mail five times over about 30 s),
  waits without spending an attempt while a vendor's circuit is open, and
  stays inspectable for days when it fails for good (architecture 06 §
  Failure).
- A vendor that is down fails fast: a circuit per host, and timeouts on every
  call (architecture 07 § Outbound requests).
- A deploy migrates first, under a lock, and moves traffic only to a process
  whose health check answers (architecture 09).

## Security

Architecture 07 is the whole of it; every feature keeps these:

- Take the tenant from the path, never from a body or a query.
- Check the role floor on the route and the permission in the service.
- Answer a missing or foreign item `404`, a malformed id `422`.
- Store secrets as hashes; show a secret once.
- Call out of the process only through `OutboundHttp`, and never inside a
  tenant transaction.
- Log fields, never a header, a body, a URL unscrubbed, a prompt or a secret.

## API

Every route a feature adds:

- is a row of the registry's API routes table, flat after its scoping id
  (ADR-006), with `@Auth()`, `@RouteClass()` and, where the floor is above
  `viewer`, `@Roles()`;
- validates its body and query with the shared Zod schema, strict, and its
  path ids with `ParseIdPipe`;
- answers `{ data }`, a cursor page or `204`, with prefixed ids, and every
  failure as a problem document with a registered `code`;
- honours `Idempotency-Key` on every `POST` that creates something, or is named
  in `idempotent-routes.spec.ts` with the reason it cannot;
- is regenerated into `openapi.json` in the same change.

## UI

Every screen a feature adds:

- uses only the tokens in `packages/ui/src/styles/globals.css` and the
  components of `@acme/ui` — no raw colour, no arbitrary colour value, no
  Tailwind palette class;
- holds at most one brand-coloured action;
- draws every state it can be in — loading, empty, failed, refused, over a
  limit, not found — from the shared components (scope 08 § Loading and
  error);
- offers a control only to the roles whose floor admits it, and says whom to
  ask otherwise; decides nothing by plan;
- shows every new primitive, token, pattern and state in `/design-system`:
  the gallery lists every component `packages/ui` ships and every token
  `globals.css` defines, and its tests fail on one missing.

## Accessibility and UX

- **WCAG 2.2 AA in both themes**: every colour pair the design system draws —
  every token pair in the gallery, each status colour on every surface it
  appears on, and the brand on its own foreground — reaches 4.5:1 for text
  and 3:1 for a mark that carries meaning (`contrast.test.ts`), whatever brand
  `pnpm init:project` wrote.
- **Focus** is always visible, drawn at full strength, never a faded halo,
  and kept on an invalid field apart from its invalid state
  (`gallery.test.ts`, `field-focus.test.tsx`).
- **Keyboard**: everything reachable and operable without a pointer; a skip
  link to the content; shortcuts that yield to typing and to open overlays.
- **Loading is a skeleton, never a spinner**, and a busy region says so
  (`aria-busy`); a failure is announced (`role="alert"`).
- **Reduced motion** is honoured everywhere by one rule in `globals.css`:
  with `prefers-reduced-motion: reduce` nothing slides, fades, pulses or
  spins, whichever component or stylesheet animates it
  (`reduced-motion.test.ts`).
- **Semantic HTML** for layout, forms and navigation; every field has its
  label, and its rule or error is tied to it.
- **Zoom and reflow** keep working: copy is never made to fit by clipping,
  forced no-wrap or smaller type.

## Localisation and formatting

- One language, English, and one number locale, `en-US`, always explicit so a
  server render and its hydration produce the same string.
- **Moments** go through `Timestamp` (`apps/web/components/timestamp.tsx`):
  in the reader's time zone — the account's, else the browser's — relative
  under 24 hours and absolute beyond, with the exact value on hover and focus.
  A date window is `WindowRange`; nothing draws a `<time>` or formats a date
  of its own.
- **Figures** go through `@acme/ui/lib/format` — `formatCount`,
  `formatCents`, `formatPercent`, `formatDecimal`, `formatTokens`,
  `formatDuration` — and an absent value reads `—`, never `NaN`. Money is an
  integer count of cents until it is shown.
- **Ids** are shortened only by `displayId()`.
- `scripts/check-shared-helpers.mjs` fails CI on an `Intl.NumberFormat`,
  `toFixed(` or `toLocaleString(` outside the formatter, on an id sliced by
  hand, and on an enumeration's values restated in `apps/web`.

## Copy

- Write every heading, label, description, button, tooltip, empty state and
  error from the reader's side: what they can do, what happened, what to do
  next. Plain words; no implementation details or internal jargon unless the
  reader needs them to act.
- **Headings and labels take one rendered line; descriptions at most two;**
  a tooltip is one short sentence. One job per piece of copy; longer guidance
  goes to the docs.
- Check the layout at 390, 768 and 1440px at normal text size, and rewrite to
  fit rather than truncating, clipping, forcing no-wrap or shrinking the type.
  What a user writes is not held to these limits.
- A refusal says why and what lifts it: the role to ask, the plan that has it,
  the wait before trying again.

## Definition of done (per feature)

A feature is done when every item holds:

1. **Tests.** A unit test for each rule in a pure function; an integration or
   e2e test for each query and flow, against the real database; the web's views
   tested in every state they draw. The meta-tests pass with the feature in
   them (a new route is walked by `role-floors`, a new page by the route and
   boundary checks), and nothing that holds the two guarantees — tenant
   isolation and the append-only audit log — is skipped or weakened.
2. **States.** Loading, empty and error states exist for every screen and list
   — a skeleton at the final shape, an `EmptyState` with one sentence and one
   action, a failure with its reference and a retry — along with the refused
   and over-the-limit states where they apply.
3. **Role floors.** Every route declares its floor, the service re-checks the
   permission, the web offers each control only at its floor (`ROLE_FLOOR`),
   and a new permission is in `ROLE_PERMISSIONS` and the registry's Permission
   row.
4. **Registry updated.** Every new table, id prefix, route, header, queue, job,
   env var, enumeration and problem code is in
   [the registry](../architecture/00-registry.md), added first; a tenant table
   has its row-level security policy in its migration.
5. **Docs updated.** The area's scope file (its Behaviour table, with the test
   that proves each row), the architecture file it touches, a decision record
   for a decision that is expensive to reverse, `openapi.json` regenerated, and
   the public docs' concept page where users need one.
6. **Copy rules.** Every piece of customer-facing copy follows § Copy, checked
   in the rendered layout at 390, 768 and 1440px.
7. **The gallery.** Every new primitive, token, pattern and state is shown in
   `/design-system`, from its own component fed with fixtures, and its colour
   pairs pass the contrast check in both themes.
8. **The house rules.** Env vars only for secrets and infrastructure (ADR-007);
   slow work queued after the commit; outbound calls through `OutboundHttp`;
   one implementation each; a consequential change written to the audit log in
   its own transaction.
9. **CI is green**: format, the guards, lint with no warnings, typecheck, unit
   tests, the OpenAPI contract, the build, the e2e suites and both images.

## Tests

The suites named in the Behaviour table, and architecture 08's meta-tests
and guards, which hold every feature to these rules without a change of
their own.

## Out of scope

A second language, right-to-left layouts, metrics and tracing (architecture
09 § Observability), a status page, and a public API changelog.
