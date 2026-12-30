# @acme/shared

Types, Zod schemas and constants shared between `apps/api` and `apps/web`.
Nothing in here may import from `apps/*`, and nothing may import a Node-only
module: every module is safe in a browser bundle.

## Entrypoints

| Import                                 | What is in it                                        |
| -------------------------------------- | ---------------------------------------------------- |
| `@acme/shared`                         | the barrel: `constants`, `schemas`, `types`          |
| `@acme/shared/constants`               | all six constants modules at once                    |
| `@acme/shared/constants/app`           | names, paths, headers, page-size and timeout budgets |
| `@acme/shared/constants/derived-state` | states derived from a timestamp column, not stored   |
| `@acme/shared/constants/enums`         | every domain enum, as a tuple plus its union type    |
| `@acme/shared/constants/plans`         | the gating tables, `withinLimit` and `hasFeature`    |
| `@acme/shared/constants/queues`        | `QUEUES`, `QUEUE_NAMES`, `JOBS`, the planned pair    |
| `@acme/shared/constants/slugs`         | the slug rules, reserved lists and `slugify`         |
| `@acme/shared/schemas`                 | Zod v4 schemas for the whole domain                  |
| `@acme/shared/types`                   | all three types modules at once                      |
| `@acme/shared/types/ids`               | the UUIDv7 ⇄ Crockford codec and `ID_PREFIXES`       |
| `@acme/shared/types/pagination`        | `CursorPage<T>` and the page envelope                |
| `@acme/shared/types/problem`           | RFC 9457 problem details and the code catalogue      |
| `@acme/shared/logging`                 | `scrubUrl` — credentials out of log lines            |

Every module under `constants/` and `types/` has a subpath of its own as well
as a place in its directory barrel, so the API can import one table without
pulling in the rest. The two spellings resolve to the same `dist/` file.

`logging` has a subpath but is not in the package barrel: it is for the two
server loggers, so consumers opt in rather than carry it into every bundle.

The `exports` map is hand-written, not generated. Adding a public module means
adding a three-line block to it.

## Build

Plain `tsc` — no bundler. `dist/` is emitted one file per source file and the
`exports` map points only at `dist/`, so a consumer sees a change only after a
rebuild. Turborepo handles the ordering (`build.dependsOn: ["^build"]`), and
`pnpm --filter @acme/shared dev` keeps `dist/` hot with `tsc --watch`.

```
pnpm --filter @acme/shared build      # tsc -p tsconfig.json
pnpm --filter @acme/shared test       # vitest run
pnpm --filter @acme/shared typecheck  # tsc --noEmit
```

## House rules for this package

- Relative imports carry the `.js` suffix — the package is ESM with NodeNext.
- Schemas are `z.strictObject` by default, exported as `xSchema` with their
  `z.infer` type beside them, and every message is a full sentence addressed
  to the person who typed the value.
- Constants are `SCREAMING_SNAKE_CASE` and frozen with `as const`; the union
  type is derived from the array, never written out twice.
- A value that is `queued | running | …` belongs in `constants/enums.ts`,
  because that array is also the Postgres enum the API migrates. A value with
  no column behind it does not: if a timestamp decides it, derive it in
  `constants/derived-state.ts` instead of declaring an enum nothing writes.
- Tests are colocated (`x.test.ts`) and excluded from the build tsconfig.
