# ADR-014 · Chat replies stream from the worker through PostgreSQL to a server-sent events route

**Status:** Accepted · **Date:** 2026-12-30 · **Scope refs:** 11 ·
**Related:** ADR-010, ADR-003, ADR-005

## Context

Chat (scope 11) needs the reply on screen as the model writes it, and a
reply is a loop: the model answers, or calls a tool and is called again. ADR-010
holds that a provider call is made only in the worker: the keys are there, a
request holds no connection for a minutes-long call, and the queue owns
retries. Its own consequences name the cost — "streaming it to the browser
would need a server-sent events route of its own" — and this record is that
route.

Three constraints shape it:

- **The worker and the API are separate processes**, so the tokens must cross
  between them, and the only shared infrastructure is PostgreSQL (ADR-003: no
  Redis).
- **Tenant isolation** (ADR-005): whatever carries the tokens is tenant data
  and is read and written inside a tenant transaction as the runtime role. A
  stream may not hold one transaction open for its lifetime: a pooled
  connection per open tab exhausts the pool.
- **A browser's connection is not reliable**: tabs reload, proxies drop idle
  responses, and a reply must survive both without being paid for twice.

## Decision

**The worker makes every call; a table carries the tokens; the API relays
them.** ADR-010 stands unchanged — no request calls a provider.

1. **The worker writes chunks.** `ChatProcessor` (queue `chat`, job `reply`)
   runs the model-and-tool loop and appends what happens to `message_chunks`,
   a tenant table under row-level security: one row per event, numbered by
   `seq` from 1 within its message, of a kind in `CHAT_STREAM_EVENT` (`text`,
   `tool_call`, `tool_result`, `reset`). Text deltas are batched: the worker
   syncs every `chatConfig.flushMs` (200 ms), one short tenant scope per sync,
   never one per token. The provider call itself is made outside any scope
   (`OutboundHttp` refuses inside one).
2. **The API relays them.** `GET /messages/:messageId/stream` is the one
   `@TenantStream()` route: `TenantTransactionInterceptor` opens nothing for
   it, and the handler reads in a loop of short scopes — each one checks the
   caller's membership and permission again, then reads the chunks past the
   last `seq` it sent and the message's state. It polls every
   `chatConfig.streamPollMs` (250 ms) while chunks are arriving and backs off
   to `streamIdlePollMs` (1 s) while none are. `TenantRouteCheck` fails the
   boot on `@TenantStream()` anywhere but a session-scoped `GET`.
3. **The row is the truth; the chunks are a view of it.** When the reply
   settles the worker writes the whole message — its parts, state, usage —
   and deletes its chunks in the same transaction. The stream's last event,
   `done`, carries that message, and a reader replaces whatever it
   accumulated with it. A reader therefore never depends on having seen every
   chunk.
4. **Reconnecting is a query parameter.** Every event carries `id: <seq>`; a
   reader that lost its connection asks again with `?after=<seq>` and gets
   what followed, or `done` if the reply settled meanwhile. A reader with no
   position starts from 0 and replays the reply so far. No new header crosses
   CORS. The server ends a stream after `streamMaxMs` (ten minutes) so no
   response is immortal; the reader reconnects the same way.
5. **Starting over is an event.** A provider failure before any chunk was
   written is retried on the queue's ladder, unseen. After the first chunk the
   reply settles `failed` with what it wrote, and a Member retries it. Only a
   redelivered job — a worker that died mid-reply — restarts a reply that has
   chunks: it deletes them and writes `reset` at the next `seq`, which tells
   every reader to clear what it showed. Tools must therefore be safe to run
   twice; the registry accepts read-only tools, and a tool that writes needs
   its own idempotency before it joins.
6. **Cancelling is a column.** `POST /messages/:messageId/cancel` settles a
   `queued` reply at once and sets `cancel_requested_at` on a `streaming`
   one. The worker reads the flag in every sync, and at least every
   `chatConfig.cancelPollMs` (1 s) when it has nothing to write, aborts the
   provider call through its `AbortSignal`, and settles the reply `cancelled`
   with what it wrote. A job that finds its reply already settled does
   nothing.
7. **One reply at a time per conversation**, held by a partial unique index on
   `messages` (`state in ('queued', 'streaming')`), so the history a reply is
   given cannot change under it.
8. **A reply nobody is writing is settled by whoever notices.** `streaming`
   has one way out, a settlement, and a worker can be gone before it writes
   one — while the rule above keeps its conversation from taking another
   message. So a job's last attempt settles the reply `failed`, with what
   its stream held, before it fails. A worker that died outright, or a
   database away for the whole ladder, never reaches that line; then a stop
   is the way out: one no worker has answered within
   `chatConfig.stopGraceMs` (15 s; a live worker answers in about one) is
   honoured by the next `cancel`, or by the reply's open stream, which
   settles it `cancelled` from its stored chunks. Each sync holds the
   reply's row `streaming` while it appends, so a worker that was only slow
   finds the reply settled at its next write and stops, and a settled reply
   never gains a chunk. A reply nobody stops is settled by the worker's own
   clock: a scheduled sweep settles `failed` any reply in flight for longer
   than `chatConfig.sweep.staleAfterMs` whose `reply` job is no longer on the
   queue to write it and whose stream has gained no chunk for
   `chatConfig.sweep.quietMs`, under the same hold of the reply's row
   (architecture 10 § Stop and retry).

`chat` is its own queue, not `ai`: a person is watching, so its ladder is
short (three attempts, two seconds apart at first) and its concurrency is its
own, and a backlog of generations cannot delay a reply.

## Consequences

- ADR-010's guarantees carry over whole: keys in the worker only, no request
  blocked on a provider, `409 provider_unavailable` from the API's read of
  `MODEL_PROVIDERS_CONFIGURED`.
- The reply is durable while it is being written: a reload, a second tab and
  a second Member all read the same chunks, and a dropped connection costs
  nothing.
- **Latency.** A token reaches the browser up to `flushMs + streamPollMs`
  (about half a second) after the provider sent it. Text arrives in small
  bursts rather than token by token.
- **Database load.** Each streaming reply costs the worker about five small
  transactions a second, and each open stream costs the API four while chunks
  arrive and one while idle. That is comfortable for tens of concurrent
  replies on one PostgreSQL and is the first thing to revisit past that.
- **A stream holds an HTTP connection, not a database one.** Each poll takes a
  pooled connection for a few milliseconds, so open streams queue for the
  pool rather than exhaust it.
- **A redelivered job pays the provider twice** for the part it had already
  generated. It is rare (a worker crash), and the alternative — resuming a
  provider stream — does not exist.
- `message_chunks` is churn: rows live for the seconds a reply takes.
  Autovacuum handles it at this volume; a deployment with heavy chat traffic
  should watch its bloat.
- A proxy in front of the API must not buffer `text/event-stream`. The route
  sends `Cache-Control: no-cache, no-transform` and `X-Accel-Buffering: no`.
- **A sweep, on a clock of its own.** A reply whose worker died is settled
  by its reader's stop within the grace, or — when nobody stops it — by the
  scheduled `sweep-stuck-replies` job, within about ten minutes; until then
  a send to its conversation answers `409` naming the reply in progress.
  The sweep costs a Job Scheduler, a queue and a lookup across Workspaces
  that returns their ids; it decides by the reply's job and its chunks, not
  its age, so a long reply that is still being written is not failed under
  its worker. A worker whose job BullMQ has failed and which has written
  nothing for two minutes is taken for gone; should it be alive, it finds
  the reply settled at its next write and stops, as after a stop.
- **A stream checks its reader, not its session, between reads.** The guard
  authenticates the session once, as the stream opens; each read re-checks
  membership and `conversation:read`. A session revoked while a stream is
  open keeps reading that one reply until the stream ends — ten minutes at
  most — and nothing else.

## Alternatives considered

- **Call the provider from the request and stream its response.** The
  simplest transport and what ADR-010 forbids: the API would hold provider
  keys, a tool loop would pin a request for minutes, a dropped connection
  would lose the reply or orphan the call, and nothing would retry.
- **`LISTEN`/`NOTIFY` instead of polling.** Lower latency and no idle polls,
  but each API process needs a dedicated listening connection on the root
  pool — a new exception to ADR-005's "no tenant read outside a scope" — and
  a notification still only says "look": the chunks would be read from the
  table in a scope anyway. Worth adding as a wake-up signal when polling
  shows up in the database's load.
- **Redis pub/sub or streams.** The usual answer, and ruled out by ADR-003: it
  is a second datastore to run for one feature.
- **Updating the message row in place and polling it.** No second table, but
  every flush rewrites a growing `jsonb`, and a reader cannot ask for "what is
  new" without diffing.
- **WebSockets.** Bidirectional, which chat does not need: the only message
  upstream is cancel, and that is a `POST`. SSE is plain HTTP, passes the
  existing guard, CORS and proxies, and reconnects with a query parameter.
- **`EventSource` with `Last-Event-ID`.** The browser's own reconnect, but it
  cannot send the app's credentials policy or be aborted cleanly per reply,
  and its header would join the CORS list. `fetch` reading the body does the
  same with `?after=`.

## Revisit when

Stream polling is visible in PostgreSQL's load, or the half-second batching
is felt: add a `NOTIFY` wake-up per message (the chunks stay where they are),
or move the transport to Redis in the same change that moves the queues there
(ADR-003's own exit).
