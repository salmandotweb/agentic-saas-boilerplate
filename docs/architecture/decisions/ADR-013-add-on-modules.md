# ADR-013 · Optional features are modules a generator adds, never code a script removes

**Status:** Accepted ·
**Date:** 2026-12-30 · **Scope refs:** 10 (cross-cutting) · **Related:** ADR-002, ADR-005, ADR-006, ADR-007, ADR-009

## Context

A product started from this template wants some features and not others. The
first idea is a setup step that deletes what is unwanted. It does not hold:
a feature here is not a directory, it is a set of names registered across the
code base. AI generations are named in about ninety files and billing in about
a hundred and thirty — the plan table, the session envelope, the role walk,
the row-level security suite, the registry, the public docs, the gallery. A
remover has to un-register each of them without breaking the lists the two
guarantees are tested through, and it has to keep doing so after every change
to the template. Nothing checks a remover until someone runs it.

Adding is the opposite case. `pnpm gen:resource` already adds a tenant
resource end to end — files from templates, a row in every list, the migration
with row-level security — and its guard test runs every edit against the
repository on each CI run, so a refactor that moves an anchor fails there
rather than on a user's first run. An optional feature can be shipped the same
way: absent from the template, installed whole.

## Decision

**What stays built in.** Accounts and sessions (auth), Workspaces with Members
and roles, the append-only audit log, Projects (the example resource), AI
generations and billing. They are what the two guarantees, the plan model and
the worked examples are made of, and the template is tested with all of them
present. There is no command that removes one; `docs/PROJECT.md` § 6 says how
to leave one unused.

**What is optional is a module.** A module is a directory,
`scripts/templates/modules/<name>/`, holding `module.mjs` (its manifest) and
its template files. `pnpm add:module <name>` (`scripts/add-module.mjs`)
installs it; `--dry-run` lists what it would write and `--list` what there is
to install. `node scripts/bootstrap.mjs --with <module,...>` installs modules
right after the rename, so a new project starts with them.

**What a module owns** — and nothing else may it write:

| Part            | Where                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------------------ |
| API module      | `apps/api/src/modules/<name>/`: module, controller, service, repository, config, `core/`, `dto/`, unit specs |
| Table           | `apps/api/src/database/schema/<name>.ts`, and one generated migration with its security SQL appended         |
| Shared schemas  | `packages/shared/src/schemas/<name>.ts` and its test                                                         |
| Web feature     | `apps/web/features/<name>/`                                                                                  |
| Env keys        | its keys in the five places `.agents/skills/add-env-var` lists                                               |
| Registry rows   | its rows of `docs/architecture/00-registry.md`                                                               |
| Tests           | `apps/api/test/<name>.e2e-spec.ts`, with a cross-Workspace refusal for every route it adds                   |
| Its own account | `docs/modules/<name>.md`: what it does, its routes, its limits, how to set it up                             |

**How it registers.** A module adds an entry to a list the code base already
keeps — an id prefix, audit events, permissions, an item kind, the API module
list, a plan limit, the role walk's tables, the isolation suite's rows, the
env schema, the registry — through the same helpers the resource generator
uses (`scripts/codegen.mjs`: `intoBlock`, `intoTable`, `chain`, `securitySql`),
and takes the resource generator's own registrations (`edits` in
`scripts/gen-resource.mjs`) wherever it is registering a tenant resource. It
never rewrites the body of a built-in function and never deletes a line. A
feature that cannot be expressed as files plus list entries is not a module:
it is a change to the template.

**What holds it.**

- Nothing is written unless every edit applies: an edit returns the new text
  or null, and one null stops the run with the file named.
- `scripts/add-module.test.mjs` runs every module's every edit against the
  repository as it is, renders every template, and fails on a template the
  manifest does not use and on an env key missing from any of the five places
  — on every CI run, with no module installed.
- An installed module is ordinary code: `pnpm verify` and `pnpm test:e2e` hold
  it to the same suites as the built-in features, the role walk and the
  row-level security suite included, which read the routes and the tables
  themselves.
- An optional provider is off when its keys are unset: every route that needs
  it answers `409 provider_unavailable`, and the suites run that way.

**The first module is `uploads`**: files a Workspace owns, sent straight to an
S3-compatible bucket through a presigned request signed in the API with no
vendor SDK (`docs/modules/uploads.md`, once installed).

## Consequences

- A product carries only the optional features it asked for, and each arrives
  correct by the two guarantees: its table has row-level security from its
  first migration and its routes are walked by the existing suites.
- The template's own `pnpm verify` never runs a module's code — only its edits
  and its templates' rendering. A module is proved by installing it into a
  copy of the repository and running `pnpm verify` and `pnpm test:e2e` there;
  that proof is manual and is repeated when a module or a list it registers in
  changes shape.
- Installing is one-way. There is no `remove:module`; an installed module is
  removed the way any feature is, by hand, with git as the undo. Install on a
  clean tree.
- A module is a snapshot of the template's conventions. When a convention
  changes, the modules' templates change with it, in the same change — the
  guard test catches a moved anchor, not a template that has gone stale in
  style.
- Every list a module registers in is one more anchor a refactor can move. The
  guard names the file when it does.
- The built-in features stay coupled to the template. A product that does not
  sell plans or call a model still ships their code, unused.

## Alternatives considered

- **A remover (`init:project --without ai,billing`).** Loses to the count
  above: hundreds of coordinated deletions per feature, checked by nothing
  until run, broken by any refactor of what it deletes.
- **Feature flags or env switches.** The code stays and so does its surface;
  ADR-007 keeps feature switches out of the environment, and a flag that
  makes isolation or a route conditional is the defect `AGENTS.md` names.
- **Packages (`@acme/uploads` on a registry).** A feature here spans a
  migration, the API, shared schemas, the web and the registry; a package can
  carry code but not the registrations, and versioning it against a template
  every project has edited is not tractable. Generated source the project
  owns is.
- **Making the built-ins modules too.** The right end state if the list of
  modules grows, and a large change to the template's own tests today. Not
  now; see below.

## Revisit when

A third module exists, or users ask for a template without AI or billing more
than they ask for a new module: then extract a built-in feature into a module
— billing first, it has the cleanest seam (ADR-011) — and let `bootstrap`
install it by default.
