# 05 · Service tokens

**Status:** Built · **Architecture:** 02, 04, 07 · **Decisions:** ADR-005

## Goal

A Workspace's scripts and integrations can use the API without a person's
session: an admin issues a token with only the permissions it needs, copies
its secret once, and can revoke it at any moment. A token is a machine, never a
person — it can never manage people, billing or other tokens.

## Behaviour

| Feature                   | What the user sees                                                                                                                                                                                                                                                                | Proved by                                                               |
| ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Creating a token          | An admin names it, picks its scopes and a lifetime of 30, 90 or 365 days; the secret is shown once — "Save this token. It is shown only once." — and never again, with a Copy button that answers "Copied" and the Workspace's id beside it; Settings → General shows that id too | `test/oauth-and-tokens.e2e-spec.ts`, `service-tokens-settings.test.tsx` |
| Using a token             | `Authorization: Bearer acme_tok_…` on the Project routes; a missing, expired or revoked token is `401`; a token without the scope a route needs is `403`; another Workspace's resource is `404`                                                                                   | `test/oauth-and-tokens.e2e-spec.ts`                                     |
| Listing tokens            | The Workspace's tokens, newest first, with their scopes, when each expires, when it was last used, and whether it was revoked — never the secret                                                                                                                                  | `test/oauth-and-tokens.e2e-spec.ts`                                     |
| Revoking a token          | "Revoke…" with a confirmation; the token stops working on its next request                                                                                                                                                                                                        | `test/oauth-and-tokens.e2e-spec.ts`                                     |
| What a token can never do | Reach an account, member, invitation, audit-log, token or billing route; archive, restore or delete a Project; act as a named person                                                                                                                                              | `test/role-floors.e2e-spec.ts`, `access.guard.spec.ts`                  |

## Scopes

`SERVICE_TOKEN_SCOPE` in `@acme/shared/constants/service-tokens`:

| Scope            | Allows                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------- |
| `projects:read`  | `GET /workspaces/:workspaceId/projects`, `GET /projects/:projectId`                     |
| `projects:write` | `POST /workspaces/:workspaceId/projects`, `PATCH /projects/:projectId` (not `archived`) |

A token acts as a `member` at most, within its scopes: the guard refuses a
route that does not accept tokens (`403`) or needs a scope the token lacks
(`403`), and the service checks the scope again. A new route that should
accept tokens declares `@Auth("session", "token")` and its `@TokenScope()`,
and a new scope is a registry row first.

## API

The registry's service-token rows
([API routes](../architecture/00-registry.md#api-routes)), session only:

| Route                                                     | Answers                                                                                                                        |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `GET /workspaces/:workspaceId/service-tokens`             | a cursor page of `serviceTokenSchema`: id (`key_`), name, scopes, created, expires, revoked, last used                         |
| `POST /workspaces/:workspaceId/service-tokens`            | `201`, the token and its `token` secret, once, with `Cache-Control: no-store`; `403 feature_not_available` without the feature |
| `DELETE /workspaces/:workspaceId/service-tokens/:tokenId` | `204`; `404` for a token already revoked or another Workspace's                                                                |

The create takes no `Idempotency-Key`: its answer carries a secret that is
never stored, so there is nothing to replay (architecture 04 § Idempotency). A
client that lost the answer revokes the token and creates another.

The secret's shape, `acme_tok_<ws_id>.<43 characters>`, names the Workspace so
the API can look the token up inside that Workspace's tenant scope; only the
secret's SHA-256 is stored (architecture 02 § Service tokens). Requests with a
token skip the browser's CSRF pair and are rate-limited per token.

## States

| State   | Means                                       | Stored as                             |
| ------- | ------------------------------------------- | ------------------------------------- |
| live    | authenticates until its expiry              | `revoked_at` null, `expires_at` ahead |
| expired | no longer authenticates                     | `expires_at` past                     |
| revoked | no longer authenticates, by an admin's hand | `revoked_at`, `revoked_by`            |

`last_used_at` moves on every authenticated request.

## Roles and plan gates

- Listing, creating and revoking tokens needs `admin` (`service_token:manage`).
- Creating one needs the `service_tokens` feature — Pro and Enterprise. On
  Free the page names the plan that has it. A token issued before a downgrade
  keeps working until it expires or is revoked.

## UI

Settings → Service tokens (`/settings/service-tokens`): the create form —
name, scopes as checkboxes with what each allows, lifetime — then the secret
once, with the warning that it will not be shown again; the
list of tokens with their scopes, expiry (`Timestamp`), last use and a
"Revoke…" confirmation. The empty state says what a token is for and offers
the create. The public docs' "Using the API" page walks through a first
request (scope 09).

## Tests

- API: `test/oauth-and-tokens.e2e-spec.ts` (issue, use, scopes, expiry,
  revocation, cross-Workspace `404`, the session-only routes),
  `test/role-floors.e2e-spec.ts`, `common/auth/access.guard.spec.ts`,
  `modules/auth/core/service-token.spec.ts`.
- Web: `features/settings/components/service-tokens-settings.test.tsx`.

## Out of scope

Per-token rate limits, IP allow-lists, tokens that act for a person
(personal access tokens), OAuth apps for third parties, and scopes beyond
Projects — add one per resource as the product grows.
