# ADR-012 · Hosting on Railway

**Status:** Accepted · **Date:** 2026-09-28 · **Scope refs:** 10 ·
**Related:** ADR-001, ADR-003, ADR-007

## Context

The template runs three processes — the web server, the API and the worker —
and one PostgreSQL database, which also holds the queues (ADR-003). A small
team wants to deploy them on every merge without running a cluster: managed
PostgreSQL with backups, private networking between services, health-checked
rollouts, a pre-deploy step for migrations, and configuration kept in the
repository rather than in a dashboard.

## Decision

- **Railway, one project**: `api`, `worker` and `web` built from this
  repository's Dockerfiles, and a Railway PostgreSQL 18 database. No Redis.
- **The project as code** in `.railway/railway.ts`, Railway's Infrastructure
  as Code format: the database, and for each service the Dockerfile, the
  watch paths, the start command, the pre-deploy command, the health check,
  the restart policy, the draining time and the variables that wire the
  services together. `railway config apply` makes Railway match the file;
  the keys only the operator has stay out of it.
- **Migrations at pre-deploy**: each API-image service runs
  `node dist/database/predeploy.js` before it starts: the migrations, under
  an advisory lock, then the runtime role's password (Railway runs one
  pre-deploy command, so the two are one script).
- **Health-gated rollouts** on `/api/v1/health` (API and worker) and `/`
  (web); **Wait for CI** on every service, so a failing commit never ships.
- **The web reaches the API over the private network** (`API_INTERNAL_URL`);
  browsers reach the API directly or through the web's `/api/v1` rewrite.
- **Plain Docker images**, built and pinned in CI as well: the host builds the
  same images anything else could run.

The runbook — first deploy, every variable, the pre-launch checks — is
[`deploy/railway/README.md`](../../../deploy/railway/README.md).

## Consequences

- A deploy is a merge; the database changes before the code that needs it,
  and traffic moves only to a healthy process.
- A change to the deployment itself is not a merge: Railway reads nothing
  from the repository when it deploys, so an edit to `.railway/railway.ts`
  takes effect when someone with the Railway CLI applies it.
- The platform features used are thin — a Dockerfile builder, a pre-deploy
  command, a health check, a private hostname, managed PostgreSQL — so leaving
  is a matter of reproducing those, not rewriting the application.
- Backups are the platform's to take and ours to turn on and try: the runbook
  names where the schedule is and what it keeps, and restoring one into a
  scratch database before launch is on the checklist, because a backup never
  restored is not yet one.
- One region, and scaling by replicas and a larger database; no multi-region
  story.
- Cost follows usage, with a usage alert as the guard.

## Alternatives considered

- **Fly.io or Render** — similar managed container platforms; either would do,
  with its own config format in place of `.railway/railway.ts`.
- **AWS (ECS or Fargate with RDS)** — the most control and the most to
  operate: networking, IAM, load balancers and secrets are all ours.
- **Vercel for the web with the API elsewhere** — excellent for Next.js, but
  two platforms, and the API and worker still need a container host.
- **Kubernetes** — far more machinery than three processes need.
- **A VPS with Docker Compose** — cheapest, and backups, TLS, rollouts and
  health checks become the team's to build.
- **One `railway.json` per service** — what this template shipped first.
  Railway deprecated the format: a new service cannot opt into it, and an
  existing one stops reading its file on 2027-01-01.

## Revisit when

- A first apply of `.railway/railway.ts` to a live project shows that a
  field does not do what its name says: the file was written from Railway's
  documentation and its SDK's types, and never applied (architecture 09 §
  Open items).
- The product needs several regions, data residency, or a compliance regime
  the platform cannot meet — then move the same images to a cloud provider's
  container service.
