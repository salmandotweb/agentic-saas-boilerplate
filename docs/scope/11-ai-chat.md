# 11 · AI chat

**Status:** Built · **Architecture:** 10, 06, 02 · **Decisions:** ADR-014,
ADR-010, ADR-005

## Goal

A Member can talk to an AI model about the team's work: they write a message,
the reply appears word by word as the model writes it, and the model can look
things up in the Workspace with tools before it answers. A conversation is
the Workspace's: every Member can read it and carry it on. It is the
template's example of a streamed, multi-step AI feature — the place a product
adds its own tools and its own system prompt — beside the one-shot
generations of scope 07.

## Behaviour

| Feature                       | What the user sees                                                                                                                                                                                                                            | Proved by                                                                            |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Starting a conversation       | A `member` or above starts one with a model from the list or the default; it takes its title from the first message until someone renames it                                                                                                  | `conversations.service.spec.ts`, `conversations.e2e-spec.ts`                         |
| Sending a message             | A message of up to 8,000 characters is stored and its reply appears at once as queued; a second message is refused while a reply is still being written                                                                                       | `messages.service.spec.ts`, `chat-messages.e2e-spec.ts`                              |
| The reply streams             | The reply's text arrives as the model writes it, in order, over one long response; the finished message replaces what was streamed                                                                                                            | `chat.processor.spec.ts`, `core/reply-run.spec.ts`, `chat-messages.e2e-spec.ts`      |
| Picking the stream up again   | A dropped connection, a reload or a second tab picks the reply up where it was: nothing is lost and nothing is shown twice; a reply that had to start over tells the page to clear what it showed                                             | `core/sse.spec.ts`, `chat-messages.e2e-spec.ts`, `use-reply-stream.test.tsx`         |
| Tool use                      | The model may call a tool before it answers; the page shows each call, what it looked up and how it went. A reply takes at most six model steps                                                                                               | `core/reply-run.spec.ts`, `tools/tool-registry.spec.ts`, `chat-messages.e2e-spec.ts` |
| The Projects tool             | `list_projects` reads the Workspace's Projects, by name and state, with the permissions of the Member who sent the message; it can never read another Workspace's                                                                             | `tools/list-projects.tool.spec.ts`, `chat-messages.e2e-spec.ts`                      |
| Stopping a reply              | `Stop` ends a reply within about a second; what was written stays, marked as stopped                                                                                                                                                          | `messages.service.spec.ts`, `chat.processor.spec.ts`, `chat-messages.e2e-spec.ts`    |
| Trying a reply again          | A failed or stopped reply that is the conversation's last can be tried again; the new reply takes its place in the transcript                                                                                                                 | `messages.service.spec.ts`, `chat-messages.e2e-spec.ts`                              |
| When a reply fails            | A sentence the reader can act on, never the provider's own error; what was written before the failure stays                                                                                                                                   | `core/reply-outcome.spec.ts`, `chat.processor.spec.ts`                               |
| The monthly allowance         | Past the plan's chat messages this month (Free 100, Pro 5,000, Enterprise unlimited), sending and retrying are refused with the limit, the count and the plan that lifts it                                                                   | `messages.service.spec.ts`, `chat-messages.e2e-spec.ts`                              |
| A model this deployment lacks | A conversation on a model whose provider is not set up here is refused before anything is queued                                                                                                                                              | `messages.service.spec.ts`, `chat-messages.e2e-spec.ts`                              |
| Renaming and deleting         | A `member` renames a conversation or changes its model, and deletes one that has no reply in progress. Deleting removes every message's text; the replies' usage rows stay, without their conversation, so the month's count does not go down | `conversations.service.spec.ts`, `conversations.e2e-spec.ts`                         |

## API

The registry's rows ([API routes](../architecture/00-registry.md#api-routes)),
session only:

| Route                                          | Answers                                                                                                                                                                                                                                                                         |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /workspaces/:workspaceId/conversations`   | a cursor page of `conversationSchema`, the most recently active first                                                                                                                                                                                                           |
| `POST /workspaces/:workspaceId/conversations`  | `createConversationSchema` (optional `title`, optional `model` from `MODEL_CHOICES`) → `201`; with an `Idempotency-Key`                                                                                                                                                         |
| `GET /conversations/:conversationId`           | one conversation, by its id alone; `404` for an unknown or foreign id                                                                                                                                                                                                           |
| `PATCH /conversations/:conversationId`         | `updateConversationSchema` (`title`, `model`), a merge-patch                                                                                                                                                                                                                    |
| `DELETE /conversations/:conversationId`        | `204`; `409 invalid_state_transition` while a reply is in progress                                                                                                                                                                                                              |
| `GET /conversations/:conversationId/messages`  | a cursor page of `messageSchema`, oldest first, replaced replies left out                                                                                                                                                                                                       |
| `POST /conversations/:conversationId/messages` | `sendMessageSchema` (`content`) → `201`, `{ message, reply }`: the stored message and its `queued` reply; with an `Idempotency-Key`. `409 invalid_state_transition` while a reply is in progress, `409 provider_unavailable`, `403 plan_limit_reached` (`chatMessagesPerMonth`) |
| `GET /messages/:messageId`                     | one message, by its id alone                                                                                                                                                                                                                                                    |
| `GET /messages/:messageId/stream`              | `text/event-stream`: the reply's events after `?after=<seq>` (0 when absent), then `done`. A settled message answers `done` at once                                                                                                                                             |
| `POST /messages/:messageId/cancel`             | `200`, the message: a `queued` reply is `cancelled` at once, a `streaming` one within about a second, a settled one is returned as it is. `409 invalid_state_transition` for a message that is not a reply                                                                      |
| `POST /messages/:messageId/retry`              | `201`, the new `queued` reply; with an `Idempotency-Key`. `409 invalid_state_transition` unless the reply is `failed` or `cancelled` and the conversation's last; the allowance and the provider are checked as for a send                                                      |

A conversation carries `id` (`conv_`), `workspace_id`, `title`, `model`,
`created_by`, `created_at` and `updated_at`. A message carries `id` (`msg_`),
`workspace_id`, `conversation_id`, `role`, `state`, `parts`, `model`,
`failure`, `input_tokens`, `output_tokens`, `reply_to`, `created_by`,
`created_at` and `completed_at`. `parts` is the message in order: `text`
parts and `tool_call` parts, each call with its `id`, `name`, `title`,
`input`, `state` (`TOOL_CALL_STATE`) and `summary`.

### The stream

One event per line group, as server-sent events. Every event but `done`
carries `id: <seq>`, the position a reader passes back as `?after=` to carry
on (`CHAT_STREAM_EVENT`):

| Event         | Data                            | Means                                                              |
| ------------- | ------------------------------- | ------------------------------------------------------------------ |
| `text`        | `{ delta }`                     | more of the reply's text                                           |
| `tool_call`   | `{ id, name, title, input }`    | the model called a tool; it is running                             |
| `tool_result` | `{ id, state, summary }`        | the call finished: `succeeded` or `failed`, and a sentence to show |
| `reset`       | `{}`                            | the reply started over: clear what this stream has shown           |
| `done`        | `{ message }` (`messageSchema`) | the reply settled; the message is the truth, and the response ends |

A comment line every fifteen seconds keeps proxies from closing an idle
stream. The server ends a stream that has been open ten minutes without
`done`; the reader opens it again from its last `seq`.

## States

A message's `state` is `MESSAGE_STATE`, stored. A `user` message is written
`completed` and never moves. A reply (`assistant`):

```
queued ──▶ streaming ──▶ completed     the parts and the token usage
      │            ├──▶ failed        a reader-safe reason; what was written stays
      └────────────┴──▶ cancelled     stopped by a Member; what was written stays
```

- **queued** — written by the request with its `reply` job, enqueued once the
  rows have committed. A cancel settles it at once.
- **streaming** — the worker has claimed it and is calling the model. A
  provider failure before anything was written is retried on the queue's
  short ladder; after that it settles `failed` with what was written. No
  reply is left here by a worker that is gone: a job's last attempt settles
  it `failed`, and a stop no worker answers within 15 seconds settles it
  `cancelled` with what its stream held (ADR-014). A reply nobody stops —
  `queued` or `streaming`, with no job left to write it — is settled `failed`
  by the worker within about ten minutes, so its conversation can be tried
  again; a reply that is still being written is never failed for its age.
- **completed**, **failed** or **cancelled** — settled, with `completed_at`;
  it never moves again. A `failed` or `cancelled` reply that is tried again is
  marked replaced (`superseded_at`) and leaves the transcript; its row still
  counts toward the month.

At most one reply per conversation is `queued` or `streaming`.

## Roles and plan gates

| Action                                   | Floor    | Permission           |
| ---------------------------------------- | -------- | -------------------- |
| Read conversations, messages, a stream   | `viewer` | `conversation:read`  |
| Start, rename, delete; send, stop, retry | `member` | `conversation:write` |

- **Plan**: `chatMessagesPerMonth` counts the replies started since the first
  instant of the month in UTC — one for each message sent and each retry —
  checked with the Workspace row held so two sends take turns (scope 06). A
  failed, stopped or replaced reply still counts, and so does one whose
  conversation was deleted.
- **Deployment**: a reply runs only if its model's provider is in
  `MODEL_PROVIDERS_CONFIGURED`; the worker holds the key.
- **Tools** run with the permissions of the Member who sent the message, read
  again when the tool runs: `list_projects` needs `project:read`, so a Member
  removed mid-reply gets a refusal the model is told about, not data. A tool's
  results are stored in the conversation, where a `viewer` reads them too, so
  no tool may need a permission a `viewer` does not hold: the worker does not
  start with one that does.
- **A stream's reader** is checked again at every read, so a Member removed
  while a reply streams is sent nothing written after they left.
- **Deleting** a conversation also forgets the answers stored against its
  `Idempotency-Key`s — its create, its sends and its retries, expired or not —
  which would otherwise keep a deleted message's text: replayed for a day, and
  stored until the worker's hourly prune deletes them. A key forgotten this
  way is a new one: the same request answers `404`.
- **Service tokens** cannot use chat.
- **The audit log** records `conversation.created` and
  `conversation.deleted`; messages are content and are not audited.

## UI

`/chat` (the sidebar's "Chat", `g c`) opens with the composer — the message,
the model picker and `Send`, the page's primary action in `primary` — over
the Workspace's conversations, the most recently active first, each with its
title, who started it and when it was last active. Sending from there starts
a conversation and opens it. The empty state says what chat is for and offers
the composer.

`/chat/:conversationId` is the transcript: each message with its author, the
reply's text as it streams with a caret while it is being written, and each
tool call as a row that says what was looked up and how it went, opening to
its input. The composer sits under the transcript; while a reply is being
written its action is `Stop`. A failed reply shows its reason and `Try
again`; a stopped one says it was stopped and offers the same. The
conversation's menu renames it and deletes it, through `DangerConfirm`. A
`viewer` reads everything and is told whom to ask to take part. A refusal
over the allowance shows inline as the plan limit; a model this deployment
cannot run is explained in place. A stream that drops says so quietly and
picks itself up; one that cannot is an error with a retry.

Every state — empty, loading, streaming, a running tool, stopped, failed,
over the allowance, AI not set up, the stream reconnecting — is in the
gallery's Chat section (`app/design-system/sections/chat.tsx`). The public
docs explain chat on `/docs/concepts/ai-chat`, which the empty list links.

## Tests

- API: `conversations.service.spec.ts`, `messages.service.spec.ts` (the order
  of the refusals, the enqueue after commit, cancel and retry),
  `chat.processor.spec.ts` (claim, settle, retry before the first chunk, the
  redelivered job's `reset`, cancel, the last attempt's settlement),
  `stuck-replies.service.spec.ts` (which replies the sweep settles, and the
  ones whose job may still write them, which it leaves),
  `core/stored-stream.spec.ts`, `core/reply-run.spec.ts` (the
  model-and-tool loop, the step cap, an aborted call),
  `core/reply-outcome.spec.ts`, `core/history.spec.ts`,
  `core/reply-writer.spec.ts` (the text batched into chunk rows),
  `core/sse.spec.ts`, `tools/tool-registry.spec.ts`,
  `tools/list-projects.tool.spec.ts`, and the stub provider's scripted turns
  (`stub.spec.ts`); `test/conversations.e2e-spec.ts` (the conversation routes,
  their floors, idempotency and a foreign Workspace's refusal) and
  `test/chat-messages.e2e-spec.ts` (every message route refused across
  Workspaces, send, the stream's replay and reconnect, cancel, a stop no
  worker answered, retry,
  `provider_unavailable`, Free's monthly allowance, and the worker's path
  through a real BullMQ worker with the stub provider, the tool loop
  included); `test/maintenance.e2e-spec.ts` (the scheduled sweep against the
  database and BullMQ: a dead reply settled, a live one left, and one
  Workspace's sweep changing nothing in another); the three tables' rows and the two `item_scope` branches in
  `test/row-level-security.int-spec.ts`; the routes in
  `test/role-floors.e2e-spec.ts`.
- Shared: `schemas/conversation.test.ts`, `schemas/message.test.ts`.
- Web, under `apps/web`: `features/chat/chat.test.ts` (titles, names, the
  parts a stream event adds), `hooks/use-reply-stream.test.tsx` (the stream
  followed, its `reset`, its reconnects from the last event and the give-up)
  and `hooks/use-chat.test.tsx` (the caches each write moves, one
  `Idempotency-Key` per request); `components/transcript.test.tsx` (every
  state of a reply and a tool call), `chat-composer.test.tsx`,
  `conversation-list.test.tsx` and `conversation-header.test.tsx`;
  `sseParser` and `apiStream` in `lib/api.test.ts`; `/chat` for a member and
  for a viewer in `app/empty-states.test.tsx`, `/chat/:conversationId` in
  `app/(app)/unknown-id.test.tsx`, both routes in
  `app/route-boundaries.test.tsx`, and the gallery's Chat section, which
  `patterns.test.tsx` holds to every state the screens draw. The two
  containers, `ChatHome` and `ConversationView`, are typed and linted, not
  tested.

## Out of scope

Private conversations (one Member's own), attachments and images, editing a
sent message, branching a conversation, web search from chat, tools that
write, tools above the `viewer` floor, replaying earlier turns' tool results
to the model (it is given their text), summarising a long history (the last
forty messages are sent), model-written titles, per-Member allowances, and
showing each reply's cost.
