/**
 * The pre-deploy step of every service built from this image — Railway runs
 * exactly one command there (`.railway/railway.ts`): the owner's migrations
 * (`migrate.js`, under its advisory lock), then the runtime role's password
 * from `DATABASE_URL` (`provision-runtime.js`), each finished before the next.
 * Both are idempotent, so the API and the worker may run it side by side, and
 * whichever deploys first leaves the runtime role able to log in.
 */
await import("./migrate.js")
await import("./provision-runtime.js")
