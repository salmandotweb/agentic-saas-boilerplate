# Deploy with Docker Compose

`compose.yaml` runs the whole product on one machine from the repository's two
images, as production runs it: PostgreSQL 18, the pre-deploy step, the API, the
worker and the web app. Only the web app is published. It proxies `/api/v1` to
the API, so the product has one public origin and a host-only session cookie.
Railway has its own runbook in [`../railway`](../railway/README.md).

## From a clone to a running product

You need a machine with Docker Engine 25 or later and its Compose plugin, plus
`git` and `openssl`.

```sh
git clone <your-repository-url> acme && cd acme/deploy/compose
cp .env.example .env
openssl rand -hex 32                   # twice: POSTGRES_PASSWORD, RUNTIME_DATABASE_PASSWORD
echo "k1:$(openssl rand -base64 32)"   # APP_ENCRYPTION_KEY
${EDITOR:-vi} .env                     # paste them; set PUBLIC_URL and RESEND_API_KEY
docker compose up --build --detach --wait
```

`up` returns once PostgreSQL, the API, the worker and the web app are healthy
and `migrate` has exited 0; `docker compose ps --all` shows each. The product is
then at `PUBLIC_URL`. The example's `http://localhost:3000` works as it is for a
look on the machine itself. For anything else set `PUBLIC_URL` to your
`https://` origin before building: the web image inlines it.

## What this does not handle

- **TLS.** Nothing here terminates it. Put a reverse proxy in front of
  `WEB_LISTEN` (`127.0.0.1:3000`) and serve `PUBLIC_URL` over https: the pages
  tell browsers to upgrade every request, so plain http works on `localhost`
  only. `TRUSTED_PROXY_HOPS` counts that proxy.
- **Backups.** The database is the `postgres-data` volume on this machine and
  nothing copies it elsewhere; `docker compose down -v` deletes it. A dump is
  `docker compose exec -T postgres pg_dump -U acme -Fc acme > acme.dump`.
- **Mail.** `RESEND_API_KEY` must be a real key, and the domain the mail comes
  from must be verified with Resend. The sender and the support address are
  code, not settings: `fromAddress` in
  `apps/api/src/modules/mail/mail.config.ts` and `SUPPORT_EMAIL` in
  `packages/shared/src/constants/app.ts`. Both ship on a placeholder domain.
  Set them to addresses on yours and build the images again: once
  `PUBLIC_URL` is not this machine, the API and the worker refuse to start
  on the placeholders.
- **The billing webhook.** Billing stays off until the five `DODO_PAYMENTS_*`
  values are set. Then register `<PUBLIC_URL>/api/v1/webhooks/dodo` with Dodo
  Payments yourself: a plan changes only when that webhook arrives.

## Upgrade

```sh
git pull
docker compose build
docker compose up --detach --wait
```

`up` replaces the services whose image changed. `migrate` runs first, and the
new API and worker start only once it has exited 0. If it fails they stay down
and `up` fails: read `docker compose logs migrate`. The old API and worker stop
before `migrate` starts, so expect a few seconds of failed requests.

## The same pieces on another host

CI runs this file on every pull request. The Fly.io and Render columns name the
documented feature each piece maps to; no configuration for them is kept or
tested here.

| Piece                                                                                        | Here, or any VPS with Compose | Fly.io (`fly.toml`)                                                         | Render                                                  |
| -------------------------------------------------------------------------------------------- | ----------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------- |
| Pre-deploy step: `node dist/database/predeploy.js` with the owner's `DATABASE_MIGRATION_URL` | the `migrate` service         | `[deploy] release_command`                                                  | the pre-deploy command (paid services)                  |
| API: the API image's default command, port 4000                                              | `api`                         | a process group in `[processes]`                                            | a web service or a private service                      |
| Worker: the API image with `node dist/worker.js`                                             | `worker`                      | a second process group                                                      | a background worker with that Docker command            |
| Web build arguments: `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_API_URL`, `API_INTERNAL_URL`       | `build.args` of `web`         | `[build.args]`                                                              | environment variables, which Render passes to the build |
| Health checks: `GET /api/v1/health` (API and worker), `GET /` (web)                          | the images' `HEALTHCHECK`     | `[[http_service.checks]]`, or `[checks]` for a group with no public service | `healthCheckPath` (web services only)                   |
