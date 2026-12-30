# Contributing

Thanks for helping. This page is the short version; the rules of the code
base are in [`AGENTS.md`](AGENTS.md), and they apply to people and coding
agents alike.

## Set up

```bash
node scripts/bootstrap.mjs --keep-name
pnpm dev
```

That needs Node 24 and a running Docker, and nothing else. `--keep-name`
sets the template up without renaming it, which is what a contribution to
the template itself wants.

## Make a change

1. **Start from the scope.** A change in behaviour starts in the area's file
   under [`docs/scope/`](docs/scope/README.md), and a new name — a route, a
   permission, an id prefix, an env var — goes into
   [`docs/architecture/00-registry.md`](docs/architecture/00-registry.md)
   before the code uses it.
2. **Keep the two guarantees.** Every query on a tenant table runs in its
   Workspace's scope, and the audit log is only ever appended to. A change
   that makes either conditional is a defect.
3. **Test what you change.** A spec beside the code, and an end-to-end suite
   in `apps/api/test` for anything a route or the database does.
4. **Check it.**

   ```bash
   pnpm verify:fast   # while working: guards, then what your change touches
   pnpm verify        # before you push: everything CI's main job runs
   pnpm test:e2e      # anything a route or the database does
   ```

## Commits and pull requests

- Commits follow [Conventional Commits](https://www.conventionalcommits.org):
  `feat:`, `fix:`, `docs:`, `chore:` and so on. The commit hook checks the
  message, and lints and formats the staged files.
- One change per pull request, with what it does and how you checked it in
  the description. A change to a screen says which real products you looked
  at for it, and shows its new states in `/design-system`.
- A migration is generated, never written by hand or edited once committed:
  `pnpm --filter api db:generate --name <change>`, then commit it with the
  schema file it came from.

## Reporting a security problem

Please do not open a public issue for one. See [`SECURITY.md`](SECURITY.md).
