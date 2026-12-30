// Drizzle schema entrypoint (referenced by drizzle.config.ts).
//
// One file per aggregate under this folder, re-exported here. Column names
// are mapped to snake_case automatically (`casing: "snake_case"` in
// database.module.ts and drizzle.config.ts), so properties stay camelCase and
// no column name is ever written out by hand.
//
// House rules for this folder:
//   - every tenant-scoped table carries `workspace_id`, with an index that
//     leads on it and a foreign key that cascades;
//   - foreign keys are declared as named `foreignKey({ name: "<table>_<col>_fkey" })`,
//     never inline `.references()`, so migrations are readable;
//   - every table exports `<Name>Row` and `New<Name>Row`;
//   - every primary key is `uuid().primaryKey().$defaultFn(newUuid)`, never
//     `.defaultRandom()`: `newUuid` from `@acme/shared/types/ids` mints a
//     UUIDv7, so ids sort by creation time and `idTimestamp()` can read the
//     creation time back out of one. `gen_random_uuid()` is v4 and breaks
//     both, which is why the database-level default was dropped rather than
//     left behind as a second, disagreeing source of ids;
//   - only `*.repository.ts` files import from here.

export * from "./ai-generations.js"
export * from "./audit-events.js"
export * from "./billing-events.js"
export * from "./enums.js"
export * from "./idempotency-keys.js"
export * from "./members.js"
export * from "./oauth-states.js"
export * from "./projects.js"
export * from "./rate-limit-buckets.js"
export * from "./service-tokens.js"
export * from "./sessions.js"
export * from "./users.js"
export * from "./workspaces.js"
export * from "./conversations.js"
export * from "./messages.js"
export * from "./message-chunks.js"
