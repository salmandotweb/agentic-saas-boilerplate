# 11 · Billing

**Scope refs:** 06 · **Decisions:** ADR-011, ADR-005, ADR-009

Plans, the limits they set, and how a Workspace's plan changes: Dodo Payments
hosts the checkout and the customer portal, and the plan moves only when
Dodo's webhook says so. All of it is built: the plan tables and their
enforcement, the Dodo integration (`apps/api/src/modules/billing`, its
migration `0003_billing_and_ai_generations.sql`) and Settings → Billing
(`apps/web/features/billing`).

## Plans

Every Workspace has one plan, `workspaces.plan` (`PLAN`: `free`, `pro`,
`enterprise`). The plan decides two things, both declared once in
`packages/shared/src/constants/plans.ts`:

| Plan         | `seats` | `projects` | `generationsPerMonth` | `chatMessagesPerMonth` | Features                      | How a Workspace gets it                |
| ------------ | ------- | ---------- | --------------------- | ---------------------- | ----------------------------- | -------------------------------------- |
| `free`       | 3       | 3          | 50                    | 100                    | none                          | every Workspace starts here            |
| `pro`        | —       | —          | 2,000                 | 5,000                  | `audit_log`, `service_tokens` | self-serve checkout, monthly or yearly |
| `enterprise` | —       | —          | —                     | —                      | every feature                 | set by hand for a contract             |

`—` is unlimited (`null`). `seats` counts Members plus open invitations,
`projects` the Projects that are not archived, `generationsPerMonth` the AI
generations and `chatMessagesPerMonth` the chat replies (one per message sent
and per retry, scope 11) started since the first instant of the calendar month
in UTC — the same moment for every Workspace, whatever its Members' zones.
`SELF_SERVE_PLANS` is `["pro"]`: Free needs no payment and Enterprise is a
conversation.

### Enforcement

The API is the only place a plan decides anything:

| Check                   | Where                                                                                  | Refusal                     |
| ----------------------- | -------------------------------------------------------------------------------------- | --------------------------- |
| A seat                  | an invitation, and resending an expired one (`WorkspacesService.assertInvitationRoom`) | `403 plan_limit_reached`    |
| An active Project       | creating a Project, restoring one (`ProjectsService`)                                  | `403 plan_limit_reached`    |
| A generation this month | starting an AI generation (`AiGenerationsService`)                                     | `403 plan_limit_reached`    |
| The audit log           | reading it (`GET …/audit-events`)                                                      | `403 feature_not_available` |
| Service tokens          | creating one                                                                           | `403 feature_not_available` |

A counted limit is checked inside the transaction that writes the new row,
with the Workspace row held first (`assertWithinPlan`), so two writes racing
for the last seat take turns and one is refused. The refusal names the limit
by its `PlanLimits` key, its value, the count it was measured against and the
first plan that lifts it (`upgrade_path`), so the web renders it without
knowing any plan's numbers. A value in `workspaces.plan` outside `PLAN` is a
data fault: it is logged and read as `free`, the lowest, so a fault never
grants more.

A downgrade deletes nothing. A Workspace over a limit keeps what it has and
cannot add more until it is under it again; a token issued before keeps
working until it expires or is revoked; the audit log is still written on
every plan and can be read again after an upgrade.

The web never decides by plan: the session envelope carries each Workspace's
`plan`, `limits` and `features`, computed by the API, and lint refuses a plan
constant in `apps/web` outside the price list and the plan notice
(architecture 05 § Invariants).

## Dodo Payments

Dodo Payments is the merchant of record: it hosts the checkout and the
customer portal, handles tax and invoices, and holds the card details, which
never touch this system. The API owns the credentials and chooses the product;
the browser never supplies a price, a product, a customer or a redirect URL
(ADR-011). Every call to Dodo goes through `OutboundHttp`, never an SDK.

### Configuration

Five env vars, all set or none (registry,
[Environment variables](00-registry.md#environment-variables)):

| Variable                               | Holds                                                              |
| -------------------------------------- | ------------------------------------------------------------------ |
| `DODO_PAYMENTS_API_KEY`                | the API key                                                        |
| `DODO_PAYMENTS_WEBHOOK_SECRET`         | the webhook signing secret, `whsec_…`                              |
| `DODO_PAYMENTS_API_URL`                | `https://test.dodopayments.com` or `https://live.dodopayments.com` |
| `DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID` | the Pro plan's monthly product in that environment                 |
| `DODO_PAYMENTS_PRO_ANNUAL_PRODUCT_ID`  | the Pro plan's yearly product in that environment                  |

`config/env.ts` refuses to boot on some but not all of them, on one product
for both intervals, on a webhook secret that is not base64 (the `whsec_`
prefix is optional), and on an API origin other than those two.
With none of them set, billing is **unconfigured**: `GET …/billing` says
`configured: false`, the billing page says billing is not set up and offers no
checkout, and checkout, the portal and the webhook answer
`409 provider_unavailable`. Every plan limit still applies, so a deployment without
billing runs on Free and on plans set by hand. The tuning — the tolerance, the
return path, the hosted pages' domain — is `billing.config.ts` (ADR-007).
Every suite in `apps/api/test` runs unconfigured, whatever a developer's
`.env` says (`test/setup/worker-database.ts`); `test/billing.e2e-spec.ts`
hands its own client the five variables.

### The client

`DodoPaymentsClient` (`dodo-payments.client.ts`) makes three calls —
`POST /checkouts`, `POST /customers/{id}/customer-portal/session` and
`GET /subscriptions/{id}` — with the key as a bearer, each answer parsed
against the fields billing reads (`dodo-payments.types.ts`) and every id
checked before it enters a path. It never retries: a request retries the
owner's click, and the worker the queue's ladder. A failure is a
`DodoPaymentsError` whose `kind` says whether a later attempt could pass
(`unavailable`: a timeout, a `5xx`, a `408`, a `429`, the host's open
circuit) or not (`rejected`, `invalid_response`), and whose message names the
call, never the key, a body or a link. A hosted page's link is handed on only
when it is `https:` on the provider's own domain, with no credentials or
port.

### Routes

The registry's [API routes](00-registry.md#api-routes):

| Route                                            | Floor    | Does                                                                                   |
| ------------------------------------------------ | -------- | -------------------------------------------------------------------------------------- |
| `GET /workspaces/:workspaceId/billing`           | `viewer` | the plan and the subscription behind it: `billingSchema`                               |
| `POST /workspaces/:workspaceId/billing/checkout` | `owner`  | `{ plan: "pro", interval: "month" \| "year" }` → `201 { url }`, Dodo's hosted checkout |
| `POST /workspaces/:workspaceId/billing/portal`   | `owner`  | `{ url }`, Dodo's customer portal, for a Workspace that has a customer                 |
| `POST /webhooks/dodo`                            | —        | the webhook, authenticated by its signature                                            |

`billingSchema` (`packages/shared/src/schemas/billing.ts`) is `plan`,
`status` (`BILLING_STATUS`: `none`, `pending`, `active`, `on_hold`,
`cancelled`, `failed`, `expired`), `interval` (`month` or `year`, null without
a subscription), `current_period_end` (the renewal, or the end of a cancelled
period), `has_customer` (so the portal can open) and `configured`. A redirect
answer is `billingRedirectSchema`: an `https:` URL on the provider's domain,
since the web assigns it to `window.location`; a link naming any other host is
refused rather than handed on.

### Checkout and the portal

Checkout and the portal are the owner's (`workspace:billing`): an admin sees
the plan but receives no payment link.

1. **Checkout** is refused (`409 conflict`) for a Workspace on Enterprise, one
   already on Pro, and one holding a subscription that may still charge
   (`pending`, `active`, `on_hold`) — a second checkout would bill it twice
   (`checkoutRefusal`). Otherwise the API maps the interval to its product id
   and asks Dodo for a checkout with the Workspace's signed reference as its
   metadata (§ Finding the Workspace), the Workspace's customer when it has
   one, and a return to `/settings/billing?checkout=done&workspace=<ws_ id>`.
2. **The call to Dodo is made after the request's transaction commits** — the
   transaction only reads, and `OutboundHttp` never runs inside a tenant scope
   — in an `afterTenantCommit` callback that runs before the answer is
   written; the routes' `@RequireAfterCommit()` makes a failed call the
   request's failure (`503 upstream_unavailable`) rather than an empty link.
3. **The checkout takes no `Idempotency-Key`** (`idempotent-routes.spec.ts`):
   its answer is made after the transaction, so there is nothing to store; a
   retry opens another checkout, nothing is charged until the owner pays, and
   once a subscription exists a new checkout is refused.
4. **The return proves nothing.** The billing page reads `?checkout=done`
   naming its own Workspace as "finishing" and refreshes the billing state
   until the webhook has been applied (§ Settings → Billing); nothing on a
   request upgrades a plan (ADR-011).
5. **The portal** needs a customer — a Workspace's first checkout makes one
   (`409` before it) — and is where the owner changes the card, reads
   invoices, switches between monthly and yearly or cancels.

### The webhook

`POST /webhooks/dodo` is the source of truth. It is `@SignedWebhook()`: a
`public` route called server to server, which sends no `Origin` and no
browser marker and acts for no caller, so `AccessGuard` applies neither the
CSRF pair nor a credential — the handler authenticates it instead:

1. **Read the raw body.** The signature covers the bytes as sent, so this
   route's body is read raw (`RAW_BODY_ROUTES` in `common/body-parsers.ts`,
   256 KiB) rather than parsed and re-serialised; a larger one is refused
   `413` before a byte of it is verified. The route is under the per-address
   `session` rate limit like any other, far above what Dodo sends; a delivery
   refused `429` is one Dodo retries.
2. **Verify** with Standard Webhooks' scheme: the headers `webhook-id`,
   `webhook-timestamp` and `webhook-signature`; the signed content
   `<webhook-id>.<webhook-timestamp>.<raw body>`; HMAC-SHA256 keyed by the
   base64 secret after the `whsec_` prefix, matched in constant time against
   the `v1,` signatures; and a timestamp within five minutes of now either way,
   so a captured delivery cannot be replayed later. A delivery that fails is
   `401` and stores nothing; an authentic one that is no event is `422`.
3. **Store it once**, in `billing_events` keyed by `webhook-id`, with its
   type, the ids it names and `received_at`, on the root pool
   (`billing-events.repository.ts`, a root-pool exception: no Workspace is
   known yet). A redelivery stores nothing. The payload kept is
   `storedEventPayload`'s — the subscription and the customer the event
   names, as ids, and the Workspace reference in its metadata — never the
   event's copy of the customer (an email address, a name, a billing
   address): the worker reads the subscription from the provider when it
   applies the event, and an account deletion has nothing here to find.
4. **Queue it and answer.** `apply-billing-event` is enqueued once the insert
   has resolved, under a job id derived from the event's. A redelivery of an
   event still waiting looks that job up: one still queued or running is
   left to apply it; one that finished without applying it — failed, say, on
   a subscription Dodo did not know yet — is put back with its attempts
   renewed (`job.retry`), since adding a job under an id the queue still
   keeps does nothing (the PostgreSQL backend's `add_job` is
   `ON CONFLICT DO NOTHING`, and the `billing` queue keeps a failed job
   thirty days); and one the queue does not hold is added. So a
   redelivery repairs a lost enqueue or a job the worker gave up on, and the
   event is still applied once, since applying claims it (§ Applying an
   event). This is the second exemption from the `afterTenantCommit` rule
   (`enqueueStoredEvent`, in `billing-webhook.service.ts` alone;
   architecture 06). The answer is fast, since Dodo waits on it and retries a
   slow one.

### Applying an event

`BillingEventsService.apply`, in the worker (`BillingProcessor`, the
`billing` queue, one at a time):

1. **Read the event** while it waits unapplied; one already applied is done.
2. **Ask Dodo for the subscription as it stands now**, outside every scope, so
   an event delivered late, twice or out of order applies the current state
   rather than the one it carried.
3. **Find the Workspace** (§ Finding the Workspace): the one a reference
   this deployment signed names in the subscription's metadata (or the
   stored event's), else the one already holding the subscription or the
   customer (`acme_private.workspace_for_billing`). None, or one since
   deleted, and the event is settled unassigned.
4. **Decide and write, in that Workspace's tenant scope, in one
   transaction**: take the Workspace row, claim the event (an apply that finds
   it taken writes nothing), decide (`decideBilling`), write the plan and the
   billing columns, and record `workspace.plan_changed` as the `system` when
   the plan moved, its payload `from_plan` and `to_plan` — so a change, its
   audit event and the event's settlement commit together (ADR-009).

Dodo down, slow or rate-limiting retries on the queue's ladder, and its open
circuit waits without spending an attempt; a subscription Dodo refuses, an
answer billing cannot read, or a payload that does not parse is permanent. The
event stays stored either way, and Dodo's next delivery of it puts its job
back (§ The webhook, step 4).

### Finding the Workspace

A checkout carries the Workspace's reference in its metadata, which Dodo
copies onto the subscription and returns with every event: `workspace_id`,
the `ws_` id, and `workspace_sig`, an HMAC-SHA256 of it under a key derived
(HKDF, `info` `acme:billing-workspace:v1`) from each entry of
`APP_ENCRYPTION_KEY` for this purpose alone — `WorkspaceReferences`, on the
key ring the list cursors use (`common/crypto/app-keys.ts`): the first entry
signs, every listed one verifies, and outside production an unset key falls
back to a development one. A `workspace_id` on its own names nothing:
whoever pays sets a checkout's metadata — a static payment link takes it
from its query string — so only a reference whose signature verifies, in
constant time, names a Workspace. Anything else is read as no reference, and
the event reaches only a Workspace that already holds its subscription or
its customer, which only that Workspace's own checkouts put there. A
reference matters until its subscription's first event is applied — the
Workspace then holds both — so a key rotated out need stay listed only as
long as a checkout made under it could still be paid.

### How the plan follows the subscription

`modules/billing/core/billing-state.ts`, whose spec is its table:

| Dodo reports                     | Stored `billing_status` | Pays for Pro | The plan                                                                         |
| -------------------------------- | ----------------------- | ------------ | -------------------------------------------------------------------------------- |
| `active`                         | `active`                | yes          | `pro`                                                                            |
| `past_due`                       | `on_hold`               | yes          | `pro` while Dodo's grace period runs, so the owner sees the payment needs fixing |
| `on_hold`, `paused`              | `on_hold`               | no           | `free` until Dodo reports `active` again                                         |
| `pending`                        | `pending`               | no           | unchanged: not paid yet                                                          |
| `cancelled`, `failed`, `expired` | as reported             | no           | `free`                                                                           |

- An `active` subscription the owner cancelled in the portal is still paid
  until its period ends: it is stored `cancelled` with that end as
  `current_period_end`, and stays Pro until Dodo reports `cancelled`.
- A subscription that is not the Workspace's own becomes its own only when it
  is for Pro — and, while the Workspace holds one that may still charge or a
  Pro still paid for, only once it is paid and only when it is the same
  customer's: a second checkout's `pending` or `failed` cannot take a paid
  Pro away, and no one else's subscription can take the place of the one the
  Workspace pays for, leaving that one charging where the owner's portal no
  longer reaches. A checkout for a Workspace with a customer is always that
  customer's, so this refuses none of the app's own checkouts.
- **Enterprise is never billing's to change**: billing moves no Workspace onto
  it or off it.

### Settings → Billing

`/settings/billing` reads `GET …/billing` on the server and hands it to a
client container (`features/billing/components/billing.tsx`) over a pure view
(`billing-view.tsx`); what it offers is `billing-state.ts`'s, a plain
function of that answer:

- **Every Member** sees the plan and, with a subscription, its status, how
  it is billed and "Renews on" or — cancelled but still paid — "Ends on"
  (`Timestamp`). Anyone but the owner is told who can change it
  (`whoMay("manageBilling")`).
- **The owner on Free**, with no subscription that may still charge, picks
  monthly or yearly — the prices are `proIntervalCopy` in
  `features/marketing/content.ts`, display only, since what is charged is
  Dodo's product — and **Upgrade to Pro** starts the checkout. The button is
  ink (`default`), never `highlight`: the top bar's `New project` is the
  screen's one brand-coloured action (ADR-008).
- **With a customer**, **Manage billing** opens the portal.
- **Unconfigured**, the page says payments aren't set up on this deployment
  and offers neither.
- **Back from its own checkout** (`?checkout=done&workspace=` its `ws_` id,
  `checkoutReturnFor`) on Free, it says the upgrade is finishing, offers no
  second checkout, and asks `GET …/billing` again every 2 seconds for up to a
  minute (`billingConfig` in `billing-state.ts`) — in a hidden tab too, where
  an owner who has just paid often is — until the plan has moved, then drops
  the query and refreshes the route, so the shell's plan and limits follow. A
  subscription that moves to a state that can no longer charge (`failed`,
  `cancelled`, `expired`) ends the wait as well: the query is dropped, and
  the page shows the status and offers Pro again (`checkoutOutcome`). At the
  minute it asks once more, then says the payment is not confirmed yet,
  still offering no second checkout, and asks again whenever the owner comes
  back to the tab (a focus refetch the app's other queries do not have).
- **Back from another Workspace's checkout** — an owner of two who switched
  while paying — it says the checkout was for another workspace and waits
  for nothing; a return that names no Workspace is no return.
- Both actions are React Query mutations that answer a link, read against
  `billingRedirectSchema`, which the browser follows
  (`window.location.assign`); both are held while one is on its way, and a
  failure is the API's sentence under `role="alert"`.

### Data

`workspaces` carries `billing_customer_id` (indexed), `billing_subscription_id`
(unique), `billing_status` (`none` by default), `billing_interval` and
`current_period_end`, written only by the job; `memberships_for` was re-created
with them. `billing_events` holds each delivery: its `webhook-id` as the key,
`type`, `payload` (the ids it names and the Workspace reference, never the
customer's details), `received_at`, `processed_at`, and the `workspace_id` it
was applied to, a nullable reference that becomes `null` if the Workspace is
deleted. It is not a tenant table — an event arrives before its Workspace is
known — so it has no `workspace_isolation` policy, but it is no open door
either: its own policy, `billing_event_scope`, lets the runtime role see an
event only while it is unassigned (between the webhook storing it and the
worker resolving it) or from inside its own Workspace's scope, and assign one
only to the Workspace its transaction names. The webhook's writes and the
worker's lookups go through `billing-events.repository.ts`, a root-pool
exception.

## Invariants

1. A plan limit is checked inside the transaction that writes the row, with
   the Workspace row held (`workspaces/core/plan-limits.spec.ts`;
   `test/invitations.e2e-spec.ts` and `test/projects.e2e-spec.ts` at the
   limit).
2. The web holds no plan logic (the plan-free lint rule).
3. Only a verified webhook changes a plan or a billing column, never a
   request: checkout and the portal only read (`test/billing.e2e-spec.ts`,
   "starts a hosted checkout…"; `dodo-payments.webhook.spec.ts`, which holds
   the signature to the Standard Webhooks reference vector).
4. Each webhook is stored once by its id and applied inside its Workspace's
   tenant scope, from the subscription's current state, with its
   `workspace.plan_changed` in the same transaction, exactly once per plan
   change; a redelivery of one still unapplied runs its job again
   (`test/billing.e2e-spec.ts`, "stores a redelivery once…", "upgrades on
   payment…" and "discards an event whose subscription the provider does not
   know…"; `billing-webhook.service.spec.ts`; `core/billing-state.spec.ts`,
   the state table).
5. The runtime role sees a billing event only while it is unassigned or from
   inside its Workspace's scope, and assigns one only to that Workspace
   (`test/row-level-security.int-spec.ts`, "shows the runtime role a billing
   event…").
6. A subscription reaches a Workspace only by a reference this deployment
   signed, or by the subscription or customer the Workspace already holds;
   and another customer's never takes the place of one the Workspace still
   holds (`workspace-references.spec.ts`; `core/billing-state.spec.ts`;
   `test/billing.e2e-spec.ts`, "attaches no subscription to a Workspace its
   metadata names without this deployment's signature").

## Open items

- Deleting a Workspace, or an account, with an active subscription: the
  subscription should be cancelled at Dodo first, or the owner warned. Not
  designed yet.
- **The reconcile job, the next hardening step**: a scheduled sweep on the
  `billing` queue that re-queues stored events whose job ran out of attempts
  or never ran, for a delivery Dodo does not repeat, and re-reads each live
  subscription from Dodo. Until it exists, a lost event waits for Dodo's next
  delivery of it. It would also settle the one ordering gap: with more than
  one worker replica, two events of one subscription can read Dodo at
  slightly different moments and apply in the other order; the queue runs one
  job at a time per worker.
- Dodo's `past_due` is stored as `on_hold` (with Pro kept), and a
  cancellation scheduled for the period's end as `cancelled` (with Pro kept):
  `BILLING_STATUS` has neither state of its own, and `billingSchema` no
  `cancel_at_period_end`. Adding them is a change to `packages/shared` and a
  migration.
- The checkout's return, `/settings/billing?checkout=done&workspace=<ws_ id>`,
  is spelled in `billing.config.ts` and read by the web page
  (`checkoutReturnFor`); a shared constant would hold the two to each other.
- The Workspace reference is signed per Workspace, not per checkout, and
  does not expire: one read from Dodo's dashboard, a webhook log or
  `billing_events` could be put on another customer's checkout. It cannot
  displace a subscription the Workspace holds (the same-customer rule), but
  it could attach one to a Workspace that holds none — Pro paid for by a
  stranger, whose customer the Workspace's next checkout and portal would
  then use. Binding the reference to one checkout (its id stored, or an
  expiry signed in) would close it.
- Setting `enterprise` is a manual database change with no route or audit
  event; an operator path is not built. The statement is in
  `deploy/railway/README.md` § Setting a plan by hand.
