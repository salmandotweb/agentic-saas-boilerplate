# ADR-004 · UUIDv7 ids, prefixed base32 on the wire

**Status:** Accepted · **Date:** 2026-09-28 · **Scope refs:** 10 ·
**Related:** ADR-006

## Context

Ids appear everywhere a person or a machine can see them: in URLs (routes are
by id, ADR-006), API bodies, log lines, support tickets and a service token's
own secret. They must not be guessable or reveal how many rows exist; they
should sort by creation time, so a primary-key index grows at its end and a
list by id is a list by age; and a `projectId` passed where a `workspaceId`
belongs should be caught before it reaches a query, not answered as a
mysterious `404`.

## Decision

- **Every id is a UUIDv7** in a PostgreSQL `uuid` column, minted in the
  application by `newUuid()` (`@acme/shared/types/ids`) through
  `$defaultFn(newUuid)` on every primary key. No table has a database default
  that could mint a different kind.
- **On the wire an id is a prefix, an underscore and 26 lowercase Crockford
  base32 characters**: `proj_01j9xk3m4np6q7r8s9t0v1w2x3`. The prefixes are
  `ID_PREFIXES`, one per entity, exactly the registry's Domain table
  (`ids.test.ts`). A Member has no id: it is addressed by its User's.
- **Types carry the prefix**: `Id<"proj">` is a template-literal type, so a
  `ws_` id where a `proj_` belongs is a compile error.
- **Conversion happens only at the edge**: `wireId()` in response mappers,
  `ParseIdPipe` and `uuidOfWireId()` for path ids, `idToUuid()` in body
  mappers. A malformed id, or one of another prefix, is
  `422 validation_failed` before any query runs.
- **One short form for the UI**: `displayId()`, the prefix and the last six
  characters; nothing else slices an id (`scripts/check-shared-helpers.mjs`).

## Consequences

- An id says what it is in a log line or a pasted URL, and the command palette
  can open an item from a pasted id.
- Inserts are time-ordered, and `idTimestamp()` reads an id's creation time
  back out — which also means an id reveals when its row was made. That is
  acceptable; an id is an address, never a secret. Secrets (sessions, emailed
  tokens, service tokens) are separate random values, stored hashed.
- The database holds plain UUIDs, so SQL, joins and tools are unaffected;
  only the API's edges know about prefixes.
- Every new entity with an id needs its prefix in the registry and in
  `ID_PREFIXES`, in the change that adds its table.

## Alternatives considered

- **UUIDv4** — random, so inserts scatter across the index and ids carry no
  order.
- **`bigserial`** — small and ordered, but enumerable and it leaks volume
  ("you are customer 37").
- **Raw UUIDs on the wire** — no type information; a swapped argument is a
  `404`, not a validation error.
- **ULIDs in a text column** — ordered and readable, but a non-standard column
  type and a larger index than `uuid`.
- **Random prefixed ids without time order** — readable, but lose the insert
  locality and the free age ordering.
