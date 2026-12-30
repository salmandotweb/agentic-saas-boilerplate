# 04 · Audit log

**Status:** Built · **Architecture:** 03, 02 · **Decisions:** ADR-009

## Goal

An admin can answer "who did what, and when" for their Workspace: who
invited whom, who changed a role, who created, archived or deleted a Project,
when the plan changed. The log is append-only — one of the two guarantees in
`PROJECT.md` — so what it says cannot be rewritten after the fact.

## Behaviour

| Feature         | What the user sees                                                                                                                                                                                             | Proved by                                                                   |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Recording       | Every consequential change writes one event, in the same transaction as the change: a change that fails leaves no event, and an event never describes a change that did not happen                             | `test/audit.int-spec.ts`, `test/tenant-transactions.e2e-spec.ts`            |
| Reading the log | Settings → Audit log lists the Workspace's events newest first: who (a person's name, a token's name, or "System"), what, and when                                                                             | `test/audit.e2e-spec.ts`, `audit.service.spec.ts`                           |
| Filtering       | By event, by actor — every person, every token, the system, or one person or token — and by a window, the start inclusive and the end exclusive; the filters ride in the URL, so a filtered view can be shared | `test/audit.e2e-spec.ts`, `packages/shared/src/schemas/audit.test.ts`       |
| Append-only     | No one — no user, no admin, no support script — can change or remove an event; only deleting the Workspace takes its log with it                                                                               | `test/audit-append-only.int-spec.ts`, `test/row-level-security.int-spec.ts` |
| Privacy         | An event carries ids and roles, never an email address or a secret, so deleting an account leaves the log readable and holding nothing personal                                                                | `audit-entry.spec.ts`                                                       |

## The events

`AUDIT_EVENT` in `@acme/shared/constants/enums`, each written by the service
that makes the change:

| Event                                  | Written when                                                                    | Actor                 | Payload                            |
| -------------------------------------- | ------------------------------------------------------------------------------- | --------------------- | ---------------------------------- |
| `member.invited`                       | an invitation is sent — a new one, or a new link for an address already invited | the admin             | `invitation_id`, `role`            |
| `member.joined`                        | a Workspace is created (its owner), an invitation accepted                      | the person joining    | `user_id`, `role`, `invitation_id` |
| `member.role_changed`                  | a role is changed; both sides of a transfer                                     | the admin or owner    | `user_id`, `from_role`, `to_role`  |
| `member.removed`                       | a Member is removed, leaves, or deletes their account                           | the remover or leaver | `user_id`, `role`                  |
| `project.created`                      | a Project is created                                                            | a person or a token   | `project_id`, `name`               |
| `project.archived`, `project.restored` | a Project is archived or restored                                               | the admin             | `project_id`, `name`               |
| `project.deleted`                      | a Project is deleted                                                            | the admin             | `project_id`, `name`               |
| `workspace.plan_changed`               | the billing webhook moves the plan                                              | the system            | `from_plan`, `to_plan`             |

Not audit events: sign-ins and sessions (the sessions list holds them), a
resent or revoked invitation (its row holds it), token creation and
revocation (the tokens list holds them), and anything a viewer reads.

## API

`GET /workspaces/:workspaceId/audit-events` — the registry's row; there is no
write route. A cursor page of `auditEventSchema`: the event, the actor
(`type`, `id` as a `usr_` or `key_` id or null, `display_name`), the payload
and `created_at`. Query (`listAuditEventsQuerySchema`): `event`; `actor` — a
type (`user`, `service_token`, `system`), a `usr_` id or a `key_` id; `from`
and `to`, RFC 3339 instants between 1970 and 9999, `from` before `to`. A
misspelt parameter is `422`, never a filter silently ignored.

## States

An event has one state: written. It is never updated; a correction is a new
event.

## Roles and plan gates

- Reading the log needs `admin` (`audit:read`) — below it, the page says who
  can read it.
- Reading it needs the `audit_log` feature, on Pro and Enterprise: on Free the
  page names the plan that has it and the API answers
  `403 feature_not_available`.
- It is **written on every plan**: upgrading shows the history from the start,
  not from the upgrade.

## UI

Settings → Audit log (`/settings/audit-log`): the filter bar — event, actor,
and a date window — and the table of events: the actor's name, what they did
as a sentence ("Changed Grace Hopper's role from Member to Admin"; someone who
has since left reads as "a former member"), and the moment (`Timestamp`: the
reader's zone, relative under a day, exact on hover and focus). An empty log,
and a filter that matches nothing, each say what would appear there. Filters
the page cannot read are dropped, and the page says so rather than failing.

## Tests

- API: `test/audit.e2e-spec.ts` (listing, filters, the feature gate, the
  floor), `test/audit.int-spec.ts` (written with its change),
  `test/audit-append-only.int-spec.ts` (the trigger, the Workspace-deletion
  exception); `audit/core/audit-entry.spec.ts` (what `record` refuses).
- Web: `features/audit-log/describe-event.test.ts`, the empty states in
  `app/empty-states.test.tsx`.

## Out of scope

Exporting the log, retention limits, streaming it to a SIEM, and an
account-level log across Workspaces.
