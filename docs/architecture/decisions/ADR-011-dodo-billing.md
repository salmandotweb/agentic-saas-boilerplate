# ADR-011 · Billing with Dodo Payments; the webhook is the source of truth

**Status:** Accepted · **Date:** 2026-09-28 ·
**Scope refs:** 06 · **Related:** ADR-003, ADR-005, ADR-009

## Context

The template sells one self-serve plan, Pro, monthly or yearly, to customers
anywhere. Selling globally means sales tax and VAT in many jurisdictions,
invoices, refunds and chargebacks — work a small team should not own. The
product must also never grant a paid plan on a signal the customer controls: a
browser returning from checkout with `?success=true` proves nothing, and a
checkout can be abandoned, fail, or be paid after the tab was closed.

## Decision

- **Dodo Payments is the merchant of record.** It hosts the checkout and the
  customer portal, collects tax, issues invoices and holds the card details,
  none of which touch this system.
- **The API owns every credential and chooses every price.** Checkout takes a
  plan and an interval (`{ plan: "pro", interval }`, owner only) and the API
  maps it to a Dodo product id from its environment, with the Workspace's
  `ws_` id in the checkout's metadata, signed, since whoever pays can set
  metadata (architecture 11 § Finding the Workspace); the browser never
  supplies a product, an amount, a customer or a redirect URL. The portal
  link is the owner's too.
- **The webhook is the source of truth.** Only a webhook whose Standard
  Webhooks signature and timestamp verify (`webhook-id`, `webhook-timestamp`,
  `webhook-signature`; HMAC-SHA256 with the `whsec_` secret) changes a plan.
  It is stored once in `billing_events` — its type and the ids it names,
  never the customer's details — keyed by its id, acknowledged, and applied by
  the `billing` queue's `apply-billing-event` job, which reads the
  subscription as Dodo holds it now and, inside the Workspace's tenant scope,
  sets the plan and the billing columns and records `workspace.plan_changed` as
  the `system` actor, in one transaction.
- **A return from checkout changes nothing**: the billing page shows that the
  upgrade is finishing until the webhook has been applied.
- **Billing is optional.** Its five env vars are set together or not at all;
  unconfigured, the billing page says so, checkout, the portal and the
  webhook answer `409 provider_unavailable`, and every plan limit still
  applies.
- **Dodo is called through `OutboundHttp`**, like every vendor, never through
  an SDK; test mode and live mode differ only in `DODO_PAYMENTS_API_URL` and
  the keys.

## Consequences

- No plan is granted without payment, and a lost browser tab loses nothing:
  the webhook arrives either way.
- After a successful checkout the plan changes a few seconds later, not at
  once; the page has to say so.
- The webhook route must be public, fast and dependable: it verifies, stores
  and answers, and does the work in the worker. A redelivery stores nothing
  new — the event's id is its key — but queues the event again while it is
  unapplied, so a job the worker gave up on runs again; events may arrive
  out of order, so applying one must not let an older state undo a newer one.
- The Workspace carries the subscription's state (`billing_status`,
  `billing_interval`, `current_period_end`, the customer and subscription ids),
  written only by the job.
- Deleting a Workspace or an account that still has a subscription needs a
  rule of its own (architecture 11 § Open items).
- Dodo's fees are higher than a payment processor's alone; that is the price of
  not running tax compliance.

## Alternatives considered

- **Stripe Billing** — the most complete platform, but Stripe is not the
  merchant of record by default: global tax registration and filing stay the
  seller's work.
- **Paddle or Lemon Squeezy** — also merchants of record, and either fits the
  same design — hosted pages, a verified webhook as the source of truth — with
  a different client and webhook format; the template was built with Dodo,
  whose billing add-on it inherits.
- **Upgrading on the checkout's return** — instant, and trusts a URL the
  customer can type.
- **Polling the provider for the subscription** — works without a public
  endpoint, but is late, chatty and still needs a webhook for cancellations.

## Revisit when

- The product needs usage-based billing, seats as a price, or invoicing
  enterprise contracts through the same system — then weigh a billing platform
  with metering against extending this one.
