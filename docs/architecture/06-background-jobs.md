# 06 · Background jobs

**Scope refs:** 01, 02, 06, 07, 10 · **Decisions:** ADR-003, ADR-005,
ADR-010, ADR-011

Everything slow is a job: an email, a model call, a billing webhook. A request
enqueues and returns; the worker does the work, retries it, and survives a
deploy. This file is how a job is produced, consumed and failed.

## Queues and jobs

BullMQ on the application's own PostgreSQL (ADR-003). The queues and their
jobs are the registry's [Queues and jobs](00-registry.md#queues-and-jobs)
table:

| Queue         | Job                      | Producer                                 | Processor                | Tenant scope                                       |
| ------------- | ------------------------ | ---------------------------------------- | ------------------------ | -------------------------------------------------- |
| `mail`        | `send-mail`              | `MailService`, after the commit          | `MailProcessor`          | none: a mail touches no tenant row                 |
| `ai`          | `generate`               | `AiGenerationsService`, after the commit | `AiGenerationsProcessor` | short scopes around the provider call              |
| `chat`        | `reply`                  | `MessagesService`, after the commit      | `ChatProcessor`          | short scopes around the model and tool loop        |
| `billing`     | `apply-billing-event`    | the billing webhook, after storing it    | `BillingProcessor`       | the Workspace the event names                      |
| `maintenance` | `sweep-stuck-replies`    | its Job Scheduler, every minute          | `MaintenanceProcessor`   | each Workspace a lookup names, one scope at a time |
| `maintenance` | `prune-idempotency-keys` | its Job Scheduler, every hour            | `MaintenanceProcessor`   | each Workspace a lookup names, one scope at a time |
| `maintenance` | `prune-auth-records`     | its Job Scheduler, every hour            | `MaintenanceProcessor`   | none: the rows belong to no Workspace              |

The names are declared once, in `@acme/shared/constants/queues` (`QUEUES`,
`JOBS`); `apps/api/src/queue/queue.constants.ts` re-exports them, and a job
file re-exports its name (`SEND_MAIL_JOB = JOBS.SEND_MAIL`) rather than
spelling it again: a job name is a wire value stored on the job row, so a
rename is a migration, not a refactor. Tuning is `queue/queue.config.ts` —
config, never env (ADR-007).

## BullMQ on PostgreSQL

- `queue/queue.module.ts` sets BullMQ's default backend to PostgreSQL before
  Nest builds anything, and registers every queue in `QUEUES`, so
  `@InjectQueue(QUEUES.MAIL)` works anywhere. Jobs live in the `bullmq` schema
  of the database `DATABASE_URL` names; Drizzle owns `public` and never
  models `bullmq`.
- The runtime connection has data privileges only (`migrate: false`): the
  schema is created and upgraded by the migration step, as the owner
  (`migrateQueues` in `database/migrate-queues.ts`, which also grants the
  runtime role the queue tables).
- Each Queue and Worker instance opens a pool of two connections, plus
  BullMQ's `LISTEN` connection.
- Moving to Redis changes `queue.module.ts` and nothing else: producers and
  processors speak BullMQ either way.

## Producing a job

1. **Declare it.** `modules/<f>/<job>.job.ts` holds the job name (from `JOBS`),
   a Zod schema for its payload that extends `jobContextSchema`
   (`queue/run-job.ts`) and the inferred type. A payload is JSON: ids, never
   entities.
2. **Build the payload** with `...jobContext()`, which adds the id of the
   request the producer runs for — read where the payload is built, so a job
   that a job enqueues carries the same one — and parse it with the schema
   before it is added.
3. **Enqueue after the commit:**

   ```ts
   afterTenantCommit(async () => {
     await this.queue.add(SEND_MAIL_JOB, data, {
       ...queueConfig.jobOptions[QUEUES.MAIL],
       jobId: request.key, // a natural idempotency key, when one exists
     })
   })
   ```

   A job enqueued inside the transaction can be claimed before its rows
   exist, and one enqueued by a transaction that then rolls back describes
   rows that never will. After the commit, neither can happen. The callback
   runs once the scope commits and never when it rolls back
   (`TenantScopes.run`); a callback that fails is logged, and the request keeps
   its committed answer.

4. **Pass the queue's job options** and a `jobId` when a natural key exists —
   `workspace-invitation/<id>/<issued ms>`, `verify-email/<tokenId>` — so the
   same job enqueued twice while it is retained is added once. The per-queue
   options replace the defaults, whose count-based retention would, on the
   PostgreSQL backend, evict the keys that make a second add a no-op.

The lint rule in `apps/api/eslint.config.js` refuses `.add(` or `.addBulk(` on
a queue anywhere but inside an `afterTenantCommit(...)` callback, and refuses a
queue injected under a name it would not see: call it `queue` or `<name>Queue`.

### The account-mail exemption

One producer has no tenant scope to follow: the auth module's own mails — a
resent `verify-email`, a `password-reset` and the `welcome` after a first
verification. Each follows a root-pool write (the token it carries, or the
verification), and is enqueued through `MailService.sendAccountMail` once that
write has resolved, never inside a transaction. The method is exempt from the
rule in `mail.service.ts` alone, only `auth.service.ts` may call it, and it
throws inside a tenant scope, where `send()` would wait for the commit.
Sign-up's `verify-email` is **not** exempt: it goes through `send()` in the
scope sign-up opens, so a rolled-back sign-up leaves no mail.

### The billing-webhook exemption

The second producer with no tenant scope is the billing webhook: an event
arrives before its Workspace is known, is stored on the root pool
(`billing-events.repository.ts`, a root-pool exception), and its
`apply-billing-event` job is enqueued once that insert has resolved, by
`enqueueStoredEvent` — exempt from the rule in
`modules/billing/billing-webhook.service.ts` alone (architecture 11).

## Consuming a job

A processor is `modules/<f>/<f>.processor.ts`:

```ts
@Processor(QUEUES.MAIL, queueConfig.workers[QUEUES.MAIL])
export class MailProcessor extends WorkerHost {
  async process(job: Job<SendMailJobData>, token?: string) {
    return runJob(this.logger, job, () => this.send(job, token))
  }
}
```

- **One queue, its options.** It is on a queue in `QUEUES` and passes that
  queue's `queueConfig.workers` entry (concurrency, rate limiter).
- **`runJob` wraps the body** (`queue/run-job.ts`): every line logged inside
  it carries the job's `queue`, name (`job`) and `job_id`, and the
  `request_id` of the request that enqueued it; it logs `job started`
  (debug), `job ok` with the latency, and `job failed` with the attempt and
  whether the job was `discarded` or `failed`. Nothing else logs a failure.
- **An unknown job name** throws `UnknownJobError`, before the processor
  touches a dependency. It is retryable on purpose: a job added by a newer
  producer and claimed by an older worker is retried until the new worker
  takes over, rather than acknowledged and lost.
- **Re-validate the payload**: it came from the database, possibly written by
  an older deploy. A payload that no longer parses is `UnrecoverableError`.
- **Open the job's tenant scope** with `TenantScopes.run({ workspaceId }, …)`
  from the payload, so its reads, writes and audit events are one transaction
  (architecture 02 § Jobs). Nothing inside a scope calls out of the process:
  `OutboundHttp` refuses, since the scope's connection would be held across
  the call. A job that must call a provider takes short scopes around the call
  (architecture 10).
- **Converge rather than react.** A processor reads the current state and
  makes what should be true, true, so a duplicate or late delivery costs time,
  never correctness.
- **Register it** in `modules/<f>/<f>-worker.module.ts`, which provides the
  processor and whatever only it needs (a transport, the provider registry),
  and import that module in `src/worker.module.ts` — and nowhere else.
  Register a `@Processor` in `AppModule` and the HTTP process starts draining
  queues.

`src/worker.module.spec.ts` finds every processor a `*-worker.module.ts`
provides and holds it to these rules — its queue and options, `runJob`, the
`UnknownJobError`, no `@OnWorkerEvent("failed")` logging — and requires a
processor for every queue in `QUEUES`, because a queue with no processor is
where work goes to die.

## Failure

Each queue's ladder is its `queueConfig.jobOptions` entry, retention by age
only, since a count cap is queue-wide on the PostgreSQL backend and would
evict the `jobId`s that make a repeated add a no-op:

| Queue         | Attempts | Backoff (exponential)                        | Completed kept | Failed kept | Workers                         |
| ------------- | -------- | -------------------------------------------- | -------------- | ----------- | ------------------------------- |
| `mail`        | 5        | from 2 s: about 30 s across the ladder       | 24 hours       | 7 days      | 5 at a time, at most 8 a second |
| `ai`          | 4        | from 10 s: a provider's outage lasts minutes | 24 hours       | 7 days      | 4 at a time                     |
| `chat`        | 3        | from 2 s: about 6 s across the ladder        | 24 hours       | 7 days      | 4 at a time                     |
| `billing`     | 8        | from 5 s                                     | 7 days         | 30 days     | 1 at a time, in arrival order   |
| `maintenance` | 1        | none: the next scheduled run is the retry    | 1 hour         | 24 hours    | 1 at a time                     |

The mail ladder spans a worker's rolling restart and a short provider blip; a
chat reply's is short because someone is watching it start, and it is retried
only while the reply has written nothing (ADR-014); a billing event is stored
before it is queued, so a job that runs out of attempts loses nothing — the
provider redelivers, and the row waits.

- **Retryable** — a timeout, a reset, a `5xx`, a `408` or a `429` from a
  provider (`OutboundHttpError.retryable`), an `UnknownJobError`: throw, and
  BullMQ retries on the backoff.
- **Permanent** — an unparseable payload, a row that no longer exists, a `4xx`
  the peer meant: throw `UnrecoverableError`, and BullMQ stops.
- **Deferred** — a host whose circuit is open refused the call before making
  it (`OutboundHttpError.retryAfterMs`): the processor moves the job to delayed
  for that long and throws `DelayedError`, so waiting for the circuit spends no
  attempt (`MailProcessor`).

A job that fails for good stays among the failed jobs — seven days, thirty on `billing`, one on `maintenance`;
`pnpm --filter api queue:failed` lists them (architecture 09 § Failed jobs).
What a failed job keeps of its error is the message and the stack `runJob`
rethrows, and a failed query leaves `runJob` without the values it carried
(`withoutBoundValues`): a worker's writes bind a model's answer or an address,
and the failed set is read by an operator, outside any Workspace's scope.

## Mail

`MailService.send({ to, template, props, key })` is how anything sends mail:
it validates the job at once, so a bad call fails in the request that made it,
and enqueues it after the commit. The job carries the template's name and its
props — JSON, never rendered HTML — so a job written by one deploy is drawn by
whichever worker runs it. The worker's `MailProcessor` hands it to the
transport `MailWorkerModule` chose at boot, which renders it through
`@acme/email` and then:

- **`ResendTransport`** when `RESEND_API_KEY` is set: a `POST` to Resend's API
  carrying the HTML and the plain-text part, through `OutboundHttp`, never
  Resend's SDK (a lint rule), with the job's id as Resend's `idempotency-key`,
  so a retried job that already went is not sent twice. The `mail` worker runs
  five at a time under a limiter of eight a second, inside Resend's ten.
- **`LogTransport`** without it: the mail is logged instead of sent, so a fresh
  checkout sends nothing and fails nothing. In development each line carries
  the mail's link — which is how a local sign-up is verified, a password reset
  or an invitation accepted. `test` and `production` never log a link
  (architecture 07 § Logging and redaction), and no line holds the HTML or the
  text.

The templates are `packages/email` (`@acme/email`): React Email components
under `src/emails/`, and a registry, `src/templates.ts` — `workspace-invitation`,
`welcome`, `verify-email`, `password-reset` — holding each one's props schema,
subject and link. It is a closed set, so `send()` type-checks `props` against
the chosen template at the call site rather than failing in the worker hours
later; the API reads it through `mail/core/templates.ts`, which re-exports the
registry from `@acme/email/templates`, a module with no React in it, so the
HTTP process never loads the renderer. Each subject names the product
(`APP_NAME`) with no article before it, since `pnpm init:project` renames it;
an invitation's is written from its props and names who sent it and the
Workspace. A mail whose link stops working says for how long it works, from
the producer's own config (`workspacesConfig.invitationTtlDays`,
`authConfig.tokenTtlHours`), carried as an optional prop so a job queued
before a deploy still renders; the footer every mail shares is the support
address (`SUPPORT_EMAIL`).

`render(template, props, { appUrl })` parses the props again — the job may be
older than the worker — and returns the subject, the HTML, the plain text
drawn from that HTML, and the one link each mail carries, built from
`APP_URL` for the verification, reset and dashboard pages and taken whole for
an invitation. Props that do not fit are `EmailPropsError`, naming the fields
and never their values; the transport turns it into a `MailDeliveryError`
that is not retryable, and the job stops. The mails are neutral ink on white
with the brand on the one button, whose colour `pnpm init:project` writes into
`packages/email/src/theme.ts`; `pnpm --filter @acme/email preview` serves them
with sample props (`packages/email/README.md`).

## AI, chat and billing jobs

- `ai` / `generate` claims a `queued` generation in a short tenant scope, calls
  the provider outside any scope, and settles it in another
  (architecture 10).
- `chat` / `reply` claims a `queued` reply in a short tenant scope, runs the
  model and tool loop outside any scope — writing the reply's stream as
  `message_chunks` rows in short scopes as it goes, each tool in a scope of
  its own — and settles it in another. It retries only while nothing has been
  written (ADR-014, architecture 10 § Chat).
- `billing` / `apply-billing-event` reads the subscription a stored event
  names from Dodo, outside any scope, and applies it inside the Workspace's
  tenant scope; the webhook route stores the event first and enqueues it
  after (architecture 11).

## Scheduled work

Repeatable work uses BullMQ Job Schedulers (`queue.upsertJobScheduler`), not
the removed `repeat` option. `MaintenanceSchedules` upserts one for each
scheduled job when the worker boots, under the job's own name, so any number
of workers and deploys leave exactly one of each, at the cadence the running
code's config names. The first run is due at once, and BullMQ adds the next
as each one starts. The jobs run on the `maintenance` queue, one at a time
per worker; a run that fails is not retried, because the next run takes up
whatever it left.

| Job                      | Every                                       | Does                                                                                                                                |
| ------------------------ | ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `sweep-stuck-replies`    | minute (`chatConfig.sweep.everyMs`)         | settles `failed` the chat replies whose job is gone, so their conversations take a message again (architecture 10 § Stop and retry) |
| `prune-idempotency-keys` | hour (`apiConfig.idempotencyPrune.everyMs`) | deletes the stored `Idempotency-Key` answers past their expiry (architecture 03 § Idempotency keys)                                 |
| `prune-auth-records`     | hour (`authConfig.prune.everyMs`)           | deletes expired sessions, auth tokens and OAuth states, and old sign-in failures (architecture 03 § Deletion and retention)         |

A scheduled job names no Workspace, and for the two that clean up tenant
rows no tenant scope can say which Workspaces have work. So a run of either
first asks a fixed `acme_private` lookup
(architecture 02 § The `acme_private` lookups) through
`MaintenanceRepository` — a root-pool exception that reads no table —
which answers Workspace ids alone, `maintenanceConfig.workspacePage` at a
time, in id order, until a page comes back empty. It then opens **each of those Workspaces' own scope in
turn** and does that Workspace's work inside it, as the runtime role under
row-level security: no statement of a clean-up can reach two Workspaces, so a
clean-up of one never touches another's rows. A Workspace whose clean-up
fails is logged and passed over; the run finishes the others and then fails
(`MaintenanceIncompleteError`), so the failure shows among the failed jobs
instead of being lost among the Workspaces that went well.

`prune-auth-records` is the exception that needs none of that. The rows it
deletes — `sessions`, `auth_tokens`, `oauth_states`, `login_attempts` —
carry no `workspace_id` and sit under no tenant policy, so there is no
Workspace to enter: it calls `AuthRepository.pruneExpired` on the root pool,
which that repository is already the named exception for (architecture 02 §
Invariants), with no lookup and no scope. A pass deletes at most
`authConfig.prune.batchSize` rows of each table, and a run makes passes until
one removes fewer than that or it has made `maxBatches`; the rest waits for
the next hour. It deletes only what was already refused: a session at or past
its `expires_at` no longer authenticates, an expired token or OAuth state is
a dead link, and a sign-in failure older than the lockout window is no
longer counted — so it signs nobody out and lifts no lockout. A row goes
only when it has expired by the database's clock as well as the worker's, so
a worker whose clock runs ahead deletes nothing still in use
(`test/auth-prune.e2e-spec.ts`). The worker provides the repository itself
(`maintenance-worker.module.ts`); `AuthModule`, with its controllers, is not
loaded there.

A scheduler is the one producer with no commit to follow: it is not work for
a row, and its payload is empty. Adding a scheduled job is its name in `JOBS`
and the registry, its cadence in its feature's config, a row of
`MAINTENANCE_SCHEDULES` and a case in `MaintenanceProcessor` — and, when it
must find its Workspaces, a lookup that returns their ids and nothing else,
with its row in architecture 02 and in the RLS suite's list.

## Invariants

1. A job is enqueued only inside an `afterTenantCommit(...)` callback, the
   account-mail and billing-webhook exemptions aside, each after the root-pool
   write it follows has resolved (the lint rule, proved by
   `eslint.config.spec.ts`; `test/enqueue-after-commit.int-spec.ts`: a rolled-back
   invite or sign-up leaves no job). A scheduled job is added by its Job
   Scheduler, which follows no row and carries no payload.
2. Processors are provided only by `*-worker.module.ts` modules imported only
   by `worker.module.ts`; every queue has one; each runs in `runJob` and
   throws `UnknownJobError` on an unknown name (`src/worker.module.spec.ts`).
3. Queue and job names are declared once, in `@acme/shared/constants/queues`.
4. No line a job writes carries a secret or its payload — a mail's payload
   holds its link's token — (`test/log-redaction.e2e-spec.ts` runs the jobs
   its requests queued through their processors).
5. The worker refuses to boot without a key for a provider
   `MODEL_PROVIDERS_CONFIGURED` names (`src/worker-startup.spec.ts`).
6. A scheduled clean-up of tenant rows works in one Workspace's scope at a
   time and changes no row of another; what it reads across Workspaces is
   their ids (`maintenance.processor.spec.ts`, `test/maintenance.e2e-spec.ts`,
   `test/row-level-security.int-spec.ts`). The one that opens no scope,
   `prune-auth-records`, deletes from four tables that carry no
   `workspace_id` (architecture 03 § Tables); that it opens no scope and asks
   no lookup is `maintenance.processor.spec.ts`'s, and what it deletes
   `test/auth-prune.e2e-spec.ts`'s.
7. Each scheduled job has exactly one Job Scheduler, however many workers
   boot (`test/maintenance.e2e-spec.ts`).

## Open items

- A Job Scheduler whose job is removed from the code stays registered until
  someone removes it (`queue.removeJobScheduler`): nothing reconciles the
  schedulers in the database with `MAINTENANCE_SCHEDULES`.
- No dead-letter alerting: failed jobs are visible to `queue:failed` and in
  the logs' `job failed` lines, and nothing pages anyone
  (architecture 09 § Observability).
