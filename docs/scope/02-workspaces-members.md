# 02 · Workspaces and members

**Status:** Built · **Architecture:** 02, 03, 05 · **Decisions:** ADR-005,
ADR-006, ADR-009

## Goal

A Workspace is where a team works: the tenant everything else belongs to.
People join it only by invitation, each with one of four roles, and exactly one
of them owns it. Admins run it day to day — people, settings, tokens, the audit
log; the owner alone can hand it over, delete it or pay for it.

## Behaviour

| Feature                                                  | What the user sees                                                                                                                                                                                                                                                                              | Proved by                                                                                    |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Workspaces: create, rename, switch                       | Sign-up makes the first one; "New workspace" makes more (at most ten owned per account); an admin renames it and changes its slug; the switcher changes the active one, which the account remembers                                                                                             | `test/members.e2e-spec.ts`, `workspace-general-form.test.tsx`, `workspace-switcher.test.tsx` |
| Members, the four roles, role floors                     | Members listed with their role and when they joined; an admin changes a role (never to `owner`, never above their own, never the owner's); every action checks its floor in the API                                                                                                             | `test/role-floors.e2e-spec.ts`, `test/members.e2e-spec.ts`, `roles.spec.ts`                  |
| Invitations: send, accept, resend, revoke, expiry, seats | An admin with a confirmed address invites one or more addresses with one role; each gets a link valid for seven days; the invitee sees who invited them to what, and joins by accepting with that address; an admin resends (a new link on the same row) or revokes; an invitation holds a seat | `test/invitations.e2e-spec.ts`, `invite-dialog.test.tsx`, `invitation.spec.ts`               |
| Ownership transfer                                       | The owner hands the Workspace to another Member, who becomes owner; the old owner becomes an admin; one owner always, never two                                                                                                                                                                 | `test/members.e2e-spec.ts`, `workspace-danger-zone.test.tsx`                                 |
| Leaving a Workspace                                      | Any Member but the owner can leave; the owner transfers first                                                                                                                                                                                                                                   | `test/members.e2e-spec.ts`                                                                   |
| Delete rules                                             | The owner deletes the Workspace by typing its name; everything in it goes — Members, invitations, Projects, tokens, generations and its audit log; nobody can then reach it                                                                                                                     | `test/projects.e2e-spec.ts` (deleting a Workspace), `test/audit-append-only.int-spec.ts`     |

## API

The registry's Workspace, member and invitation rows
([API routes](../architecture/00-registry.md#api-routes)):

| Route                                                      | Answers                                                                                                                                                     |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`, `POST /workspaces`                                  | the caller's Workspaces, oldest first; a new one with the caller as owner (`409` past ten owned)                                                            |
| `GET`, `PATCH`, `DELETE /workspaces/:workspaceId`          | the Workspace; renamed or re-slugged (`409` for a reserved slug; a taken one gets a number); `204`                                                          |
| `POST /workspaces/:workspaceId/transfer`                   | `{ user_id }` → the Workspace with its new owner; `404` for a non-Member, `409` for oneself                                                                 |
| `GET /workspaces/:workspaceId/members`                     | the Members in the order they joined                                                                                                                        |
| `POST /workspaces/:workspaceId/members`                    | `{ email, role }` → `201`, the invitation; with an `Idempotency-Key`                                                                                        |
| `PATCH`, `DELETE /workspaces/:workspaceId/members/:userId` | the Member with their new role; `204` (leaving, when `:userId` is the caller)                                                                               |
| `GET /workspaces/:workspaceId/invitations`                 | invitations, newest first, each with its derived state                                                                                                      |
| `DELETE …/invitations/:invitationId`, `POST …/resend`      | `204` (revoking twice is harmless); the invitation with a new link and expiry                                                                               |
| `GET /invitations/:token`                                  | what the landing shows: the Workspace, who invited, the masked address (`s•••@example.com`), the role and the state; `404` for an unknown or replaced token |
| `POST /invitations/:token/accept`                          | the Workspace joined and the role; `403` when the session's address is not the invited one; `404` once it is no longer pending                              |

Refusals worth knowing: inviting a current Member is `409`; inviting past the
plan's seats is `403 plan_limit_reached`; inviting from an unconfirmed address
is `403 email_unverified`, before anything is written; more than 100 open
invitations is `409`; revoking an accepted invitation is `409` — remove the
Member instead.

## States

| Thing      | States                                                                                    | Stored as                                                                                                              |
| ---------- | ----------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| Member     | a role: `viewer`, `member`, `admin` or `owner`; removed is gone                           | the `members` row                                                                                                      |
| Invitation | `pending` → `accepted`, `revoked` or `expired`; an expired one can be resent to `pending` | derived from `accepted_at`, `revoked_at`, `expires_at` (`invitationState()`) — revoked and accepted win over the clock |
| Workspace  | exists, or deleted with everything in it                                                  | the row; its plan (scope 06)                                                                                           |

A resend issues a new token and expiry on the same row, so the link sent
before stops working at once. One live invitation per address per Workspace.

## Roles and plan gates

The floors are the registry's; what each role adds is architecture 02 §
Minimum role per operation. In short:

- `viewer` sees the Workspace and its Members; any Member may leave.
- `admin` renames, invites, resends, revokes, changes roles and removes
  Members — never granting or touching a role above their own, never the
  owner.
- `owner` transfers ownership and deletes the Workspace; exactly one.
- **Seats** (scope 06): Members plus pending invitations count against the
  plan's `seats`. Free has three. A new invitation, or resending an expired
  one, needs a free seat (`403 plan_limit_reached`, naming the limit, the count
  and the plan that lifts it); resending a pending one does not.
- **A confirmed address** is needed to invite or resend: an invitation mails a
  stranger in the Workspace's name (`403 email_unverified`).

Every membership change writes its audit event in the same transaction:
`member.invited` (the invitation's id and role, never the address),
`member.joined`, `member.role_changed` (from and to), `member.removed` —
scope 04.

## UI

- **Settings → General** (`/settings`): the name and slug (admin); the
  caller's role with its one-line summary; the plan and its seat,
  active-project and monthly AI generation limits, labelled as limits; and,
  last, the danger zone —
  transfer ownership and delete, the owner's.
- **Settings → Members** (`/settings/members`): the Members table with each
  role (a picker for an admin, the reason when a role cannot be changed),
  remove and leave; the open invitations — pending and expired — with resend
  and revoke; and the invite dialog.
- **The invite dialog**: addresses as chips, one role for all of them with
  its one line under it, and the seat counter ("3 of 3 seats used", absent
  when seats are unlimited) before anything is typed. It sends one request per
  address, in order, each with an `Idempotency-Key` it keeps while the dialog
  is open, and shows each refusal beside its own address; a run that sends
  every address closes with a toast, one with a refusal stays open with
  "Send again". `/settings/members?invite=1` opens it.
- **The invitation landing** (`/invite/:token`): the Workspace, who invited,
  the role and the masked address; accept when signed in with that address;
  otherwise sign in or sign up and come back; a revoked, expired or accepted
  invitation says which.
- A role below a control's floor sees it disabled or left out, with whom to
  ask ("Ask an admin or the owner to invite people.").

## Design reference

The settings pages share one layout, so every product page built from them
reads the same:

- **Forms at a readable measure**: `SettingsSection` — a titled card of
  fields, a one-line explanation under each field, the section's own save in
  its footer.
- **Tabs are routes**: `RouteTabs` — each tab a link, so a tab survives a
  reload and a shared link; a tab whose page does not exist is not rendered.
- **The danger zone comes last**, always.

## Danger zone rules

- A destructive action is a row of `DangerZone`, stating its exact consequence
  in one sentence, at the bottom of its settings page.
- It goes through `DangerConfirm` — never one click, never a hover-reveal —
  which repeats the consequence; an action that cannot be undone (deleting a
  Workspace, transferring it, deleting an account) asks for the object's name
  typed out. A choice the action needs, such as the new owner, is made inside
  the dialog, and the action waits until it is.
- A refusal (a limit, a role) is shown inside the dialog, beside the action.

## Tests

- API: `test/members.e2e-spec.ts`, `test/invitations.e2e-spec.ts` (with mail
  observed on the queue), `test/role-floors.e2e-spec.ts`,
  `test/onboarding.e2e-spec.ts`, `test/idempotency.e2e-spec.ts` (the invite's
  replay and mismatch), `test/enqueue-after-commit.int-spec.ts` (a rolled-back
  invite sends nothing); the pure rules in `workspaces/core/*.spec.ts`
  (roles, invitation, slugs, plan limits).
- Web: `features/members/**/*.test.*` (the dialog, the seat counter, the
  run), `features/settings/**/*.test.*`, `components/danger-zone.test.tsx`,
  `components/workspace-switcher.test.tsx`.

## Out of scope

Workspace-level SSO and domain capture, custom roles and per-resource
permissions, joining by email domain or an invite link without an address,
moving a Project between Workspaces, and restoring a deleted Workspace.
