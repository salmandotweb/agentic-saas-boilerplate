# Product brief

**Status:** blank — fill this in before the first feature (the `kickoff`
skill does it from one paragraph of idea).

This is the one page an agent reads to know what is being built here.
`docs/PROJECT.md` describes the starter this product stands on; this file
describes the product. Keep it to a page: what is true today, not a roadmap.

## The product

- **Name:**
- **One line:** what it does, for whom, in a sentence a customer would say.
- **Who uses it:** the person who signs up, and who they invite.
- **The job:** what they come to get done, and how they know it worked.

## What a Workspace owns

The things a customer creates and comes back to. Each is a tenant resource:
start it with `pnpm gen:resource --name "<singular>"`.

| Thing | What it is | Created by | Lives inside |
| ----- | ---------- | ---------- | ------------ |
|       |            |            |              |

## The first feature

The smallest version a customer could use end to end. One paragraph, then
its scope file under `docs/scope/` (from `_template.md`) carries the detail.

## AI

What a model does in this product, if anything: the input it reads, what it
writes back, and what a person checks before it counts. Every provider call
is queued (ADR-010).

## Plans

What Free allows, what Pro adds, and the limit that makes someone upgrade
(`packages/shared/src/constants/plans.ts`). This is the money customers pay
you, and the billing module handles it.

## Money customers move

Only if customers take payments through the product (invoices, bookings,
payouts): who pays whom, through which provider, into whose account. That
is a module of its own with its own provider, webhook and queue, never the
billing module above. Leave this section out when it does not apply.

## Not building

What this product leaves out on purpose, so nobody builds it by accident.
