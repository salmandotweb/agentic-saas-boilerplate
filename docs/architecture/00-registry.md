# 00 · Registry

Every name the code base shares across a boundary — a table, an id prefix, a
route, a header, a queue, an environment variable, a problem code — is
written here first, and the code follows. When two documents disagree on a
name, this one wins; when the code disagrees with this one, the code is the
bug. Several tests read this file as their source of truth (noted per
section), so an unregistered name fails CI.

**Adding a name:** add its row here in the same change that introduces it,
then read the section's notes for the other places it must appear.

## Domain

| Entity        | Table              | Id prefix | Tenant   | Notes                                                                                                           |
| ------------- | ------------------ | --------- | -------- | --------------------------------------------------------------------------------------------------------------- |
| User          | `users`            | `usr_`    | —        | An account. Email is unique, compared case-insensitively.                                                       |
| Session       | `sessions`         | `sess_`   | —        | One browser's sign-in; the cookie holds its secret, the row its hash.                                           |
| Identity      | `user_identities`  | `ident_`  | —        | A linked OAuth sign-in (GitHub, Google).                                                                        |
| Auth token    | `auth_tokens`      | —         | —        | Single-use emailed tokens (`verify_email`, `password_reset`); hashed, never listed.                             |
| Preferences   | `user_preferences` | —         | —        | Theme, time zone, sidebar, last Workspace, onboarding dismissal.                                                |
| Workspace     | `workspaces`       | `ws_`     | the root | The tenant: its plan, its billing state, its owner.                                                             |
| Member        | `members`          | —         | yes      | A User's role in a Workspace; addressed by the User's `usr_` id.                                                |
| Invitation    | `invitations`      | `inv_`    | yes      | An emailed offer of a role; its token is hashed.                                                                |
| Project       | `projects`         | `proj_`   | yes      | The example tenant resource: copy its module for your own.                                                      |
| Audit event   | `audit_events`     | `evt_`    | yes      | Append-only: who did what (ADR-009).                                                                            |
| Service token | `service_tokens`   | `key_`    | yes      | A Workspace's API key; its secret is `acme_tok_…` and only its hash is stored.                                  |
| AI generation | `ai_generations`   | `gen_`    | yes      | A prompt, the model's answer and its usage (ADR-010).                                                           |
| Billing event | `billing_events`   | —         | —        | A billing webhook's type and the ids it names, kept once by its id before it is applied (ADR-011).              |
| Conversation  | `conversations`    | `conv_`   | yes      | A chat with a model the whole Workspace can read: its title and its model (scope 11).                           |
| Message       | `messages`         | `msg_`    | yes      | One turn of a conversation: a Member's message, or the model's reply with its parts, state and usage (ADR-014). |

Infrastructure tables: `idempotency_keys` (tenant), `message_chunks` (tenant:
a reply's stream while it is being written, ADR-014), `rate_limit_buckets`,
`login_attempts`, `oauth_states`, and the `bullmq` schema, which belongs to
BullMQ and is never modelled in Drizzle.

## Identifiers

Every id is a UUIDv7 in a `uuid` column, rendered on the wire as its prefix,
an underscore and 26 lowercase Crockford base32 characters (ADR-004):
`proj_01j9xk3m4np6q7r8s9t0v1w2x3`. `ID_PREFIXES` in
`packages/shared/src/types/ids.ts` holds exactly the prefixes of the Domain
table above (`ids.test.ts`).

## Roles and permissions

Roles, lowest first: `viewer`, `member`, `admin`, `owner`. A Workspace has
exactly one `owner`; ownership is transferred, never granted by invitation.
Each role holds every permission of the roles below it
(`apps/api/src/modules/workspaces/core/roles.ts`, whose spec reads the row
below).

| Name         | Values                                                                                                                                                                                                                                                                                                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Role`       | `viewer`, `member`, `admin`, `owner`                                                                                                                                                                                                                                                                                                                  |
| `Permission` | `workspace:read`, `project:read`, `conversation:read` (`viewer`); `project:write`, `ai:generate`, `conversation:write` (`member`); `project:manage`, `workspace:update`, `member:invite`, `member:remove`, `member:set_role`, `audit:read`, `service_token:manage` (`admin`); `workspace:delete`, `workspace:transfer`, `workspace:billing` (`owner`) |

Service token scopes: `projects:read`, `projects:write`. A token acts as a
`member` for the routes its scopes open, and no session-only route accepts
one.

## Enumerations

Each is a tuple in `packages/shared/src/constants/` and, where stored, a
Postgres enum or a checked `text` column.

| Name                  | Values                                                                                                                                                                                                                             | Where               |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| `PLAN`                | `free`, `pro`, `enterprise`                                                                                                                                                                                                        | `enums.ts`          |
| `MEMBER_ROLE`         | `owner`, `admin`, `member`, `viewer`                                                                                                                                                                                               | `enums.ts`          |
| `ACTOR_TYPE`          | `user`, `service_token`, `system`                                                                                                                                                                                                  | `enums.ts`          |
| `AUDIT_EVENT`         | `member.invited`, `member.joined`, `member.role_changed`, `member.removed`, `project.created`, `project.archived`, `project.restored`, `project.deleted`, `workspace.plan_changed`, `conversation.created`, `conversation.deleted` | `enums.ts`          |
| `AUTH_TOKEN_KIND`     | `verify_email`, `password_reset`                                                                                                                                                                                                   | `enums.ts`          |
| `OAUTH_PROVIDER`      | `github`, `google`                                                                                                                                                                                                                 | `enums.ts`          |
| `THEME`               | `system`, `light`, `dark`                                                                                                                                                                                                          | `enums.ts`          |
| `MODEL_PROVIDER`      | `anthropic`, `openai`                                                                                                                                                                                                              | `enums.ts`          |
| `AI_GENERATION_STATE` | `queued`, `running`, `succeeded`, `failed`                                                                                                                                                                                         | `enums.ts`          |
| `MESSAGE_ROLE`        | `user`, `assistant`                                                                                                                                                                                                                | `enums.ts`          |
| `MESSAGE_STATE`       | `queued`, `streaming`, `completed`, `failed`, `cancelled`                                                                                                                                                                          | `enums.ts`          |
| `TOOL_CALL_STATE`     | `running`, `succeeded`, `failed`                                                                                                                                                                                                   | `enums.ts`          |
| `CHAT_STREAM_EVENT`   | `text`, `tool_call`, `tool_result`, `reset`, `done` (never stored: `done` is the stream's last event)                                                                                                                              | `enums.ts`          |
| `BILLING_STATUS`      | `none`, `pending`, `active`, `on_hold`, `cancelled`, `failed`, `expired`                                                                                                                                                           | `enums.ts`          |
| `BILLING_INTERVAL`    | `month`, `year`                                                                                                                                                                                                                    | `enums.ts`          |
| `FEATURES`            | `audit_log`, `service_tokens`                                                                                                                                                                                                      | `plans.ts`          |
| `SELF_SERVE_PLANS`    | `pro`                                                                                                                                                                                                                              | `plans.ts`          |
| `PROJECT_STATE`       | `active`, `archived` (derived from `archived_at`)                                                                                                                                                                                  | `derived-state.ts`  |
| `INVITATION_STATE`    | `pending`, `accepted`, `revoked`, `expired` (derived)                                                                                                                                                                              | `derived-state.ts`  |
| `ONBOARDING_STEP`     | `name_workspace`, `invite_teammate`, `create_project`                                                                                                                                                                              | `derived-state.ts`  |
| `SERVICE_TOKEN_SCOPE` | `projects:read`, `projects:write`                                                                                                                                                                                                  | `service-tokens.ts` |

Plan limits (`PLAN_LIMITS`, `null` is unlimited): `seats` (members plus open
invitations), `projects` (active ones), `generationsPerMonth` (AI
generations started this calendar month, UTC) and `chatMessagesPerMonth`
(chat replies started this calendar month, UTC: one per message sent and per
retry). The session envelope carries them under these keys, verbatim.

## Web routes

Every page, in `ROUTE_TABLE` order (`apps/web/lib/routes.ts`; `routes.test.ts`
holds the two to each other and derives `RESERVED_SLUGS` from the first
segments). Routes are flat (ADR-006): the Workspace is session context, never
a path segment, and an item is addressed by its id alone.

`pnpm gen:resource` writes a resource's two rows, its list `/<plural>` and its
item `/<plural>/:<singular>Id`, above `/settings`: after the working set the
sidebar lists and before its pinned pages. `--no-web` adds neither.

| Route                           | Group         | Page                                                          |
| ------------------------------- | ------------- | ------------------------------------------------------------- |
| `/`                             | marketing     | Landing                                                       |
| `/pricing`                      | marketing     | Plans and prices                                              |
| `/docs/:slug*`                  | marketing     | Documentation                                                 |
| `/terms`                        | marketing     | Terms of Service, a draft until published                     |
| `/privacy`                      | marketing     | Privacy Policy, a draft until published                       |
| `/sign-in`                      | auth          | Sign in                                                       |
| `/sign-up`                      | auth          | Create an account                                             |
| `/verify`                       | auth          | Confirm an email address                                      |
| `/reset`                        | auth          | Reset a password                                              |
| `/invite/:token`                | auth          | An invitation's landing                                       |
| `/dashboard`                    | app           | Onboarding, overview and recent projects                      |
| `/projects`                     | app           | Projects, active or archived                                  |
| `/projects/:projectId`          | app           | A project's overview                                          |
| `/projects/:projectId/settings` | app           | A project's settings and danger zone                          |
| `/ai`                           | app           | AI generations                                                |
| `/chat`                         | app           | AI chat: a new conversation and the Workspace's conversations |
| `/chat/:conversationId`         | app           | A conversation                                                |
| `/settings`                     | app           | Workspace: general, plan and danger zone                      |
| `/settings/members`             | app           | Members and invitations                                       |
| `/settings/billing`             | app           | Plan and subscription                                         |
| `/settings/audit-log`           | app           | Audit log                                                     |
| `/settings/service-tokens`      | app           | Service tokens                                                |
| `/account`                      | app           | Profile and preferences                                       |
| `/account/security`             | app           | Password, sign-in methods and sessions                        |
| `/design-system`                | design system | The component gallery (development only)                      |

The web host also answers `/api/*` when `API_INTERNAL_URL` is set: a rewrite
to the API, so `api` is a reserved slug too.

## API routes

Under `/api/v1`. Collections are scoped by their parent and items addressed by
their id alone (ADR-006); the few Workspace-nested items are memberships,
invitations and service tokens. `test/flat-routes.e2e-spec.ts` fails on a path
the API serves that this table does not name.

| Method   | Path                                                        | Auth               | Floor  |
| -------- | ----------------------------------------------------------- | ------------------ | ------ |
| `GET`    | `/health`                                                   | public             | —      |
| `POST`   | `/auth/register`                                            | public             | —      |
| `POST`   | `/auth/login`                                               | public             | —      |
| `POST`   | `/auth/logout`                                              | session            | —      |
| `POST`   | `/auth/verify`                                              | public             | —      |
| `POST`   | `/auth/verify/resend`                                       | session            | —      |
| `POST`   | `/auth/reset`                                               | public             | —      |
| `POST`   | `/auth/reset/confirm`                                       | public             | —      |
| `GET`    | `/auth/me`                                                  | session            | —      |
| `PATCH`  | `/auth/me`                                                  | session            | —      |
| `DELETE` | `/auth/me`                                                  | session            | —      |
| `PATCH`  | `/auth/me/preferences`                                      | session            | —      |
| `GET`    | `/auth/sessions`                                            | session            | —      |
| `DELETE` | `/auth/sessions`                                            | session            | —      |
| `DELETE` | `/auth/sessions/:sessionId`                                 | session            | —      |
| `GET`    | `/auth/identities`                                          | session            | —      |
| `DELETE` | `/auth/identities/:identityId`                              | session            | —      |
| `GET`    | `/auth/oauth/providers`                                     | public             | —      |
| `GET`    | `/auth/oauth/:provider`                                     | public             | —      |
| `GET`    | `/auth/oauth/:provider/callback`                            | public             | —      |
| `GET`    | `/invitations/:token`                                       | public             | —      |
| `POST`   | `/invitations/:token/accept`                                | session            | —      |
| `GET`    | `/workspaces`                                               | session            | —      |
| `POST`   | `/workspaces`                                               | session            | —      |
| `GET`    | `/workspaces/:workspaceId`                                  | session            | viewer |
| `PATCH`  | `/workspaces/:workspaceId`                                  | session            | admin  |
| `DELETE` | `/workspaces/:workspaceId`                                  | session            | owner  |
| `POST`   | `/workspaces/:workspaceId/transfer`                         | session            | owner  |
| `GET`    | `/workspaces/:workspaceId/members`                          | session            | viewer |
| `POST`   | `/workspaces/:workspaceId/members`                          | session            | admin  |
| `PATCH`  | `/workspaces/:workspaceId/members/:userId`                  | session            | admin  |
| `DELETE` | `/workspaces/:workspaceId/members/:userId`                  | session            | viewer |
| `GET`    | `/workspaces/:workspaceId/invitations`                      | session            | admin  |
| `DELETE` | `/workspaces/:workspaceId/invitations/:invitationId`        | session            | admin  |
| `POST`   | `/workspaces/:workspaceId/invitations/:invitationId/resend` | session            | admin  |
| `GET`    | `/workspaces/:workspaceId/projects`                         | session or token   | viewer |
| `POST`   | `/workspaces/:workspaceId/projects`                         | session or token   | member |
| `GET`    | `/projects/:projectId`                                      | session or token   | viewer |
| `PATCH`  | `/projects/:projectId`                                      | session or token   | member |
| `DELETE` | `/projects/:projectId`                                      | session            | admin  |
| `GET`    | `/workspaces/:workspaceId/audit-events`                     | session            | admin  |
| `GET`    | `/workspaces/:workspaceId/service-tokens`                   | session            | admin  |
| `POST`   | `/workspaces/:workspaceId/service-tokens`                   | session            | admin  |
| `DELETE` | `/workspaces/:workspaceId/service-tokens/:tokenId`          | session            | admin  |
| `GET`    | `/workspaces/:workspaceId/ai-generations`                   | session            | viewer |
| `POST`   | `/workspaces/:workspaceId/ai-generations`                   | session            | member |
| `GET`    | `/ai-generations/:generationId`                             | session            | viewer |
| `GET`    | `/workspaces/:workspaceId/billing`                          | session            | viewer |
| `POST`   | `/workspaces/:workspaceId/billing/checkout`                 | session            | owner  |
| `POST`   | `/workspaces/:workspaceId/billing/portal`                   | session            | owner  |
| `POST`   | `/webhooks/dodo`                                            | provider signature | —      |
| `GET`    | `/workspaces/:workspaceId/conversations`                    | session            | viewer |
| `POST`   | `/workspaces/:workspaceId/conversations`                    | session            | member |
| `GET`    | `/conversations/:conversationId`                            | session            | viewer |
| `PATCH`  | `/conversations/:conversationId`                            | session            | member |
| `DELETE` | `/conversations/:conversationId`                            | session            | member |
| `GET`    | `/conversations/:conversationId/messages`                   | session            | viewer |
| `POST`   | `/conversations/:conversationId/messages`                   | session            | member |
| `GET`    | `/messages/:messageId`                                      | session            | viewer |
| `GET`    | `/messages/:messageId/stream`                               | session            | viewer |
| `POST`   | `/messages/:messageId/cancel`                               | session            | member |
| `POST`   | `/messages/:messageId/retry`                                | session            | member |

"Floor" is the `@Roles()` floor the guard checks; a service re-checks the
specific permission. Leaving a Workspace is `DELETE …/members/:userId` on
oneself, which every role may do.

## HTTP names

Every header the browser sends or reads beyond Fetch's own. The API's two
CORS lists (`CORS_ALLOWED_HEADERS`, `CORS_EXPOSED_HEADERS` in
`apps/api/src/common/api.constants.ts`) name only headers in this table
(`api.constants.spec.ts`); adding a header the browser sends or reads there
means adding it here.

| Header                  | Direction | Meaning                                                                               |
| ----------------------- | --------- | ------------------------------------------------------------------------------------- |
| `Idempotency-Key`       | request   | A client's key for a create it may retry; the answer is replayed (architecture 04).   |
| `X-Request-Id`          | both      | Ties a request, its log lines, its problem body and the jobs it queued together.      |
| `X-Requested-With`      | request   | `acme-web` on every write from the web app; half of the CSRF check (architecture 07). |
| `X-RateLimit-Limit`     | response  | The bucket's size.                                                                    |
| `X-RateLimit-Remaining` | response  | What is left in it.                                                                   |
| `X-RateLimit-Reset`     | response  | Seconds until it refills.                                                             |
| `Retry-After`           | response  | Seconds to wait after a `429`, or a `409 conflict` on a key still in flight.          |

Webhook signatures (`webhook-id`, `webhook-timestamp`, `webhook-signature`)
are server-to-server and never reach a browser.

## Cookies and storage keys

| Name                                 | Where        | Meaning                                                                            |
| ------------------------------------ | ------------ | ---------------------------------------------------------------------------------- |
| `acme_session`                       | cookie       | The session secret: `HttpOnly`, `Secure` when the API is on https, `SameSite=Lax`. |
| `acme_oauth_*`                       | cookie       | An OAuth sign-in's state, for one round trip.                                      |
| `acme_left`                          | cookie       | Why this browser was signed out, for the sign-in page's one line.                  |
| `acme:palette:v1:<user>:<workspace>` | localStorage | The command palette's recent picks: a convenience, never state.                    |

## Queues and jobs

BullMQ on PostgreSQL (ADR-003). `QUEUES` and `JOBS` in
`packages/shared/src/constants/queues.ts`; tuning in
`apps/api/src/queue/queue.config.ts`; processors registered only in
`worker.module.ts`.

| Queue         | Job                      | Producer                                   | Processor                |
| ------------- | ------------------------ | ------------------------------------------ | ------------------------ |
| `mail`        | `send-mail`              | `MailService` (after the commit)           | `MailProcessor`          |
| `ai`          | `generate`               | `AiGenerationsService` (after the commit)  | `AiGenerationsProcessor` |
| `chat`        | `reply`                  | `MessagesService` (after the commit)       | `ChatProcessor`          |
| `billing`     | `apply-billing-event`    | the billing webhook (after storing it)     | `BillingProcessor`       |
| `maintenance` | `sweep-stuck-replies`    | its Job Scheduler (`MaintenanceSchedules`) | `MaintenanceProcessor`   |
| `maintenance` | `prune-idempotency-keys` | its Job Scheduler (`MaintenanceSchedules`) | `MaintenanceProcessor`   |
| `maintenance` | `prune-auth-records`     | its Job Scheduler (`MaintenanceSchedules`) | `MaintenanceProcessor`   |

The `maintenance` queue's jobs are scheduled, not produced by a request: the
worker upserts one BullMQ Job Scheduler for each at boot, under the job's own
name. A job that cleans up tenant rows walks the Workspaces a fixed
`acme_private` lookup returns, one tenant scope at a time; `prune-auth-records`
cleans up rows no Workspace owns, through the auth repository, and opens no
scope (architecture 06 § Scheduled work).

| Scheduled job            | Cleans up                                                  | Tuning                                                              | Finds its Workspaces with                                                    |
| ------------------------ | ---------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `sweep-stuck-replies`    | replies left `queued` or `streaming` by a job that is gone | `chatConfig.sweep` (`staleAfterMs`, `quietMs`, `everyMs`, `batch`)  | `acme_private.workspaces_with_stale_replies(stale_ms, after_id, page_size)`  |
| `prune-idempotency-keys` | stored answers past their `expires_at`                     | `apiConfig.idempotencyPrune` (`everyMs`, `batchSize`, `maxBatches`) | `acme_private.workspaces_with_expired_keys(expired_by, after_id, page_size)` |
| `prune-auth-records`     | expired sessions, auth tokens, OAuth states, old attempts  | `authConfig.prune` (`everyMs`, `batchSize`, `maxBatches`)           | none: the rows belong to no Workspace                                        |

The first two read a page of `maintenanceConfig.workspacePage` Workspace ids
at a time (`apps/api/src/modules/maintenance/maintenance.config.ts`).

## Environment variables

Only secrets and per-environment infrastructure (ADR-007). Each is declared in
`apps/api/src/config/env.ts` or `apps/web/lib/env.ts`, documented in its
`.env.example`, and listed in the root `turbo.json` `globalEnv`.

| Variable                                   | App  | Meaning                                                                      |
| ------------------------------------------ | ---- | ---------------------------------------------------------------------------- |
| `NODE_ENV`                                 | both | `development`, `test` or `production`.                                       |
| `PORT`                                     | api  | The listener's port (4000 locally).                                          |
| `DATABASE_URL`                             | api  | The runtime role's connection: `acme_runtime`, bound by row-level security.  |
| `DATABASE_MIGRATION_URL`                   | api  | The owner's connection: migrations and the test harness only.                |
| `CORS_ORIGIN`                              | api  | Allowed browser origins, comma-separated; required in production.            |
| `TRUSTED_PROXY_HOPS`                       | api  | Reverse proxies in front of the API; required in production.                 |
| `APP_URL`                                  | api  | The web origin: links in mail and redirects; required in production.         |
| `API_URL`                                  | api  | Where browsers reach the API: OAuth callbacks; required in production.       |
| `SESSION_COOKIE_DOMAIN`                    | api  | Only with the API on its own subdomain: the parent domain the cookie spans.  |
| `APP_ENCRYPTION_KEY`                       | api  | Signs cursors and billing references, seals values; required in production.  |
| `RESEND_API_KEY`                           | api  | Mail delivery; required in production, logged in development.                |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | api  | Optional: GitHub sign-in.                                                    |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | api  | Optional: Google sign-in.                                                    |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`      | api  | Optional: the AI providers this deployment reaches.                          |
| `MODEL_PROVIDERS_CONFIGURED`               | api  | Optional: the providers the worker must have keys for before it starts.      |
| `AI_PROVIDER_TIMEOUT_MS`                   | api  | Optional: the provider call's total timeout, where egress is slow.           |
| `DODO_PAYMENTS_API_KEY`                    | api  | Optional, with the four below: billing.                                      |
| `DODO_PAYMENTS_WEBHOOK_SECRET`             | api  | The webhook signing secret (`whsec_…`).                                      |
| `DODO_PAYMENTS_API_URL`                    | api  | `https://test.dodopayments.com` or `https://live.dodopayments.com`.          |
| `DODO_PAYMENTS_PRO_MONTHLY_PRODUCT_ID`     | api  | The Pro plan's monthly product in that environment.                          |
| `DODO_PAYMENTS_PRO_ANNUAL_PRODUCT_ID`      | api  | The Pro plan's yearly product in that environment.                           |
| `NEXT_PUBLIC_API_URL`                      | web  | The API origin browsers call; inlined at build.                              |
| `NEXT_PUBLIC_SITE_URL`                     | web  | This web app's canonical origin; inlined at build.                           |
| `API_INTERNAL_URL`                         | web  | Optional: the web server's private route to the API, and the `/api` rewrite. |

## Problem codes

Every failure is an RFC 9457 problem document with a stable `code`
(`PROBLEM_CODES` in `packages/shared/src/types/problem.ts`), rendered by the
API's `ProblemDetailsFilter` from `Problems.*`.

| Code                       | Status | When                                                                               |
| -------------------------- | ------ | ---------------------------------------------------------------------------------- |
| `unauthenticated`          | 401    | No session or token, or an ended one.                                              |
| `forbidden`                | 403    | Below the route's floor; the detail names the role it needs.                       |
| `email_unverified`         | 403    | An action that needs a confirmed email address: inviting people.                   |
| `feature_not_available`    | 403    | A feature the Workspace's plan does not include.                                   |
| `plan_limit_reached`       | 403    | Past a plan limit; the body names the limit, the count and the plan that lifts it. |
| `not_found`                | 404    | Unknown, or in a Workspace the caller is not in.                                   |
| `conflict`                 | 409    | The state forbids it: a slug taken, a key still in flight.                         |
| `idempotency_mismatch`     | 409    | An `Idempotency-Key` reused with another request.                                  |
| `invalid_state_transition` | 409    | A resource has left the state the request assumed.                                 |
| `provider_unavailable`     | 409    | An AI or billing provider this deployment has no keys for.                         |
| `precondition_failed`      | 412    | A request's precondition does not hold.                                            |
| `payload_too_large`        | 413    | A body over the route's limit.                                                     |
| `validation_failed`        | 422    | A body, query or path id the schema refuses; `errors` names each field.            |
| `rate_limited`             | 429    | Too many requests; `Retry-After` says when.                                        |
| `upstream_unavailable`     | 503    | A service the request depends on did not answer: a provider, the database.         |
| `internal`                 | 500    | Anything else; the message never leaks, and the request id is the reference.       |
