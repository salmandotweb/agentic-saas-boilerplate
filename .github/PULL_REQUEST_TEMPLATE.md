## What this changes

<!-- What a user or a developer can do now that they could not before. -->

## How it was checked

<!-- The commands you ran and what they printed. A check you did not run is not a check that passed. -->

- [ ] `pnpm verify`
- [ ] `pnpm test:e2e` (anything a route or the database does)

## Checklist

- [ ] New names are in `docs/architecture/00-registry.md`
- [ ] A schema change has its generated migration, and a new tenant table its row-level security
- [ ] Every tenant query runs in its Workspace's scope; audit events are only appended
- [ ] A changed screen shows its new states in `/design-system`, and says which real products informed it
- [ ] The scope file under `docs/scope/` says what changed
