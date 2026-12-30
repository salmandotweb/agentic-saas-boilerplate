# Railway deployment

Acme runs on [Railway](https://railway.com) as one project with four
services: `api`, `worker` and `web`, built from this repository's
Dockerfiles, and a Railway PostgreSQL database (the code is tested on
PostgreSQL 18). There is no Redis: the queues live in PostgreSQL (ADR-003),
and so does everything else (ADR-012).

One file declares the whole project:
[`.railway/railway.ts`](../../.railway/railway.ts), in Railway's
Infrastructure as Code format. `railway config plan` prints what applying it
would change, and `railway config apply` makes the change.

Nothing here was run against a live Railway project while it was written.
The file is typechecked against Railway's SDK and compared with the
Dockerfiles and the env schemas on every push (`pnpm guards`), which is as far
as a check without a project goes. Every statement about Railway comes from
its documentation or, where this page says so, from the SDK's types. Where
neither answers a question, this page says so and gives the check to run.

## What the file declares

The database, named `Postgres`, and the three services:

| Setting              | `api`                             | `worker`                          | `web`                          |
| -------------------- | --------------------------------- | --------------------------------- | ------------------------------ |
| Dockerfile           | `apps/api/Dockerfile`             | `apps/api/Dockerfile`             | `apps/web/Dockerfile`          |
| Start command        | `node dist/main.js`               | `node dist/worker.js`             | `node apps/web/server.js`      |
| Pre-deploy command   | `node dist/database/predeploy.js` | `node dist/database/predeploy.js` | none                           |
| Health check path    | `/api/v1/health`                  | `/api/v1/health`                  | `/`                            |
| Health check timeout | 300 seconds                       | 300 seconds                       | 180 seconds                    |
| Restart policy       | on failure, 10 retries            | on failure, 10 retries            | on failure, 10 retries         |
| Draining time        | 30 seconds                        | 150 seconds                       | 30 seconds                     |
| Deploys from         | `main`, once CI has passed        | `main`, once CI has passed        | `main`, once CI has passed     |
| Public domain        | no                                | no                                | yes ([Origins](#origins))      |
| Variables            | [the wiring](#set-by-the-file)    | [the wiring](#set-by-the-file)    | [the wiring](#set-by-the-file) |

The table describes the file: change the file, not a service's settings.
Each service also lists the paths a push has to touch for it to be rebuilt,
and no service has a root directory, because each Dockerfile builds from the
repository root.

**It is the whole project.** Railway's reference says that leaving a
resource out of the file means deleting it, and that the file owns every
variable on its services: one that exists on Railway has to be declared,
preserved or ignored. So whatever you add by hand, a variable or a service,
goes into the file too, or expect the next apply to remove it. Read the plan
before every apply: the CLI marks what it would delete. Never apply a plan
that deletes or replaces `Postgres` or its volume.

**Railway reads nothing from it when it deploys.** The CLI evaluates the file
on your machine, so an edit takes effect when it is applied, not when it is
pushed. A push still deploys the code.

**What it leaves to you**, in the dashboard or with the CLI:

- The keys only you have: mail, OAuth, billing and the model providers
  ([Yours to set](#yours-to-set)). The file lists them under `ignore`, so an
  apply neither writes nor removes them. `ignore` rather than Railway's
  `preserve()`, which keeps a value that already exists: most of these are
  optional and may never be set.
- The domain Railway generates for `web`, which Railway keeps out of the
  file, and the DNS records of a domain of your own.
- Backups, usage alerts and everything else about the database
  ([Backups and restore](#backups-and-restore)).
- Any `RAILWAY_*` variable.

**The pre-deploy step.** The API and the worker run the same image and the
same step, `node dist/database/predeploy.js` (Railway runs one command there):
the migrations, under an advisory lock, so two rollouts overlapping is safe,
then the runtime role's password from `DATABASE_URL`. Both halves are
idempotent, so whichever service deploys first leaves the runtime role able
to log in. A step that exits non-zero stops that deploy. Each service keeps
its own step because that is what holds its new code back until the schema it
needs exists.

**Draining.** Railway's default gives a replaced deployment no time between
`SIGTERM` and `SIGKILL`, which cuts every request and job in flight. Thirty
seconds lets the API and the web app finish their requests. The worker gets
150, above the 120 seconds a model provider may stay silent
(`AI_PROVIDER_TIMEOUT_MS`), so a provider call in flight ends by itself;
raise both together. A job still running after that is killed and picked up
again once its lock expires, and processors converge (architecture 06).

The worker serves `/api/v1/health` on its own `PORT` and nothing else: no
feature route is mounted there.

### Taken from the SDK's types

Railway's reference page documents most of what the file uses: the GitHub
source, the Dockerfile build and its watch paths, the start and pre-deploy
commands, the health check, variables and references, generated secrets, a
domain with its port, and the `ignore` list. The rest comes from the type
declarations of the `railway` package (3.26), which say that a field exists
and not what Railway does with it. After the first apply, look for each in
the dashboard:

| In the file                               | Should show in the service's settings as | If it does not                                                                                                            |
| ----------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `deploy.restartPolicyType`, `…MaxRetries` | Restart policy: on failure, 10 retries   | Set it in the settings                                                                                                    |
| `deploy.drainingSeconds`                  | Draining time: 30, 150 and 30 seconds    | Set `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` on the service to the same number: Railway documents it, and the file leaves it |
| `checkSuites: true` on the GitHub source  | Wait for CI: on                          | Turn it on in the settings, so a commit that fails `.github/workflows/ci.yml` never ships                                 |

The type of `checkSuites` carries no description: its name is the check
suites Railway's page on Wait for CI speaks of, and that is all that ties the
two together. If a later plan wants to undo a setting you made by hand, the
file's field is the wrong one for it: take the field out of the file rather
than apply.

Three more things rest on the SDK rather than on the reference page:

- **The database's version.** `postgres("Postgres")` asks for Railway's
  PostgreSQL 18 image, the version the code is tested on. The plan's line for
  `Postgres` shows what it would create.
- **A reference inside a longer value**, such as
  `http://${{api.RAILWAY_PRIVATE_DOMAIN}}:4000`. Railway documents the
  `${{service.VARIABLE}}` syntax for variables, and the SDK's README shows
  it inside a string.
- **A generated secret with text around it**, `k1:…=`. Railway documents
  that for templates, and its reference page shows a generator alone.

[Verify the deploy](#verify-the-deploy) checks all of these.

## Origins

Sign-in works only when the web app receives the cookie the API sets, and a
production API refuses to start on values that cannot do that
(`apps/api/src/config/env.ts`).

**One origin, which is what the file declares.** Only `web` has a public
domain. Browsers, OAuth providers and the billing webhook reach the API
through the web app's `/api/v1` proxy, which forwards to `api` over the
private network. `<origin>` is the web's public origin, with no trailing
slash:

| Service            | Variable                | Value                                         |
| ------------------ | ----------------------- | --------------------------------------------- |
| `api` and `worker` | `APP_URL`               | `<origin>`                                    |
| `api` and `worker` | `API_URL`               | `<origin>`                                    |
| `api` and `worker` | `CORS_ORIGIN`           | `<origin>`                                    |
| `api` and `worker` | `SESSION_COOKIE_DOMAIN` | unset                                         |
| `web`              | `NEXT_PUBLIC_SITE_URL`  | `<origin>`                                    |
| `web`              | `NEXT_PUBLIC_API_URL`   | `<origin>`                                    |
| `web`              | `API_INTERNAL_URL`      | `http://${{api.RAILWAY_PRIVATE_DOMAIN}}:4000` |

`ORIGIN` at the top of the file chooses `<origin>`:

- **Empty**, the domain Railway generates for `web`: the file writes
  `https://${{web.RAILWAY_PUBLIC_DOMAIN}}`, so the value follows the domain.
- **Your own**, such as `"https://app.example.com"`: the file writes it into
  all five variables and attaches its host to `web`. Use this as soon as the
  product has a domain: Railway's documentation does not say which of two
  domains `RAILWAY_PUBLIC_DOMAIN` holds. A `*.up.railway.app` address is
  Railway's, not yours: the file refuses it here.

This is the only setup that works on domains Railway generates: two
`*.up.railway.app` hosts share no parent a browser accepts a cookie for.

**Two origins.** The API has a public domain of its own, and both are custom
domains under one parent (`app.example.com` and `api.example.com`). The file
does not declare this setup, so it takes an edit: give `api` a
`domains: [{ domain: "api.example.com", port: 4000 }]`, write the values
below in place of the ones it sets, drop `API_INTERNAL_URL`, and set
`SESSION_COOKIE_DOMAIN` by hand on `api` and `worker`, which the file leaves
alone.

| Service            | Variable                | Value                     |
| ------------------ | ----------------------- | ------------------------- |
| `api` and `worker` | `APP_URL`               | `https://app.example.com` |
| `api` and `worker` | `API_URL`               | `https://api.example.com` |
| `api` and `worker` | `CORS_ORIGIN`           | `https://app.example.com` |
| `api` and `worker` | `SESSION_COOKIE_DOMAIN` | `.example.com`            |
| `web`              | `NEXT_PUBLIC_SITE_URL`  | `https://app.example.com` |
| `web`              | `NEXT_PUBLIC_API_URL`   | `https://api.example.com` |
| `web`              | `API_INTERNAL_URL`      | unset                     |

Every other subdomain of the parent then receives the session cookie too.
The rest of this page describes the one-origin setup.

## First deploy

Before you start:

- **The Railway CLI, 5.42.1 or newer** (`railway --version`): the SDK this
  repository pins refuses an older one.
- **`pnpm install` in this repository.** The CLI evaluates the file with the
  `railway` package, which is a root dev dependency.
- **The repository on GitHub**, with Railway's GitHub App allowed to read it
  and your GitHub account connected to Railway.
- **[Mail](#mail) done and pushed.** A production API on a public origin
  refuses to start on the template's placeholder sender, and that is code.

Then:

1. **Name the repository.** In `.railway/railway.ts`, set `REPOSITORY` to
   `"owner/name"`. The file refuses to plan until you do. If the product has
   a domain already, set `ORIGIN` too ([Origins](#origins)). Commit and push.
2. **Sign in and make the project.**

   ```bash
   railway login
   railway init --name <product>   # or: railway link, for a project that exists
   ```

3. **Read the plan.** `railway config plan` changes nothing. On a new
   project it should add the database `Postgres` and the services `api`,
   `worker` and `web` with their variables, and change or delete nothing.
   Variable values are hidden.
4. **Apply it.** `railway config apply` shows the plan again and asks. It
   creates the database and the services with their settings and their
   wiring, and generates the two secrets ([Set by the file](#set-by-the-file)).
5. **Set your keys.** `RESEND_API_KEY` on `api` and on `worker`, and
   whichever optional ones you use ([Yours to set](#yours-to-set)). In each
   service's **Variables** tab, or from a terminal. Each command reads the
   value from standard input, which keeps it out of your shell history: paste
   it, press Enter, then Ctrl-D (Ctrl-Z and Enter on Windows).

   ```bash
   railway variable set RESEND_API_KEY --stdin --service api --skip-deploys
   railway variable set RESEND_API_KEY --stdin --service worker --skip-deploys
   ```

6. **Give `web` its address.**
   - Railway's domain: `railway domain --service web --port 3000`, or in the
     service's settings, **Networking → Public Networking → Generate
     Domain**.
   - Your own, with `ORIGIN` set: the apply attached it. Add the `CNAME` and
     `TXT` records Railway shows for it in the same place, or with
     `railway domain status <domain>`.
7. **Deploy all three with everything in place.**

   ```bash
   railway redeploy --service api --yes
   railway redeploy --service worker --yes
   railway redeploy --service web --yes
   ```

   `api` and `worker` each run the pre-deploy step first, which creates the
   schema and the runtime role's login. The web build records
   `API_INTERNAL_URL` and calls nothing: Railway's private network is not
   reachable during a build.

8. Run [Verify the deploy](#verify-the-deploy), which starts with the checks
   this page could not make.

**Deployments that fail before step 7 are expected.** Railway's pages do not
say whether an apply starts a new service's first deployment. One started
before steps 5 and 6 fails, and says why: `api` and `worker` refuse to start
without `RESEND_API_KEY`, and the web image does not build without the
address its pages are served at. Redeploying a failed deployment is
documented. If a service has no deployment at all to redeploy, start one from
the dashboard's command palette with **Deploy Latest Commit**.

**If Railway will not generate the domain yet.** Its documentation does not
say whether a service can be given a domain before a deployment of it has
succeeded. If step 6 refuses, set `ORIGIN` to the stand-in
`"http://localhost:3000"`, which the API accepts as a rehearsal and the file
attaches to nothing, apply, and redeploy the three. Generate the domain once
`web` is up, set `ORIGIN` back to `""`, apply, and redeploy the three again.

The web's two `NEXT_PUBLIC_*` values are inlined into the browser bundle
when the image builds, and `API_INTERNAL_URL` is recorded in the proxy's route
table then too: changing any of the three takes a redeploy of `web`, not a
restart.

Railway's page on `railway link` says the link is kept in a `.railway`
directory. If `git status` shows a file there beside `railway.ts` after
linking, it is your machine's and not the project's: leave it out of the
commit.

## Variables

Secrets stay in Railway variables, never in the repository.

### Yours to set

The file lists each of these under `ignore` and never touches it. A variable
that is in neither this table nor the next is one the file owns and does not
declare: add it to the file first, under `ignore` or in a service's `env`.

| Service            | Variable                                   | Value                                                                                                                                                               |
| ------------------ | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `api` and `worker` | `RESEND_API_KEY`                           | Required in production: every account mail goes through Resend. Verify your sending domain in Resend first ([Mail](#mail))                                          |
| `worker`           | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`      | Optional: the model providers you use. The worker's alone: the API never calls a model                                                                              |
| `api` and `worker` | `MODEL_PROVIDERS_CONFIGURED`               | The providers the worker holds a key for, comma-separated (`anthropic,openai`), so the API refuses a generation no worker could run; empty turns AI generations off |
| `worker`           | `AI_PROVIDER_TIMEOUT_MS`                   | Optional: how long a provider stream may stay silent, in milliseconds. `120000` when unset, at most `300000`; keep the worker's draining time above it              |
| `api`              | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Optional: GitHub sign-in ([OAuth sign-in](#oauth-sign-in))                                                                                                          |
| `api`              | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Optional: Google sign-in                                                                                                                                            |
| `api` and `worker` | `DODO_PAYMENTS_*`                          | Optional: billing, all five set together ([Billing](#billing))                                                                                                      |
| `api` and `worker` | `SESSION_COOKIE_DOMAIN`                    | Unset, unless the API has a public subdomain of its own ([Origins](#origins))                                                                                       |
| every service      | `RAILWAY_DEPLOYMENT_DRAINING_SECONDS`      | Unset, unless a service's settings do not show the file's draining time ([Taken from the SDK's types](#taken-from-the-sdks-types))                                  |

### Set by the file

Nothing to type: `railway config apply` writes these. Changing one means
changing the file.

| Service            | Variable                            | Value                                                                                                                                                                                |
| ------------------ | ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `api` and `worker` | `NODE_ENV`                          | `production`                                                                                                                                                                         |
| `api`              | `RUNTIME_DB_PASSWORD`               | Generated on the first apply, 64 hex characters: `DATABASE_URL` embeds it, and a character a URL gives a meaning to would make the URL unreadable. The code never reads it by name   |
| `api`              | `DATABASE_URL`                      | `postgresql://acme_runtime:${{RUNTIME_DB_PASSWORD}}@${{Postgres.PGHOST}}:${{Postgres.PGPORT}}/${{Postgres.PGDATABASE}}`: the runtime role, which owns no table and cannot bypass RLS |
| `worker`           | `DATABASE_URL`                      | `${{api.DATABASE_URL}}`: the API's own, so the two can never log in differently                                                                                                      |
| `api` and `worker` | `DATABASE_MIGRATION_URL`            | `${{Postgres.DATABASE_URL}}`: the owner, read by the pre-deploy step alone ([The owner credential](#the-owner-credential))                                                           |
| `api`              | `APP_ENCRYPTION_KEY`                | Generated on the first apply: `k1:` and the base64 of 32 random bytes. Not sealed, because rotating it needs the current value ([Rotating the app key](#rotating-the-app-key))       |
| `worker`           | `APP_ENCRYPTION_KEY`                | `${{api.APP_ENCRYPTION_KEY}}`                                                                                                                                                        |
| `api` and `worker` | `APP_URL`, `API_URL`, `CORS_ORIGIN` | The public origin ([Origins](#origins)). Required in production on both: the worker reads the same settings                                                                          |
| `api`              | `TRUSTED_PROXY_HOPS`                | `1`, then check it ([The client address](#the-client-address)). Required in production                                                                                               |
| `worker`           | `TRUSTED_PROXY_HOPS`                | `0`: it takes no traffic. Required in production                                                                                                                                     |
| `api` and `worker` | `PORT`                              | `4000`: pinned, so `API_INTERNAL_URL` can name the API's and Railway's health check finds the worker's                                                                               |
| `web`              | `NEXT_PUBLIC_SITE_URL`              | The public origin. Needed when the image builds                                                                                                                                      |
| `web`              | `NEXT_PUBLIC_API_URL`               | The origin browsers reach the API at: the public origin. Needed when the image builds                                                                                                |
| `web`              | `API_INTERNAL_URL`                  | `http://${{api.RAILWAY_PRIVATE_DOMAIN}}:4000`: the web server's own route to the API, over the private network. Needed when the image builds and when it runs                        |
| `web`              | `PORT`                              | `3000`: the image's own port, pinned so the health check and the public domain use it                                                                                                |

Railway's reference says a generated secret is made on the first apply in
each environment and kept on later ones, so the file never holds either
value. Both can be read in the `api` service's **Variables** tab. Keep a
copy of `APP_ENCRYPTION_KEY` where you keep secrets: billing's link between
a subscription and its Workspace is signed with it.

Every application variable is also declared in `apps/api/src/config/env.ts`
or `apps/web/lib/env.ts`, documented in its `.env.example`, and listed in the
root `turbo.json` `globalEnv` (ADR-007). `pnpm guards` fails on a variable of
an `.env.example` that the file neither sets nor ignores.

### The owner credential

`DATABASE_MIGRATION_URL` owns every table and bypasses row-level security.
Only the pre-deploy step reads it, and both services run that step, so both
need it. Railway hands a pre-deploy command its service's variables, so the
credential is also in the environment of the running `api` and `worker`
processes, which never read it. The Compose deployment keeps it in a one-shot
`migrate` service instead (`deploy/compose`). Railway orders deployments by
their references only when they start together, and says a push deploys each
service independently, so that shape is not used here.

### The client address

Rate limits, the sign-in lockout and the sessions list use the caller's
address, which the API reads from `X-Forwarded-For` through
`TRUSTED_PROXY_HOPS` proxies. Too low, and every caller shares one address
and one rate limit. Too high, and a caller chooses its own. Railway's
documentation does not list `X-Forwarded-For` among the headers its edge
sets, so `1` is a starting value to check, not a confirmed one:

1. Sign in, open `<origin>/account/security` and compare the session's
   address with your own public address.
2. Sign in again with a forged header, then look at the new session:

   ```bash
   curl -i <origin>/api/v1/auth/login \
     -H 'Origin: <origin>' -H 'X-Requested-With: acme-web' \
     -H 'Content-Type: application/json' -H 'X-Forwarded-For: 203.0.113.7' \
     --data '{"email":"<you>","password":"<password>"}'
   ```

| The sessions list shows             | Meaning                                    | Do                                                                                 |
| ----------------------------------- | ------------------------------------------ | ---------------------------------------------------------------------------------- |
| your address, both times            | the edge sets the header                   | keep `1`                                                                           |
| `203.0.113.7` for the forged one    | the edge passes a caller's header through  | set `0` in the file and apply: every caller then shares one address and rate limit |
| a private address, the same for all | the edge sends no `X-Forwarded-For` at all | `1` and `0` behave alike: every caller shares one rate limit                       |

In the last two cases the per-address limits no longer tell callers apart:
put the product behind a proxy that sets the header before real customers.
The web app's proxy passes the header on and adds no entry, so it is not a
hop.

## Providers

### Mail

1. Verify your sending domain in Resend, and create an API key for
   `RESEND_API_KEY`.
2. Set `fromAddress` in `apps/api/src/modules/mail/mail.config.ts` to an
   address on that domain, and `SUPPORT_EMAIL` and `APP_TAGLINE` in
   `packages/shared/src/constants/app.ts` to your own. They are code, not
   variables: commit and push them.

A production API or worker on a public origin refuses to start while the
sender or the support address is still on the template's placeholder domain.

### OAuth sign-in

Each provider is optional, and its button is hidden while its two variables
are unset. Register these callback URLs with the provider:

| Provider | Callback URL                                 |
| -------- | -------------------------------------------- |
| GitHub   | `<origin>/api/v1/auth/oauth/github/callback` |
| Google   | `<origin>/api/v1/auth/oauth/google/callback` |

`<origin>` is `API_URL`: the public origin in the one-origin setup, the
API's own in the two-origin one.

### Billing

Set all five `DODO_PAYMENTS_*` variables or none (`apps/api/.env.example`
names them). With none, Settings → Billing says upgrades aren't available
yet.

1. In Dodo Payments, create two subscription products for Pro, one billed
   monthly and one yearly: their ids are the two `…_PRODUCT_ID` variables.
2. Create a webhook endpoint at `<origin>/api/v1/webhooks/dodo`, subscribed
   to the subscription events. Its signing secret, which starts with `whsec_`,
   is `DODO_PAYMENTS_WEBHOOK_SECRET`.
3. Use the test origin (`https://test.dodopayments.com`) and test-mode
   products until you go live.

A plan changes only when the webhook says so (ADR-011).

## Verify the deploy

After the first deploy, and after any change to the file, an origin, a
domain or a provider:

1. **The plan.** `railway config plan` answers that the configuration is up
   to date. A second plan that wants to change something the first apply just
   set, a generated secret above all, means the file and Railway disagree
   about it: do not apply, and compare with `railway config pull` written to
   a scratch copy of the repository.
2. **The settings.** Each row of
   [Taken from the SDK's types](#taken-from-the-sdks-types) shows in the
   dashboard. All three services are running, which also says the two
   generated secrets and the composed `DATABASE_URL` have the form the code
   accepts: the API refuses to start on any other and names the variable.
3. **Health.** `curl -s <origin>/api/v1/health` answers `200` with
   `database` and `queue` up. It reaches the API through the web's proxy, so
   it checks that route too. The worker has no public address: its check is
   the one Railway runs, and its result is on the deployment.
4. **Sign-up and mail.** Sign up at `<origin>/sign-up` with a real address.
   The verification mail arrives from your sender, and its link opens
   `<origin>/verify` and lets you into the product. That one mail crossed the
   API, the queue, the worker and Resend; the worker's log has its `job ok`
   line on the `mail` queue.
5. **The session.** Reload, then sign out and in again. Landing back on the
   sign-in page after a correct password means the cookie is not reaching the
   web app: re-read [Origins](#origins).
6. **The client address.** Run [the check](#the-client-address).
7. **OAuth**, when configured: sign in with each provider from
   `<origin>/sign-in`. A provider's "redirect URI mismatch" names the callback
   URL it was sent: register exactly that.
8. **Billing**, when configured: in test mode, buy Pro from Settings →
   Billing. The page says it is finishing, then shows Pro once the webhook
   has arrived and the worker has logged `job ok` on the `billing` queue. A
   delivery the API answers `401` has the wrong signing secret.
9. **Failed jobs.** On the worker (`railway ssh`),
   `node dist/queue/failed-jobs.js` prints an empty list for every queue.

## Deploys and restarts

- **A deploy.** A push to `main` builds the services whose watch paths
  changed, once the commit's checks have passed. `api` and `worker` run the
  pre-deploy step, the new process starts, Railway moves traffic once its
  health check answers, and the old process gets `SIGTERM` and its draining
  time.
- **A change to the deployment.** Edit `.railway/railway.ts`, run
  `railway config plan`, read it, then `railway config apply`. A push alone
  changes nothing about a service's settings or variables. Railway's
  `railwayapp/config` GitHub Action can post the plan on a pull request and
  apply it on merge; this repository does not set it up.
- **Migrations run while the old code still serves.** A migration must be
  safe for it: add a column nullable or with a default, backfill, and drop
  what no running code reads only in a later release (architecture 03 §
  Migrations).
- **PostgreSQL restarts.** A running process keeps running: requests and
  jobs fail until the database answers again, the health check reports `503`
  meanwhile, and the pools reconnect by themselves. A process that starts
  while the database is away waits up to 60 seconds for it before it exits,
  so the restart policy's ten retries span a restart of the database rather
  than being spent in its first seconds.
- **A crash.** Railway restarts a failed process up to the restart policy's
  ten retries.

## Rolling back

Roll back from a service's deployment list: the menu at the end of an
earlier deployment. Railway restores that deployment's image and its
variables. Roll `api` and `worker` back together: they are one image.

- **The database does not roll back.** Migrations only go forward, and an
  older image's pre-deploy step applies nothing to a schema that is ahead of
  it. Railway's documentation does not say whether that step runs on a
  rollback at all.
- **So the older code must run on the newer schema**, which the rule above
  guarantees for the release before a migration: it was the code running
  while that migration was applied. Rolling back across a release that
  dropped or renamed something is not safe. Ship a fix forward, or restore a
  backup.
- **Variables go back too.** A secret rotated since that deployment returns
  to its old value: set it again, and redeploy.
- A deployment older than your plan's retention cannot be restored.

## Backups and restore

Nothing in this repository turns backups on: check them in Railway.

**Turn the schedule on.** Open the `Postgres` service's **Backups** tab.
Railway's documentation says a PostgreSQL from its template in a Pro or
Enterprise workspace starts with the daily, weekly and monthly schedules on,
and that elsewhere none is. Look rather than assume, and choose what to keep:

| Schedule | Taken         | Kept    |
| -------- | ------------- | ------- |
| Daily    | every 24 h    | 6 days  |
| Weekly   | every 7 days  | 27 days |
| Monthly  | every 30 days | 89 days |

A manual backup is taken from the same tab, up to ten per volume. With the
daily schedule alone, a restore loses up to a day of writes and reaches back
six days. The backups live with the volume, and wiping the volume deletes
them: for a copy outside Railway, schedule a `pg_dump` of the owner URL to
storage of your own.

The file says nothing about the schedules, so they are what the tab shows.
If a plan ever lists them as a change, declare them in the file to match the
tab rather than let an apply turn one off:
`postgres("Postgres", { volume: { backupSchedules: ["DAILY"] } })`, a field
from the SDK's types.

**Restore drill, before real customers.** A backup that was never restored
is not yet a backup.

1. In the **Backups** tab, choose a backup and **Restore into new service**.
2. Connect to the new service (`railway connect`) and check that the data is
   there: `select count(*) from workspaces;` and
   `select max(created_at) from audit_events;`.
3. Delete the scratch service, and write down how long the restore took. The
   file does not declare it, so a plan made while it exists lists it for
   deletion: delete it before the next apply rather than through one.

**Restoring production.**

1. Decide which backup: everything written after it is lost.
2. In the **Backups** tab, **Restore** it. Railway stages the change: a new
   volume from the backup is mounted and the previous one is kept, unmounted.
   Review the change and **Deploy**. A backup restores only into its own
   project and environment.
3. Redeploy `api` and `worker`. Their pre-deploy step applies any migration
   newer than the backup and sets the runtime role's password again, which
   the backup may hold an older value of.
4. Run [Verify the deploy](#verify-the-deploy). Its first step matters here:
   read what the plan says about the volume before applying anything.

What a restore brings back with the rows: the queues are in the same
database, so jobs that were waiting at the backup run again, which is
harmless because processors converge (architecture 06). Sessions, tokens and
plans created after the backup are gone: people sign in again, and a
Workspace's plan follows its subscription again at the next billing event.

## Operations

### Rotating the runtime role's password

The pre-deploy step sets the role's password from `DATABASE_URL` on every
deploy, so rotating it is a variable change and a redeploy.

1. On `api`, set `RUNTIME_DB_PASSWORD` to a new `openssl rand -hex 32`. The
   worker's `DATABASE_URL` follows the API's.
2. Redeploy `api` and `worker`.
3. Check both health checks, and that `<origin>/api/v1/health` answers `200`.
4. Run `railway config plan`. Railway's reference says a generated value is
   kept on later applies and does not say what a plan makes of one changed by
   hand. If the plan wants to change `RUNTIME_DB_PASSWORD`, applying it
   rotates the password once more, which is harmless: redeploy both services
   afterwards.

PostgreSQL holds one password per role, so there is no overlap: once the
first pre-deploy step has run, a process still on the old value keeps its
open connections and is refused new ones until its replacement takes over.
Expect failed requests and retried jobs for that part of the deploy, and
rotate at a quiet hour.

The owner's password is the `Postgres` service's own: rotate it in Railway,
and `${{Postgres.DATABASE_URL}}` follows.

### Rotating the app key

`APP_ENCRYPTION_KEY` is a list: the first entry signs, and every entry still
verifies. A new key goes in front, and the old one stays until nothing it
signed is in use.

1. Copy the current value from `api`'s **Variables** tab.
2. In `.railway/railway.ts`, replace the key's generator with `preserve()`,
   imported from `railway/iac`: Railway documents it as keeping the value
   that is already set. Run `railway config plan`, which must show no change
   to the variable, and apply. From here on the file can never replace the
   key.
3. On `api`, set the variable to `k2:<base64 of 32 random bytes>` (the output
   of `echo "k2:$(openssl rand -base64 32)"`), a comma, then the value you
   copied. The worker's follows the API's.
4. Redeploy `api` and `worker`.

Never let a plan that changes `APP_ENCRYPTION_KEY` through: a deployment
that loses its old entries can no longer match a paid subscription to its
Workspace.

### Setting a plan by hand

With billing unconfigured, or for Enterprise, which billing never sets or
changes, a plan is a database change. As the owner (`railway connect` to the
`Postgres` service):

```sql
update workspaces set plan = 'enterprise', updated_at = now()
where slug = '<workspace-slug>'
returning id, slug, plan;
```

`plan` is `free`, `pro` or `enterprise`. The change writes no audit event,
and none can be added afterwards: record it where you keep operator actions.
With billing configured, set only `enterprise` this way: `free` and `pro`
follow the subscription.

### Failed jobs

`node dist/queue/failed-jobs.js`, on the worker (`railway ssh`), lists the
jobs that ran out of attempts and puts them back: `--retry <id>` or
`--retry-all --queue <name>` (architecture 09 § Failed jobs).

## From an earlier copy of this template

Earlier copies configured each service from `deploy/railway/api.json`,
`worker.json` and `web.json`, a format Railway has deprecated and stops
reading on 2027-01-01. Railway's account of the move is
[Migrating from Config as Code](https://docs.railway.com/infrastructure-as-code#migrating-from-config-as-code).
For a project deployed from one of those copies:

1. **Fill in the file.** Set `REPOSITORY`, set `ORIGIN` if the product has a
   domain of its own, and replace `APP_ENCRYPTION_KEY`'s generator with
   `preserve()`, which keeps the key you typed.
2. **Run `railway config migrate cutover` before you push.** It clears each
   service's Config File path and starts no deployment. With the path still
   set and the JSON files gone from the deployed commit, the build reports
   that its config file was not found.
3. **Read `railway config plan` line by line, and apply only what you
   expect.** Any change to `Postgres` or its volume is a reason to stop:
   write the database as `railway config pull --force` renders it, in a
   scratch copy of the repository. A `RUNTIME_DB_PASSWORD` generated on
   `api` in place of your shared one is a password rotation. Anything else
   it would remove is something you set by hand: add it to the file first.

## Before real customers

- Run the restore drill ([Backups and restore](#backups-and-restore)).
- Confirm `TRUSTED_PROXY_HOPS` ([The client address](#the-client-address)).
- Go through [Taken from the SDK's types](#taken-from-the-sdks-types) once.
- Set a usage alert on the Railway project.
- Put an uptime monitor on `<origin>/api/v1/health` and on the web origin.
- Send the logs somewhere that alerts on `level: "error"` (architecture 09 §
  Observability).
- Write the Terms of Service and the Privacy Policy. Both pages ship as
  outlines that say they are a draft and stay out of search: replace the text
  in `apps/web/content/legal/terms.mdx` and `privacy.mdx`, set each file's
  `lastUpdated`, and change its `status` to `"published"` (scope 09).
