# 06 · Billing and plans

**Status:** Built ·
**Architecture:** 11, 02, 05 · **Decisions:** ADR-011, ADR-009

## Goal

Every Workspace is on a plan that sets what it may hold and which features it
has, and the API enforces it everywhere. An owner upgrades to Pro, monthly or
yearly, through a hosted checkout, and manages the subscription — payment
method, invoices, cancellation — in a hosted portal. The plan changes only
when the payment provider confirms it.

## Behaviour

| Feature                                     | What the user sees                                                                                                                                                                                        | Proved by                                                                                  |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Plan in the session envelope                | Every screen knows the Workspace's plan, limits and features from `GET /auth/me`, computed by the API; a count shown against a limit reads them, and the web holds no plan numbers of its own             | `test/session.e2e-spec.ts`, `features/members/seats.test.ts`, the plan-free lint rule      |
| Seat and Project limits in the domain layer | Past the plan's seats, an invitation is refused; past its active Projects, a create or a restore is refused — each with the limit, the count and the plan that lifts it, shown where the action was taken | `test/invitations.e2e-spec.ts`, `test/projects.e2e-spec.ts`, `plan-limits.spec.ts`         |
| Features by plan                            | The audit log and service tokens are Pro and Enterprise features; on Free their pages name the plan that has them, and the API answers `403 feature_not_available`                                        | `test/audit.e2e-spec.ts`, `test/oauth-and-tokens.e2e-spec.ts`, `app/empty-states.test.tsx` |
| The monthly AI allowance                    | Starting a generation past the month's allowance is refused the same way; the count starts again on the first of the month, UTC                                                                           | scope 07                                                                                   |
| Downgrades keep everything                  | A Workspace over a limit keeps what it has and cannot add more; tokens keep working until they expire; the audit log is still written                                                                     | `test/projects.e2e-spec.ts`                                                                |
| Upgrading to Pro                            | The owner picks monthly or yearly and goes to Dodo's checkout; back in the app, the billing page says the upgrade is finishing until the payment is confirmed, then shows Pro                             | `test/billing.e2e-spec.ts`, `features/billing/components/billing-view.test.tsx`            |
| Managing the subscription                   | The owner opens Dodo's customer portal to change the payment method, see invoices or cancel; the plan follows what the portal changed                                                                     | `test/billing.e2e-spec.ts`, `modules/billing/core/billing-state.spec.ts`                   |
| Billing unconfigured                        | On a deployment without billing keys the billing page says upgrades aren't available yet, offers no checkout and gives the owner the way to reach support; limits still apply                             | `test/billing.e2e-spec.ts`, `test/role-floors.e2e-spec.ts`, `billing-view.test.tsx`        |

## Plans

|                                       | Free    | Pro                           | Enterprise                 |
| ------------------------------------- | ------- | ----------------------------- | -------------------------- |
| Seats (Members + pending invitations) | 3       | unlimited                     | unlimited                  |
| Active Projects                       | 3       | unlimited                     | unlimited                  |
| AI generations a month (UTC)          | 50      | 2,000                         | unlimited                  |
| Audit log                             | —       | yes                           | yes                        |
| Service tokens                        | —       | yes                           | yes                        |
| How                                   | sign-up | self-serve, monthly or yearly | set by hand for a contract |

`PLAN_LIMITS`, `PLAN_FEATURES` and `SELF_SERVE_PLANS` in
`packages/shared/src/constants/plans.ts` are the numbers; change them there
and both apps follow. The prices are Dodo's products, not code.

## API

The registry's billing rows ([API routes](../architecture/00-registry.md#api-routes)):

| Route                                            | Who    | Answers                                                                                                                                                                                                                                       |
| ------------------------------------------------ | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /workspaces/:workspaceId/billing`           | viewer | `billingSchema`: plan, subscription status, interval, current period end, whether a customer exists, whether billing is configured                                                                                                            |
| `POST /workspaces/:workspaceId/billing/checkout` | owner  | `{ plan: "pro", interval: "month" \| "year" }` → `201 { url }`, the hosted checkout; `409 conflict` on Enterprise, on Pro, or while a subscription may still charge; `409 provider_unavailable` unconfigured; `503` when Dodo does not answer |
| `POST /workspaces/:workspaceId/billing/portal`   | owner  | `{ url }`, the customer portal; `409` for a Workspace with no customer yet; `409 provider_unavailable` unconfigured; `503` when Dodo does not answer                                                                                          |
| `POST /webhooks/dodo`                            | Dodo   | a verified webhook (`401` otherwise), stored once and applied by the worker                                                                                                                                                                   |

Plan refusals elsewhere: `403 plan_limit_reached`, whose body names
`limit.key` (`seats`, `projects`, `generationsPerMonth`,
`chatMessagesPerMonth`), `limit.value`,
`current` and `upgrade_path`; and `403 feature_not_available`.

## States

| Thing        | States                                                                                                                     | Stored as                   |
| ------------ | -------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Plan         | `free`, `pro`, `enterprise`                                                                                                | `workspaces.plan`           |
| Subscription | `none` before the first webhook; then `pending`, `active`, `on_hold`, `cancelled`, `failed`, `expired`, as Dodo reports it | `workspaces.billing_status` |

The plan follows the subscription as Dodo reports it now (architecture 11 §
How the plan follows the subscription): `active` is Pro, and so is a renewal
in Dodo's grace period (stored `on_hold`, so the owner sees the payment needs
fixing); a subscription on hold or paused, cancelled, failed or expired is
Free; `pending` changes nothing yet. A subscription cancelled in the portal
stays Pro until its paid period ends. Enterprise is never changed by billing.
Every plan change is a `workspace.plan_changed` audit event by the system.

## Roles and plan gates

- Every Member sees the plan and its limits; the billing page and
  `GET …/billing` are open to every role.
- Only the owner checks out or opens the portal (`workspace:billing`): an
  admin sees the plan but receives no payment link, and the page says who can
  change it.
- A counted limit is checked in the transaction that writes the new row, with
  the Workspace held, so two writes racing for the last seat take turns.

## UI

- **Settings → General** shows the plan and its seat, active-project and
  monthly AI generation limits, labelled as limits.
- **Settings → Billing** (`/settings/billing`): the plan and, with a
  subscription, its status, how it is billed and "Renews on" or "Ends on";
  for the owner on Free, Pro monthly or yearly — the display prices are
  `proIntervalCopy` in `features/marketing/content.ts`; what is charged is
  Dodo's product — and "Upgrade to Pro", in ink, since the top bar's
  `New project` is the screen's one brand-coloured action; with a customer,
  "Manage billing" to the portal, with a line beside it saying that invoices,
  the payment method and cancelling are there; anyone else reads the plan and
  is told to ask the owner. Back from its own checkout (`?checkout=done&workspace=` its
  `ws_` id) the page says "Finishing your upgrade…", offers no second
  checkout, and asks again every 2 seconds — a hidden tab included — for up
  to a minute until the plan moves, then refreshes; a payment that fails
  ends the wait and shows it. Past a minute it says the payment is not
  confirmed yet and checks again whenever the owner comes back to the tab.
  Back from another workspace's checkout, it says so and waits for nothing.
  Without billing configured, it says "Upgrades aren't available yet." and,
  to the owner, "Contact us to change your plan.", never how the product is
  set up. A checkout or portal that did not open says why, announced
  (`role="alert"`). Each of the page's states is a specimen in
  `/design-system` (Billing).
- **Refusals where they happen**: `PlanLimitNotice` inline in the invite and
  create dialogs, never a modal of its own, with `See plans` (Settings →
  Billing) for the owner and whom to ask for anyone else; `PlanFeatureNotice`
  on a page whose feature the plan leaves out, naming the first plan that has
  it.
- **The public pricing page** (scope 09) names the plans from the same
  constants; it is one of the two files allowed to.

## Tests

- API: `workspaces/core/plan-limits.spec.ts` (the upgrade path, the
  refusal's sentence), `test/invitations.e2e-spec.ts` (seats at Free's three),
  `test/projects.e2e-spec.ts` (active Projects, restore), `test/audit.e2e-spec.ts`
  and `test/oauth-and-tokens.e2e-spec.ts` (the features); billing:
  `modules/billing/core/billing-state.spec.ts` (the state table),
  `dodo-payments.webhook.spec.ts` (the signature, against the Standard
  Webhooks reference vector), `dodo-payments.client.spec.ts`,
  `workspace-references.spec.ts` (the checkout's signed Workspace
  reference), `billing-webhook.service.spec.ts` (a redelivery puts back a
  job that did not apply its event), `billing.processor.spec.ts`,
  `config/env.spec.ts` (all five or none), `test/billing.e2e-spec.ts`
  (checkout, portal, the webhook's refusals and redeliveries, upgrades and
  downgrades with their audit events, unsigned Workspace references,
  unconfigured), `test/row-level-security.int-spec.ts`
  (`billing_event_scope`, `workspace_for_billing`) and
  `test/role-floors.e2e-spec.ts` (owner only).
- Shared: `constants/plans.test.ts`, `schemas/billing.test.ts`.
- Web: `features/billing/components/billing-view.test.tsx` (each state the
  billing page draws), `features/billing/components/billing.test.tsx` (the
  wait after a checkout), `features/billing/billing-state.test.ts` (what it
  offers), `features/members/seats.test.ts`, the invite and create dialogs'
  tests, `features/marketing/components/pricing-table.test.tsx`,
  `apps/web/eslint.config.test.ts` (no plan constant in product files).

## Out of scope

Seat-based or usage-based pricing, trials, coupons, taxes shown before
checkout (Dodo computes them), invoices inside the app, Enterprise
self-serve, and changing the plan of a Workspace by any path but the webhook.
