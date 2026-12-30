---
name: verify
description: Pick and run the right check for a change in this repository, from the fast loop to everything CI runs. Use before saying a change is done.
---

# Verify a change

| When                                 | Run                                   | What it covers                                               |
| ------------------------------------ | ------------------------------------- | ------------------------------------------------------------ |
| While working                        | `pnpm verify:fast`                    | the guards, then lint, typecheck and tests of what changed   |
| One workspace                        | `pnpm --filter api test`              | or `web`, `@acme/shared`; `-- <file>` narrows it to one file |
| Before done                          | `pnpm verify`                         | format, guards, lint, typecheck, tests, build, OpenAPI check |
| Anything a route or the database did | `pnpm test:e2e`                       | every suite against PostgreSQL, isolation included           |
| A screen                             | `pnpm dev`, then open it in a browser | 390, 768 and 1440px, with the real data states               |

For a screen, use the browser tool you have: the `playwright` MCP server this
repository configures (`.mcp.json`) loads a page once and resizes it to the
three widths. With no browser tool at all, list the screens you could not
look at and do not call the feature done.

Rules of thumb:

- Run one heavy job at a time. Stop the dev server before a build or a full
  test run, and start it again after.
- `pnpm test:e2e` needs PostgreSQL: `pnpm db:up` first.
- A failure in `scripts/*.test.mjs` usually means a list is out of step:
  the registry, the route table, the generator's anchors or the agent
  config copies (`pnpm agents:sync` rewrites those).
- A changed route changes `apps/api/openapi.json`: `pnpm --filter api
openapi` rewrites it, and `pnpm verify` fails until it is committed.
- Formatting is `pnpm format`, never by hand.

Report what you ran and what it printed. A check you did not run is not a
check that passed.
