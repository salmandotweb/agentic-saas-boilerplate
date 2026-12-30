# ADR-006 · Flat routes; the Workspace is session context

**Status:** Accepted · **Date:** 2026-09-28 · **Scope refs:** 02, 03, 08 ·
**Related:** ADR-004, ADR-005

## Context

The obvious URL for a Project is nested: `/workspaces/acme/projects/website`
in the web app, `/workspaces/:workspaceId/projects/:projectId` in the API.
Nesting has costs. Every route repeats the scope and must check that the pair
agrees — a Project id with another Workspace's id is a bug class of its own,
and a check forgotten once is a cross-tenant read. A slug in a URL breaks every
link and bookmark when it is renamed. And a User who works in one Workspace
at a time does not need its name in every address.

## Decision

- **API: flat after the scoping id.** A collection is scoped by its parent
  (`GET /workspaces/:workspaceId/projects`); an item is addressed by its id
  alone (`GET /projects/:projectId`). `AccessGuard` derives the Workspace from
  the item's id through `acme_private.item_scope`, so there is no pair to
  disagree. The Workspace-nested exceptions are memberships (a Member has no
  id of its own), invitations and service tokens (administered only from a
  Workspace's settings). The registry's API routes table is the whole list,
  and `test/flat-routes.e2e-spec.ts` fails on a path it does not name.
- **Web: flat too.** The active Workspace is session context — the User's
  `last_workspace_id`, chosen with the switcher — never a path segment; an
  item page is addressed by its id (`/projects/:projectId`); lists are
  `/projects`, `/settings/members`.
- **Slugs are display identities**, never path segments: a Workspace's names
  it in the switcher and in invitations, a Project's in its header. They stay
  unique and validated. `RESERVED_SLUGS` — every top-level segment of the web's
  route table, plus `api` — is still refused for a Workspace (`409`), derived
  from the route table by a test, so a slug-prefixed redirect layer in front of
  the flat routes stays possible.

## Consequences

- One id is enough to address and to authorize an item: the guard reads its
  Workspace and the caller's membership there, and an id in a Workspace the
  caller is not in is `404`, the same answer as an unknown one.
- Links survive renames, and a link to an item works for any Member of its
  Workspace, whichever Workspace they last had open.
- A URL does not say which Workspace the page belongs to; the switcher in the
  top bar does, and there is no breadcrumb.
- Two tabs on two Workspaces share one `last_workspace_id`: the next full load
  opens the one chosen last.
- A new id-addressed item is a branch of `item_scope`, an `ItemKind` row and a
  `SCOPING_PARAMS` entry, in the migration and change that add it.

## Alternatives considered

- **Nested routes with the Workspace slug** — readable URLs, at the price of
  the pair check on every route and links that break on rename.
- **A subdomain per Workspace** — strong visual context, but wildcard DNS and
  certificates, cookies per subdomain, and harder local development.
- **A `X-Workspace-Id` header** — invisible in URLs and logs, easy to omit,
  and another place a mismatched pair can hide.

## Revisit when

- Users routinely work in several Workspaces side by side and need a URL that
  pins one — then add slug-prefixed routes that redirect to the flat ones,
  which the reserved-slug list keeps possible.
