# ADR-003 · Queues on PostgreSQL with BullMQ; no Redis

**Status:** Accepted · **Date:** 2026-09-28 · **Scope refs:** 06, 07, 10 ·
**Related:** ADR-005, ADR-010, ADR-011, ADR-012

## Context

Every slow thing in the template is a job: transactional mail, a model call
that can take minutes, a billing webhook that must be applied exactly once.
A job describes rows — an invitation, a generation, a stored webhook — so the
queue is not a side system: if it lives in another datastore, a job and its
rows commit separately, and the gap between them is a real failure mode (a
worker claims a job whose rows rolled back, or rows commit and their job never
arrives).

The forces:

- **One backup, one restore.** A restore that brings back the rows but not
  the jobs about to act on them, or the reverse, is a reconciliation project in
  the middle of an incident.
- **One thing to run.** Every stateful system is another to provision,
  monitor, secure, back up and pay for — and to explain to a customer who
  self-hosts.
- **The volumes are low.** Mail and model calls measured in minutes are a
  durability problem, not a throughput one.
- **Redis is better at queues**: lower latency, higher throughput, mature
  tooling. None of that is the constraint here.

## Decision

- **BullMQ on the application's own PostgreSQL**, through its PostgreSQL
  backend, in the `bullmq` schema of the database `DATABASE_URL` names.
  Drizzle owns `public` and never models `bullmq`. There is no `REDIS_URL`.
- **The migration step owns the queue schema**: it runs BullMQ's migrations
  as the table owner and grants the runtime role the queue tables; the running
  processes have data privileges only.
- **The API produces jobs and never consumes them; the worker consumes them
  and serves no product route** — one image, two entrypoints (architecture 01).
- **Every enqueue happens after its transaction commits**, inside
  `afterTenantCommit(...)`, enforced by a lint rule (architecture 06 §
  Invariants); the two producers with no tenant scope — the auth module's
  account mails and the billing webhook's stored event — enqueue once the
  root-pool write they follow has resolved, each exempt in one file.
- **A `jobId` is an idempotency key** where a natural one exists, and the
  per-queue retention is by age alone: on the PostgreSQL backend a count cap
  is queue-wide and would evict the ids that make a repeated add a no-op.
- **Tuning is code** (`queue/queue.config.ts`), and moving to Redis changes
  `queue.module.ts` and nothing else.

## Consequences

- A job and its rows are in the same backup at the same point in time; a
  restore may re-deliver a job whose work was done, which is harmless because
  processors converge on the current state.
- One connection string, one health check, one thing to run locally:
  `pnpm db:up` is the whole infrastructure.
- **The queue shares the database's I/O.** A busy queue competes with the
  request path for connections; each queue instance's pool is small (two), and
  statement timeouts bound the request side. These are mitigations, not a fix.
- **Throughput is well below Redis's**: BullMQ's PostgreSQL backend polls and
  uses `LISTEN`/`NOTIFY`, so pickup takes tens of milliseconds rather than
  single digits. Invisible for mail and model calls.
- **The PostgreSQL backend is younger than the Redis one**, with fewer teams
  having found its edges. Accepted, because the exit is cheap.

## Alternatives considered

- **Redis for BullMQ** — the mature path; a second datastore and the
  commit gap above.
- **A PostgreSQL-native queue (pg-boss, Graphile Worker)** — the same
  single-datastore benefit, but moving to Redis later would mean rewriting
  every producer and processor; BullMQ keeps that exit to one module.
- **A cloud queue (SQS, a hosted queue service)** — managed and durable, but
  outside the transaction and outside the backup, and a vendor for the local
  setup too.
- **Doing slow work inline on the request** — ties a request's latency and
  pooled connection to a vendor's, and loses the work on a deploy.

## Revisit when

- Sustained job throughput passes roughly a hundred a second, or queue I/O
  shows in the request path's slow queries — then switch BullMQ's backend to
  Redis in `queue.module.ts` and add its URL.
- The PostgreSQL backend stops being maintained on par with the Redis one —
  the same one-module exit.
