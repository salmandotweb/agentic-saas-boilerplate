# ADR-009 · The audit log is append-only

**Status:** Accepted · **Date:** 2026-09-28 · **Scope refs:** 04, 02, 06 ·
**Related:** ADR-005

## Context

The audit log answers "who did what, and when" for a Workspace: who invited
whom, who changed a role, who deleted a Project, when the plan changed. It is
worth something only if it cannot be rewritten after the fact — by a bug, by a
support script, or by someone covering their tracks. It must also never
claim something that did not happen (an event whose change rolled back), and it
must not become a second copy of personal data that outlives an account's
deletion.

## Decision

- **One writer, in the change's own transaction.**
  `AuditService.record(tx, entry)` is the only code that writes `audit_events`, and it writes inside the
  transaction of the change it records, so the change and its event commit
  together or not at all. It refuses a handle that is not a transaction, an
  event outside `AUDIT_EVENT`, an actor that does not match its type, and a
  payload that holds an email address; a refusal throws and rolls the whole
  change back.
- **No update, no delete — in three places.** The code has no update or
  delete path; the runtime role has no `UPDATE` or `DELETE` privilege on the
  table; and a trigger, `audit_events_no_update_delete`, raises
  `restrict_violation` (`23001`) on either from any role, the owner included.
  The one exception is the cascade of the Workspace's own deletion, which the
  deleting transaction announces with `app.deleting_workspace_id`: a deleted
  Workspace takes its log with it.
- **Actors are named, never inferred.** Every event carries `actor_type` —
  `user`, `service_token` or `system` — and the actor's id, as a bare `uuid`
  with no foreign key, so the log survives the account or token it names. A
  deleted account is scrubbed but kept, so its name still resolves.
- **Payloads carry ids and roles**, never a secret and never personal data
  such as an email address.
- **The verbs are a closed list**, `AUDIT_EVENT` in
  `@acme/shared/constants/enums`, stored as `text` so a new verb needs no
  `ALTER TYPE`: `member.invited`, `member.joined`, `member.role_changed`,
  `member.removed`, `project.created`, `project.archived`,
  `project.restored`, `project.deleted`, `workspace.plan_changed`. A verb is
  added in the change that first writes it.

## Consequences

- A correction is a new event, never an edit.
- A failed audit write fails the request it belongs to: the change is not made
  without its record. That makes `AuditService` part of every consequential
  write path, on purpose.
- The worker records events the same way, inside the job's tenant scope — the
  billing webhook's `workspace.plan_changed` is written by the `system` actor
  in the transaction that changes the plan. `runJob` records nothing: an event
  written outside the change's transaction could survive its rollback.
- An account can be erased without editing the log, because the log never held
  its address.
- Reading the log is an `admin`'s, on a plan with the `audit_log` feature; it
  is written on every plan.
- Sign-ins, sessions and resent or revoked invitations are not audit events;
  the sessions list and the invitation rows hold them.

## Alternatives considered

- **Application discipline only** — one layer, and the one a support script
  bypasses.
- **An external log store or event stream** — tamper-evident at scale, but
  outside the transaction, so it can record a change that rolled back or miss
  one that committed.
- **Soft-deletable events** — an editable log records nothing.
- **Storing the actor's name and address on the event** — readable after the
  account is gone, and personal data that survives the account's deletion.
