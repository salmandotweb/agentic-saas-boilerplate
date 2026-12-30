# ADR-001 · One pnpm workspace, driven by Turborepo, with a version catalog

**Status:** Accepted · **Date:** 2026-09-28 · **Scope refs:** 10 ·
**Related:** ADR-002, ADR-012

## Context

The template is two applications — a Next.js web app and a NestJS API with
its worker — that share one contract: the Zod schemas, the wire types, the
enumerations, the problem codes. A change to that contract is only correct if
both sides change with it, in one review. Beside them sit a design system, the
shared lint and TypeScript configs, and scripts that check the whole
repository at once (the lint gate, the one-implementation guard).

Two further forces: builds and tests must be cached, or CI slows with every
package added; and a shared tool — TypeScript, Vitest, ESLint, Prettier, Zod,
React — at two versions in two workspaces is a class of bug where the same
code behaves differently depending on which app compiles it.

## Decision

- **One repository, one pnpm workspace**: `apps/*` and `packages/*`
  (`pnpm-workspace.yaml`), pnpm 10 pinned through `packageManager` and
  corepack, one lockfile, Node 24 (`.nvmrc`, `engines`).
- **Turborepo runs the tasks**: `build` depends on its dependencies' builds,
  so `@acme/shared` is compiled before the apps; `test` and `typecheck`
  depend on them too; every env var is listed in `turbo.json` `globalEnv`, so a
  cache entry is keyed by the environment that produced it; `dev` and the
  database tasks are never cached.
- **A pnpm catalog** in `pnpm-workspace.yaml` pins each shared tool once; a
  workspace declares `"typescript": "catalog:"`. A bump is one line, reviewed
  once.
- **Dependency direction**: `packages/*` never import `apps/*`, and the apps
  never import each other. `@acme/shared` is compiled to `dist/` and imported
  by subpath; `@acme/ui` ships TypeScript and CSS sources that each app
  compiles, with no barrel file.
- **Install scripts** run only for the packages `allowBuilds` names.
- **Repository-wide checks** live in `scripts/` and run in CI beside the
  per-workspace tasks (`pnpm guards`, `pnpm verify`).

## Consequences

- A rename in `packages/shared` is a type error in both apps in the same
  change, not a runtime surprise after a deploy.
- After changing `@acme/shared`'s exports it must be rebuilt
  (`pnpm --filter @acme/shared build`) and a running API restarted; `pnpm dev`
  builds it first.
- Docker builds use `turbo prune <app> --docker` so an image installs only
  what its app needs and a change elsewhere does not invalidate its layers
  (architecture 09).
- One lockfile means one place for dependency conflicts, and Dependabot
  groups minor and patch bumps across every workspace.
- Turborepo's remote cache is optional (a `TURBO_TOKEN` secret); CI restores a
  local cache saved only from `main`.

## Alternatives considered

- **Separate repositories with a published contract package** — every wire
  change becomes a release, a version bump and two pull requests; the
  contract drifts between them.
- **Nx** — more capable (generators, affected graphs), more to learn and
  configure; Turborepo's task graph and cache cover what this size needs.
- **npm or Yarn workspaces** — slower installs and weaker strictness about
  undeclared dependencies than pnpm's isolated `node_modules`.
- **No catalog, versions per workspace** — the drift the catalog exists to
  prevent.

## Revisit when

- Uncached CI time passes what a team will wait for, or the repository grows
  teams that need separate ownership and release cadences — then consider Nx's
  affected graph, or splitting a package out behind a published version.
