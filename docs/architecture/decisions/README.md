# Architecture decision records

One file per decision that would be expensive to reverse. A small choice lives
in the architecture file that makes it; a decision that shapes several files,
or that a newcomer would be tempted to undo, gets a record here.

| ADR                                           | Decision                                                               | Status   |
| --------------------------------------------- | ---------------------------------------------------------------------- | -------- |
| [ADR-001](ADR-001-monorepo-pnpm-turborepo.md) | One pnpm workspace, driven by Turborepo, with a version catalog        | Accepted |
| [ADR-002](ADR-002-nestjs-esm-drizzle-zod.md)  | NestJS 12 on ESM, Drizzle, and Zod rather than class-validator         | Accepted |
| [ADR-003](ADR-003-postgres-queues.md)         | Queues on PostgreSQL with BullMQ; no Redis                             | Accepted |
| [ADR-004](ADR-004-identifiers.md)             | UUIDv7 ids, prefixed base32 on the wire                                | Accepted |
| [ADR-005](ADR-005-tenant-isolation.md)        | Tenant isolation: tenant transaction, row-level security, runtime role | Accepted |
| [ADR-006](ADR-006-flat-routes.md)             | Flat routes; the Workspace is session context                          | Accepted |
| [ADR-007](ADR-007-environment-variables.md)   | Env vars only for secrets and per-environment infrastructure           | Accepted |
| [ADR-008](ADR-008-design-system.md)           | The design system: neutral palette, one brand colour                   | Accepted |
| [ADR-009](ADR-009-append-only-audit-log.md)   | The audit log is append-only                                           | Accepted |
| [ADR-010](ADR-010-ai-providers-in-worker.md)  | AI provider calls only in the worker, over raw HTTP adapters           | Accepted |
| [ADR-011](ADR-011-dodo-billing.md)            | Billing with Dodo Payments; the webhook is the source of truth         | Accepted |
| [ADR-012](ADR-012-railway-hosting.md)         | Hosting on Railway                                                     | Accepted |
| [ADR-013](ADR-013-add-on-modules.md)          | Optional features are modules a generator adds, never removed          | Accepted |
| [ADR-014](ADR-014-chat-streaming.md)          | Chat replies stream from rows the worker writes, relayed over SSE      | Accepted |

## Statuses

- **Proposed** — written down, not yet agreed.
- **Accepted** — the rule. The code complies, or the change that makes it
  comply is under way and the record says so.
- **Superseded by ADR-NNN** — replaced; the record stays, so the reasoning is
  not lost, and the new one names what it replaces.
- **Reversed** — undone without a replacement; the record says why.

A record is not edited to change its decision. To change one, write a new
record that supersedes it and update the status line of the old one. Fixing a
file path, a name or a typo in place is fine.

## Writing one

Copy [`_template.md`](_template.md) to `ADR-NNN-short-title.md`, with the next
number, and add its row above. Keep it to one decision: the context that
forces it, the decision stated so a reader can tell whether code complies, what
it costs, and what else was weighed. Cite it from the architecture files and
the code as "ADR-NNN".
