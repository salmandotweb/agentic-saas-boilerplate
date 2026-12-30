# Acme — architecture

How the template is built. What it does is in [`docs/scope`](../scope/README.md);
why it exists is in [`docs/PROJECT.md`](../PROJECT.md). Each file here owns one
concern, states its rules as **invariants** a test can check, and names the
test that does.

## Documents

| File                                                       | Covers                                                                                                                                         |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| [00 · Registry](00-registry.md)                            | Every name that crosses a boundary: tables, id prefixes, roles, enumerations, routes, headers, queues, env vars, problem codes. Tests read it. |
| [01 · System overview](01-system-overview.md)              | Apps, packages, processes, the request and the job, deploy order                                                                               |
| [02 · Tenancy, auth and access](02-tenancy-auth-access.md) | Sessions, OAuth, service tokens, `AccessGuard`, roles, the tenant transaction, row-level security, root-pool exceptions                        |
| [03 · Data and storage](03-data-storage.md)                | Drizzle conventions, migrations, ids, keyset pagination, the audit table, idempotency keys, rate-limit buckets                                 |
| [04 · API design](04-api-design.md)                        | Routes, envelopes, wire ids, problem documents, validation, idempotency, rate limits, OpenAPI                                                  |
| [05 · Web architecture](05-web-architecture.md)            | Route groups, the session gate, data, feature folders, states, the palette, the gallery                                                        |
| [06 · Background jobs](06-background-jobs.md)              | BullMQ on PostgreSQL, producing and consuming a job, retries, mail, the worker                                                                 |
| [07 · Security](07-security.md)                            | CSRF, cookies, passwords, rate limits, outbound requests, logging and redaction, browser headers, secrets                                      |
| [08 · Testing and quality](08-testing-quality.md)          | Unit, integration and e2e suites, the meta-tests, lint rules, CI                                                                               |
| [09 · Operations and delivery](09-operations-delivery.md)  | Docker images, Railway, migrations at deploy, health, logging, backups, dependencies                                                           |
| [10 · AI runtime](10-ai-runtime.md)                        | The provider layer, the price book, AI generations and chat                                                                                    |
| [11 · Billing](11-billing.md)                              | Plans and Dodo Payments: checkout, portal, the webhook                                                                                         |

Read 01 first, then 02 — tenant isolation is the rule every other file
assumes — then the file for the area you are changing.

## Decisions

One record per decision that would be expensive to reverse, in
[`decisions/`](decisions/README.md):

| ADR                                                     | Decision                                                               |
| ------------------------------------------------------- | ---------------------------------------------------------------------- |
| [ADR-001](decisions/ADR-001-monorepo-pnpm-turborepo.md) | One pnpm workspace, driven by Turborepo, with a version catalog        |
| [ADR-002](decisions/ADR-002-nestjs-esm-drizzle-zod.md)  | NestJS 12 on ESM, Drizzle, and Zod rather than class-validator         |
| [ADR-003](decisions/ADR-003-postgres-queues.md)         | Queues on PostgreSQL with BullMQ; no Redis                             |
| [ADR-004](decisions/ADR-004-identifiers.md)             | UUIDv7 ids, prefixed base32 on the wire                                |
| [ADR-005](decisions/ADR-005-tenant-isolation.md)        | Tenant isolation: tenant transaction, row-level security, runtime role |
| [ADR-006](decisions/ADR-006-flat-routes.md)             | Flat routes; the Workspace is session context                          |
| [ADR-007](decisions/ADR-007-environment-variables.md)   | Env vars only for secrets and per-environment infrastructure           |
| [ADR-008](decisions/ADR-008-design-system.md)           | The design system: neutral palette, one brand colour                   |
| [ADR-009](decisions/ADR-009-append-only-audit-log.md)   | The audit log is append-only                                           |
| [ADR-010](decisions/ADR-010-ai-providers-in-worker.md)  | AI provider calls only in the worker, over raw HTTP adapters           |
| [ADR-011](decisions/ADR-011-dodo-billing.md)            | Billing with Dodo Payments; the webhook is the source of truth         |
| [ADR-012](decisions/ADR-012-railway-hosting.md)         | Hosting on Railway                                                     |
| [ADR-013](decisions/ADR-013-add-on-modules.md)          | Optional features are modules a generator adds, never removed          |
| [ADR-014](decisions/ADR-014-chat-streaming.md)          | Chat replies stream from rows the worker writes, relayed over SSE      |

## Principles

- **The registry is the vocabulary.** A name is added to
  [00](00-registry.md) in the change that introduces it. When a document and
  the registry disagree, the registry wins; when the code disagrees with the
  registry, the code is the bug.
- **Invariants are enforced, not documented.** Each rule below an
  "Invariants" heading names what holds it: a boot check, a lint rule, a
  database constraint or trigger, or a test. A rule nothing holds is a wish.
- **Defence in depth where a mistake leaks data.** Tenant isolation is
  enforced by the repository's predicate, the tenant transaction and
  row-level security at once, because each catches what the others miss.
- **Explicit over clever.** A controller's route, auth mode, role floor,
  statement timeout and idempotency are decorators you can read; nothing is
  inferred from a naming convention at runtime.
- **The boring choice, with a documented exit.** PostgreSQL for data and
  queues, a managed host, raw HTTP to vendors: each ADR says what would make
  us change it and what the change would cost.

## Conventions in these files

- Documents cite each other as "architecture 04", "scope 02" and "ADR-005",
  and a section as "architecture 02 § Invariants". Code comments use the same
  forms, so a renamed heading is a broken reference: keep headings stable.
- A section marked **(in progress)** describes a design being built, not
  code that exists; it is reconciled with the code when that lands.
- Values quoted here (a timeout, a limit) are the ones in the code's
  `*.config.ts` files at the time of writing. The code wins; fix the document
  in the same change.
- "Open items" lists what is known to be missing, so that it is a decision
  rather than a surprise.
