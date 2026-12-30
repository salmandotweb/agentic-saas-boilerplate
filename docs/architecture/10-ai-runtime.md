# 10 · AI runtime

**Scope refs:** 07, 11 · **Decisions:** ADR-010, ADR-014, ADR-003, ADR-007

How the template calls a language model: the provider layer that speaks each
vendor's HTTP API, the bindings and prices it knows, and the two features
built on it: AI generations, a prompt answered once, and chat, conversations
whose replies stream and may use tools. All of it describes code that exists.

## The rule: calls only in the worker

A model call takes seconds to minutes, can fail halfway and costs money on
every attempt. So no request ever makes one (ADR-010):

- **Latency and connections.** A request that waited on a model would hold its
  pooled connection and tenant transaction for the whole call; `OutboundHttp`
  refuses a call inside a tenant scope for exactly this reason.
- **Retries belong to the queue.** A provider that is rate-limited or down is
  retried on the `ai` queue's backoff, visibly, with an attempt budget — not
  by a loop inside a request, and not by a vendor SDK's own retries fighting
  BullMQ's.
- **Keys live in the worker alone.** The provider keys (`ANTHROPIC_API_KEY`,
  `OPENAI_API_KEY`) are given to the worker, never the API. The API decides
  availability from a non-secret signal, `MODEL_PROVIDERS_CONFIGURED`, set on
  both.
- **Survives a deploy.** A queued generation is a row and a job; a worker that
  restarts mid-call leaves a job BullMQ hands to the next one.

`AiProvidersModule`, the only thing that builds adapters with credentials, is
imported only by worker modules.

## Provider availability

`ProviderAvailability` (`modules/ai/provider-availability.ts`) answers two
questions:

| Question                                    | Asked by            | Answered from                                     |
| ------------------------------------------- | ------------------- | ------------------------------------------------- |
| May a generation use this provider?         | the API, on create  | `MODEL_PROVIDERS_CONFIGURED` (`anthropic,openai`) |
| Does this worker hold the keys it promised? | the worker, at boot | the key env vars                                  |

A create whose model's provider is not listed is `409 provider_unavailable` —
nothing is spent on a job no worker could run. `WorkerModule` calls
`assertWorkerKeys()` in its constructor, before any lifecycle hook: a
deployment whose list names a provider without its key fails to boot rather
than failing every job; a provider left out of the list needs no key. The
worker's health check reports which keys it holds (architecture 09 § Health).

## The provider layer

`apps/api/src/modules/ai/core/providers/` — one call to one model, and
nothing else: orchestration, retries, persistence and tool execution belong to
the caller.

| File                      | Holds                                                                                                                                                                                                                           |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ai-provider.ts`          | the `AiProvider` interface: `run(request, signal)` → `AsyncIterable<ProviderEvent>`, `contextWindow(model)`; the request, message, tool, usage and event types, and `ProviderContinuation`; `ProviderTransport`                 |
| `ai-provider-registry.ts` | resolves a `provider:model` binding to its adapter; a binding it cannot read is `invalid_request`, a provider with no adapter `unavailable`                                                                                     |
| `anthropic.ts`            | the Messages API (`POST https://api.anthropic.com/v1/messages`), streamed as server-sent events                                                                                                                                 |
| `openai.ts`               | the Responses API (`POST https://api.openai.com/v1/responses`), streamed as server-sent events                                                                                                                                  |
| `provider-stream.ts`      | the SSE framing, the strict readers every adapter uses on a vendor's JSON, tool-name encoding                                                                                                                                   |
| `provider-config.ts`      | the endpoints, the timeouts, the explicit context windows, the per-model request fields (`temperature` for the retiring models, `include` for the ones that reason), the request size cap, the most output one stream can carry |
| `token-usage.ts`          | `requestUsage`, which decides one request's long-prompt share; `addTokenUsage`, the one way usage is added up; `promptTokens`, a prompt's whole length                                                                          |
| `provider-error.ts`       | `ProviderError`: a code, whether it is retryable, the status and `retryAfterMs` — never a vendor's message or body                                                                                                              |
| `untrusted-data.ts`       | `untrustedData(name, value)`: content from outside wrapped as data a source cannot close                                                                                                                                        |
| `stub.ts`                 | a deterministic provider for tests and previews, injected explicitly — a missing key never selects it                                                                                                                           |

### Raw HTTP through `OutboundHttp`

The adapters speak each vendor's HTTP API directly, and their transport is
`OutboundHttp.stream` — structurally, through the `ProviderTransport`
interface, so no vendor SDK or Nest type crosses the boundary. Every call gets
`OutboundHttp`'s protections: public addresses only, pinned; `https:`; a size
cap both ways; no redirects; a circuit per host (architecture 07 § Outbound
requests). The vendor SDKs — `@anthropic-ai/sdk`, `openai` — are lint-banned,
because each makes its own requests around all of that; ADR-010 records the
sanctioned way back to one.

### Streaming and events

An adapter yields events as the vendor streams them: `text` deltas,
`tool_call` and `tool_result`, cumulative `usage` snapshots, and one final
`done` with the stop reason (`end_turn`, `tool_use`, `max_tokens`, `refusal`,
`pause_turn`) and the call's usage: input billed at the ordinary rate, input
read from the provider's cache, input written to it, output, web search
requests, and the long-prompt share of each token count (§ The price book).
A stream that ends without `done` never finished and is `invalid_response`.
`AI_PROVIDER_TIMEOUT_MS` (default 120 s) is how long a stream may stay
**silent** before the call fails: an idle timeout, not a total, and an env
var because egress differs between deployments (ADR-007). Every event resets
it, the pings and empty deltas a vendor sends while a model thinks included;
Anthropic documents pings up to 30 s apart. The transport bounds the whole
stream separately, whatever the variable is set to (architecture 07 §
Outbound requests): 600 s from the name's lookup to the last event, and
16 MiB, which is sized to carry a reply at the output cap (§ Model
bindings). A reply still streaming at 600 s fails as `timeout`, and one past
16 MiB as `transport`, not retried.

A `done` that stopped for a tool also carries a `continuation`: the turn as
the vendor sent it, kept as an opaque string — a Claude turn's content blocks
with their thinking, a Responses turn's output items with their encrypted
reasoning. The caller never reads it. It hands it back as the assistant
message of the next call, in place of the text and tool calls it read from
the same turn, because both vendors require a reasoning model's turn back
whole before they take a tool's result.

### What the adapters send

Each adapter sends the least a current model accepts. Everything in this
section was read in the vendor's documentation on the date
`priceBookVersion` records. None of it has been run against a live key:
§ What a key still has to prove lists what that leaves open.

**Claude — the Messages API.** `x-api-key`, `anthropic-version: 2023-06-01`,
and a body of `model`, `system`, `messages`, `max_tokens`, `stream: true` and
`tools`.

- **No `thinking`, no `output_config.effort`, no `tool_choice`.** Claude Opus
  5.6 and Claude Sonnet 5.6 always think adaptively, and Claude Haiku 5.5
  does when the field is omitted. All three run at **`medium` effort when
  `output_config.effort` is omitted**, which is how the template runs them:
  it has no effort setting. Thinking counts toward `max_tokens`.
- **No sampling parameter** to a model that rejects one. On this API version
  the current models answer `400` to a non-default `temperature`, `top_p` or
  `top_k`, so `temperature` reaches only the older ids in
  `TEMPERATURE_MODELS` (`provider-config.ts`), and an unknown binding keeps
  the vendor's defaults rather than earning a `400`. Neither feature asks for
  one.
- **Thinking goes back unchanged.** A response may open with `thinking` or
  `redacted_thinking` blocks; their text is empty unless a request asks for a
  summary, and their `signature` is what the API reads. The adapter takes the
  answer from `text` blocks by type, never by position. When a turn stops
  for a tool (`stop_reason: "tool_use"`) its `continuation` is every content
  block of the turn, in order, as it streamed, and chat's loop sends that
  back as one assistant message followed by a user message that holds only
  `tool_result` blocks. Within one reply the request is append-only: the same
  `system`, the same `tools`, every earlier message as it was. Across turns
  and across a job's retries the history is rebuilt from stored text, so no
  thinking block is sent and the API has none to check against what came
  before it.
- **Web search** is the vendor's own tool. A tool named `web.search` becomes
  `web_search_20260209`, at most `aiConfig.webSearchMaxUses` uses a call,
  with `allowed_callers: ["direct"]` so it grants search and not code
  execution. Anthropic's documentation lists web search for the 5.6 models
  and names no version of the tool they reject; `web_search_20260318` is the
  newer one. A turn that calls search and a client tool together stops with
  `tool_use`; the reply to it carries only the `tool_result` blocks, and the
  search runs in the next request. No feature offers `web.search` yet.
- **`model_context_window_exceeded`**, the stop reason of a response that
  filled the context window, is read as `max_tokens`: the answer is cut
  short, which is what the output cap already means to every caller.

**OpenAI — the Responses API.** `authorization: Bearer …` and a body of
`model`, `input`, `max_output_tokens`, `store: false`, `stream: true` and
`tools`, each a `function` with `strict: false`.

- **The system prompt leads `input` as a `developer` message**; there is no
  top-level `instructions`. From GPT-6.2 the API places `instructions` after
  `input`, and OpenAI's guide says to put stable instructions in a leading
  `developer` message, where they are part of the prefix a prompt cache can
  reuse.
- **No `temperature`.** OpenAI's GPT-6.2 guide says to omit it. Only the
  `gpt-4.1` ids in `TEMPERATURE_MODELS` take one, until their shutdown.
- **No `reasoning`.** GPT-6.2 Sol reasons at `medium` effort when none is
  named, and its reasoning tokens count toward `max_output_tokens`.
- **`include: ["reasoning.encrypted_content"]` for a model that reasons.**
  With `store: false` nothing is kept on OpenAI's side, so a reasoning item
  is of use to a later request only with its `encrypted_content`. OpenAI's
  reasoning guide says a stateless response carries it without being asked,
  and that this `include` value is the older way to ask, still accepted. The
  adapter asks all the same, for the models in `OPENAI_REASONING_MODELS`
  (`provider-config.ts`, read by `providerModelParams` with the other
  per-model fields), so the replay of a function-call turn does not rest on
  a default. Nothing in OpenAI's documentation says the value is refused or
  charged for. It is not sent to `gpt-4.1`, which does not reason and for
  which nothing documents it, nor to an unknown binding.
- **A function-call turn goes back whole.** For a reasoning model, the
  reasoning items returned with a function call have to be passed back with
  that call's output. The adapter keeps every finished output item
  (`response.output_item.done`) in output order — reasoning items, messages
  with their `phase`, function calls with their ids — as the turn's
  `continuation`, and chat's loop sends them back as they arrived, followed
  by one `function_call_output` per call. Earlier turns go back as plain
  text, as they do for Claude.
- **Usage** is read at the terminal event. `input_tokens` is the whole
  prompt; of it, `input_tokens_details.cached_tokens` were read from the
  cache and `input_tokens_details.cache_write_tokens` written to it.
  `output_tokens` includes the reasoning tokens. A response cut short
  (`response.incomplete`) may report no usage at all.
- **Web search is not offered.** OpenAI's tool is `{ "type": "web_search" }`
  (`web_search_preview` is its legacy name). The adapter does not map
  `web.search` to it and refuses a request that offers one
  (`assertProviderRequest`).

### What a key still has to prove

No provider key was at hand when the model list was last revised, so the
adapters' specs run against fixtures shaped from the documented responses.
The documentation says what a request may contain; it cannot show that these
requests are accepted. Before a deployment relies on a provider, someone
holding its key runs a generation and a chat reply that uses `list_projects`
on each model it will offer, and checks:

| Check                                                               | Why the documentation does not settle it                                                                                                                                                                             |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Both complete on each offered model                                 | no request body here has met either API                                                                                                                                                                              |
| Claude: the step after a tool call is accepted                      | thinking blocks must go back unchanged, and the adapter sends back blocks it put together from the stream's events: the documented shape, never yet sent                                                             |
| OpenAI: the step after a tool call is accepted                      | the output items go back as they arrived, their ids and `status` included, under `store: false`; `include` is sent and documented as accepted, the replay itself is not shown                                        |
| No reply is cut short before its answer                             | thinking and reasoning count toward the cap, 32,000 tokens a generation and a chat step; it holds the room both vendors ask for, but what a prompt spends is seen by running it                                      |
| A long reply is read to its end                                     | a stream may run 600 s and 16 MiB, and one event 1 MiB; a reply at the cap needs 54 tokens a second or more to finish in time, no vendor publishes a speed, and the byte caps are sized from documented event shapes |
| OpenAI: a long stretch of reasoning does not look like silence      | Anthropic documents pings while a model thinks; OpenAI's streaming reference lists no keep-alive event, so reasoning for 120 s with no event would fail as `timeout`                                                 |
| A reply that uses tools fits its next request                       | each step's turn goes back whole, thinking signatures or encrypted reasoning included, and a request over 256 KiB is refused as `context_too_large`; neither vendor says how large those are after a long step       |
| The invoice matches `priceUsage` for a long prompt and a cached one | the tier boundary and `cache_write_tokens` are documented, not observed; how Claude Haiku 5.5's threshold treats one request that runs several search rounds is not written down                                     |
| Claude Opus 5.6 answers for this organization                       | it needs 30-day data retention (§ Model bindings)                                                                                                                                                                    |

### Errors

A `ProviderError` has a code and a retryable flag, and never carries the
vendor's message, body or an abort reason, so nothing a provider says can leak
into a row, a log line or a response:

| Code                                                       | Retryable | Typically                                              |
| ---------------------------------------------------------- | --------- | ------------------------------------------------------ |
| `rate_limited`, `timeout`, `transport`, `invalid_response` | yes       | a `429`, silence, a reset or `5xx`, a malformed stream |
| `authentication`                                           | no        | a `401` or `403`: the deployment's key                 |
| `invalid_request`, `context_too_large`                     | no        | a `4xx` the vendor meant; a request over 256 KiB       |
| `unavailable`, `aborted`                                   | no        | no adapter for the provider; the caller stopped        |

### Untrusted content

Anything that did not come from this code — a document, a tool's result, a web
page — is passed to a model through `untrustedData(name, value)`: JSON inside
an `<untrusted_data>` element whose `<` and `>` are escaped, so the content
cannot close the element and smuggle in instructions that read as the
system's. The Member's own prompt is the request, not untrusted data.

## Model bindings

A model is named by a binding, `provider:model` — `anthropic:claude-opus-5-6` —
stored and sent as one string. `parseModelBinding` and `formatModelBinding`
(`@acme/shared/constants/models`) are its only reader and writer; only the
first colon separates, so a vendor may put colons in its own ids.

| `MODEL_CHOICES` (what the web offers) | Label             | Context window | Priced by prompt length |
| ------------------------------------- | ----------------- | -------------- | ----------------------- |
| `anthropic:claude-opus-5-6` (default) | Claude Opus 5.6   | 1,000,000      | no                      |
| `anthropic:claude-sonnet-5-6`         | Claude Sonnet 5.6 | 1,000,000      | no                      |
| `anthropic:claude-haiku-5-5`          | Claude Haiku 5.5  | 1,000,000      | over 100,000 tokens     |
| `openai:gpt-6.2-sol`                  | GPT-6.2 Sol       | 1,050,000      | over 272,000 tokens     |

The default, `DEFAULT_MODEL_BINDING`, is `anthropic:claude-opus-5-6`, first in
the list; a generation that names no model uses it (`aiConfig.defaultModel`),
and so does a conversation (`chatConfig.defaultModel`). GPT-6.2 Sol's window
is 1,050,000 tokens, of which a request's input may be at most 922,000.

**The output cap is 32,000 tokens**, for one generation
(`aiConfig.maxOutputTokens`) and for each step of a chat reply
(`chatConfig.maxOutputTokens`). It is a ceiling on what one call can cost,
not what one spends: a model stops when it has answered. Every model on
offer thinks or reasons before it answers, and those tokens count toward the
cap, so a cap sized for the answer alone can end a call at `max_tokens` with
no answer in it. Both vendors say to leave room. OpenAI's reasoning guide:
reserve at least 25,000 tokens for reasoning and output until a prompt's
needs are known. Anthropic's migration guides: raise `max_tokens` by about
16,000 for work on documents, and allow about twice the output expected,
thinking included. Three things bound the cap from above:

- **A model's own output limit**, above which it refuses the request. The
  lowest a stored row may name is `gpt-4.1`'s 32,768, until its shutdown;
  every other model the price book knows takes 64,000 or more.
- **The stream the transport will read**: `MAX_STREAMED_OUTPUT_TOKENS`
  (`provider-config.ts`) is `outboundHttpConfig.streamMaxResponseBytes`,
  16 MiB, at 512 bytes a streamed token. `ai.config.spec.ts` and
  `chat.config.spec.ts` fail on a cap above this bound or the one before it.
- **The stream's 600 s**, which no spec can hold: how long a reply takes is
  the model's speed (§ What a key still has to prove).

Nothing subtracts the cap from a context window. A conversation's history is
cut by count (`chatConfig.historyMessages`), no caller reads
`contextWindow()` at run time, and a request too long to send is refused by
its size, 256 KiB, as `context_too_large`. A stored answer has no length
limit of its own.

A request may name only a `MODEL_CHOICES` binding. A stored row keeps the
binding it was made with, and the registry resolves any `provider:model`, so
a conversation started on a model that has left the list keeps running for as
long as its vendor serves that model; the web shows its binding where a label
would be.

**GPT-6.2 Sol is the OpenAI model on offer** because OpenAI's own guidance
names it: its model-selection guide says to start most API workflows there,
and its model page describes it as the model for everyday work. GPT-6.3
Astra is the flagship above it. `gpt-6-luna`, the smaller model OpenAI names
as the replacement for `gpt-4.1`, bills cache writes at a rate that is not a
whole number of cents per million tokens, which the price book cannot hold
(§ Keeping the model list current).

**Claude Opus 5.6 needs 30-day data retention.** Anthropic serves the default
model only to an organization or workspace that retains data for 30 days,
unless the organization is eligible to use it with zero data retention. An
organization on Anthropic's standard retention already meets this. One under
a zero-data-retention arrangement gets a `400` on every request to the model,
which the adapter reports as `invalid_request` and the feature settles as a
failed generation or reply. Such a deployment either enables 30-day retention
for the workspace its key belongs to or offers **`claude-opus-5-5`** instead:
the same rates and context window, already in the price book and
`provider-config.ts`, so the change is the Opus row of `MODEL_CHOICES` and
what names it (§ Keeping the model list current). Of the models on offer only
Opus 5.6 has the requirement, which is Anthropic's to change:
[Model-specific data retention requirements](https://platform.claude.com/docs/en/manage-claude/api-and-data-retention#model-specific-data-retention-requirements).

## The price book

`modules/ai/price-book.ts` is the only price table: per exact binding, the
whole cents per million tokens of input, cached input and output, and per
provider the cents per web search. `priceBookVersion` is the date the rates
were checked against the vendors' published prices, and `priceBookSources`
links the pages they were read from. It prices the models on offer, the
still-served ids a stored row may name (`claude-opus-5-5`,
`claude-sonnet-5-5`, `claude-opus-5`, `claude-sonnet-5`, `claude-sonnet-4-6`,
`claude-haiku-4-5`) and, until OpenAI shuts them down on 2027-01-14, the
`gpt-4.1` ids.

A price carries two things a flat rate cannot say:

- **A long-prompt tier.** Claude Haiku 5.5 and GPT-6.2 Sol price a request by
  the length of its prompt. A request whose prompt — every input token, the
  ones read from a cache and written to it included — is **over** the
  threshold is billed whole at a second set of rates, its output too; a
  prompt of exactly the threshold is still billed at the first. The price
  holds it as `longPrompt: { thresholdTokens, …rates }`. The tier belongs to
  one provider request, and what gets priced is an attempt's usage, many
  requests added up, so no total can decide it. Each adapter decides it per
  request, from that request's own reported usage (`requestUsage`), and
  `TokenUsage.longPrompt` carries the result: the part of each token count
  that came from long-tier requests. `addTokenUsage` is the one way usage is
  added, and it adds the share with the rest, so a reply's six steps, or an
  attempt and its retry, still price to the cent.
- **Cache writes nobody asked for.** GPT-5.6 and later write a prompt cache
  without the request opting in and bill the written tokens at their own
  rate, so `TokenUsage` has `cacheWriteInputTokens` and `gpt-6.2-sol` a
  `cacheWriteCentsPerMillion`. Claude writes a cache only where a request
  marks a `cache_control` breakpoint, and the adapter sends none, so no
  Claude price has a write rate. The change that starts sending breakpoints
  adds them — one per cache lifetime, which Anthropic prices apart.

`priceUsage(model, usage)` prices in BigInt arithmetic — the model's rates on
what lies outside the long share, its long-prompt rates on the share — and
rounds up once, at the end, so a fraction of a cent is never lost to a
per-call or per-tier rounding. It answers `{ priced: false }` rather than a
guessed figure for a binding it does not know, and for cache-write tokens on
a model with no write rate; it throws a `RangeError` for a count or a rate
that is not a nonnegative safe integer, and for a share larger than the usage
it is part of. A generation's and a reply's rows store the whole prompt as
`input_tokens`; the per-category usage reaches the processor
(`Completion.usage`, `ReplyRun.providerUsage`) and stops there, because
nothing stores a cost yet (§ Open items).

## Keeping the model list current

Vendors retire models on a published schedule and change prices on none.
Nothing checks either at run time, so it is a task: before a release, and
whenever a vendor announces a model.

**The four places an id lives.** Adding, replacing or removing a model
changes all four together:

1. `MODEL_CHOICES` in `packages/shared/src/constants/models.ts`: what a
   request may name, the default first. Rebuild `@acme/shared` after it.
2. `priceBook` in `apps/api/src/modules/ai/price-book.ts`: its rates, with
   its long-prompt threshold and its cache-write rate where the vendor has
   them.
3. `CONTEXT_WINDOWS` in `apps/api/src/modules/ai/core/providers/provider-config.ts`:
   its context window. Beside it, `TEMPERATURE_MODELS` only for a model that
   still accepts `temperature`, and `OPENAI_REASONING_MODELS` for an OpenAI
   model that reasons, which every one on offer does.
4. What names it to a reader: the table in § Model bindings; ADR-010 and
   scope 07 when the default moves; the `example` in the chat DTOs, then
   `pnpm --filter api openapi`; the web fixtures and the design-system
   specimens (`apps/web/features/*/fixtures.ts`,
   `apps/web/app/design-system/sections/`).

`price-book.spec.ts` fails on an offered binding with no price or no context
window of its own, `openai.spec.ts` on an offered OpenAI model that is not
asked for its encrypted reasoning, and `models.test.ts` on a default that is
not the first row. `git grep` for the old id finds the specs that name it. A
model whose output limit is under the output cap needs the cap lowered first
(§ Model bindings).

**The pages to read.** The same ones `priceBookSources` links:

| Vendor    | Prices                                                     | Retirements                                                           | Ids and context windows                               |
| --------- | ---------------------------------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------- |
| Anthropic | <https://platform.claude.com/docs/en/about-claude/pricing> | <https://platform.claude.com/docs/en/about-claude/model-deprecations> | <https://platform.claude.com/docs/en/models/overview> |
| OpenAI    | <https://developers.openai.com/api/docs/pricing>           | <https://developers.openai.com/api/docs/deprecations>                 | <https://developers.openai.com/api/docs/models>       |

Read a migration guide before offering a model from a new generation: what a
request may contain changes between them, and § What the adapters send is
written against the current one.

**`priceBookVersion`.** Set it to the date the pages were read, in the change
that edits a rate; a check that finds nothing to edit still moves the date,
so the next reader knows how old the table is. Update `priceBookSources` when
a page moves. A rate goes in as the vendor publishes it or not at all: the
table's unit is the whole cent per million tokens, so a rate with a fraction
of a cent needs the unit changed for every row first, never a rounding.

**Taking a model off the list.** Remove its `MODEL_CHOICES` row; keep its
price, its context window and any `TEMPERATURE_MODELS` entry for as long as
the vendor serves it, because stored rows still name it. Once the vendor has
shut it down, delete those too. A conversation still on the model then fails
each reply with the sentence for `invalid_request` until a Member picks
another model for it; a product with many of them moves them in a migration.

**What is due, as read on 2026-12-30.**

| Date                  | What                                                                                  | To do                                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 2027-01-14            | OpenAI shuts down `gpt-4.1` and `gpt-4.1-mini`, dated ids included; no longer offered | delete their price-book rows, context windows and `TEMPERATURE_MODELS` set; the output caps' model bound in their specs becomes 64,000 |
| 2027-01-22            | Anthropic retires `claude-opus-4-5`; never priced here                                | delete its two `TEMPERATURE_MODELS` entries                                                                                            |
| 2027-02-17 at soonest | Anthropic may retire `claude-sonnet-4-6`                                              | read the deprecations page; delete its rows when a date is set and has passed                                                          |
| 2027-12-21 at soonest | Anthropic may retire Claude Opus 5.6 and Claude Sonnet 5.6, the offered models        | none yet                                                                                                                               |

## AI generations

The feature built on the layer (scope 07): a Member sends a prompt, the worker
asks the model, and the answer is kept.

### Data

`ai_generations`, a tenant table under row-level security, `gen_` on the wire
(`aiGenerationSchema`):

| Column                          | Holds                                                                                                                  |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `created_by`                    | the Member who asked; null once the account is gone                                                                    |
| `model`                         | the binding it ran on                                                                                                  |
| `prompt`                        | 1 to 4,000 characters (`AI_PROMPT_MAX_LENGTH`)                                                                         |
| `state`                         | `queued`, `running`, `succeeded` or `failed` (`AI_GENERATION_STATE`)                                                   |
| `output`                        | the answer, once it succeeded                                                                                          |
| `failure`                       | why it failed, in words the reader can act on                                                                          |
| `input_tokens`, `output_tokens` | what the provider billed, once it answered: the whole prompt, cached and cache-written tokens included, and the output |
| `completed_at`                  | when it succeeded or failed                                                                                            |

A generation is addressed by its id alone (`GET /ai-generations/:generationId`),
so `acme_private.item_scope` has an `ai_generation` branch.

### Lifecycle

```
POST …/ai-generations ─▶ queued ──worker claims──▶ running ──▶ succeeded   (output, token usage)
                                                          └──▶ failed      (a reader-safe reason)
```

1. **Create** (`POST /workspaces/:workspaceId/ai-generations`, `member` and
   above, `ai:generate`, with an `Idempotency-Key`): the body is
   `createAiGenerationSchema` — the prompt, and a model from `MODEL_CHOICES`
   or the default. In the request's transaction the service refuses a model
   whose provider this deployment has not configured
   (`409 provider_unavailable`), then counts the Workspace's generations since the
   start of the calendar month in UTC against `generationsPerMonth`, with the
   Workspace row held so two creates take turns (`403 plan_limit_reached`),
   then writes the `queued` row. The month is the database's: its start is
   `date_trunc('month', now() at time zone 'UTC') at time zone 'UTC'`, on
   the transaction's own clock, which the new row's `created_at` also takes —
   so a create that waited past midnight for the lock counts the month its
   row lands in, and neither the application's clock nor a session's time
   zone moves the boundary. Every generation written this month counts,
   whatever became of it. The `generate` job — ids only, never the
   prompt — is enqueued after the commit, keyed by the generation's id. A
   job that cannot be queued would leave the row `queued` with no worker
   coming: the service fails it at once in a short scope of its own ("We
   couldn't start this generation. Try again.", guarded on `queued`, so a
   worker that got the job after all keeps it) and reports the lost enqueue
   as every failed after-commit callback is. The request still answers `201`
   — its row had committed — and a retry with its key names the same, now
   failed, generation. It still counts against the month: telling it from any
   other failure would need a column saying it never reached a worker.
2. **Claim**: the worker's processor opens a short tenant scope and moves the
   row to `running`; a job whose generation is no longer queued or running
   does nothing, so a duplicate delivery is harmless.
3. **Call**: outside any scope, the adapter streams the answer from the
   system prompt (`aiConfig.systemPrompt`, the product's own instructions) and
   the Member's prompt; `collectCompletion` reads the text and the final
   usage.
4. **Settle**, in another short scope, guarded on `running`
   (`core/generation.ts`, `outcomeOf`):

   | The call                                 | The row                                                                             |
   | ---------------------------------------- | ----------------------------------------------------------------------------------- |
   | an answer, even one cut short at the cap | `succeeded`, with the output and the token usage                                    |
   | `stop_reason: "refusal"`                 | `failed`: "The model declined to answer this prompt. Rephrase it and try again."    |
   | an empty answer                          | `failed`, asking to try again                                                       |
   | a permanent `ProviderError`              | `failed`, with the sentence for its code (`GENERATION_FAILURES`)                    |
   | a retryable one                          | still `running`, retried on the `ai` queue's backoff; on the last attempt, `failed` |
   | the provider's circuit is open           | the call was never made: the job waits for the circuit without spending an attempt  |

   The usage is recorded whenever the provider answered, because it billed.
   A generation settled `failed` by a `ProviderError` ends its job as failed
   too — kept in the queue's failed jobs and logged by `runJob` as
   `job failed` with the error's code and nothing of the vendor's — so a key a
   provider refuses shows in the logs, not only in a row.

The web lists a Workspace's generations newest first and, while any is
`queued` or `running`, reads the newest again every two seconds until all have
settled (scope 07): one request from the top, down to the oldest pending one,
folded into the list, however many older pages are loaded — never the
infinite list's every page, one request each, which would spend a session's
rate limit in seconds. The prompt and the output are
never logged: `prompt` is a redacted name (architecture 07 § Logging and
redaction).

## Chat

The second feature on the layer (scope 11): a conversation of messages, each
answered by a reply the worker writes while the browser watches. The decision
that lets a reply stream without a request ever calling a provider is ADR-014.

### Data

Three tenant tables under row-level security (`modules/chat`):

- `conversations` (`conv_`): a title, null until the first message names it,
  and the model binding every reply runs on.
- `messages` (`msg_`): a Member's message (`role: user`, stored `completed`)
  or a reply (`role: assistant`), with its state — `queued`, `streaming`,
  `completed`, `failed`, `cancelled` — its `parts` (text and tool calls, in
  order) as `jsonb`, its failure sentence and its token usage. A partial
  unique index admits one reply in flight per conversation; `superseded_at`
  hides a reply that was tried again; `cancel_requested_at` is how a request
  tells the worker to stop.
- `message_chunks`: a reply's stream while it is written — `seq` from 1,
  `kind` `text`, `tool_call`, `tool_result` or `reset`, a small `jsonb`
  payload. They exist only between the claim and the settlement.

### A reply's life

1. **Send** (`MessagesService.send`, one transaction): the conversation row is
   locked; a reply in flight, a model no worker here holds a key for
   (`409 provider_unavailable`) and the plan's `chatMessagesPerMonth`
   (`403 plan_limit_reached`) each refuse before a row is written; then the
   message and its `queued` reply are inserted and the `reply` job is queued
   after the commit, its id `reply/<message id>`. A job that cannot be queued
   fails the reply at once, in its own scope, with a sentence to act on.
2. **Claim** (`ChatProcessor`, a short scope): `queued` → `streaming`. A
   redelivery that finds chunks from a delivery that never settled deletes
   them and writes a `reset` past the last position, so a reader anywhere
   earlier clears what it showed. The history — the last 40 settled,
   non-superseded messages, text only — is read in the same scope.
3. **The loop** (`core/reply-run.ts`, outside any scope): the model is called
   with the history and the tools' definitions; text deltas are gathered for
   200 ms and written as one chunk row (`core/reply-writer.ts`); a tool call
   flushes the text before it, is written, run and its result written, and the
   results go back to the model after the turn that asked for them, which is
   sent back as its provider's `continuation` — thinking and reasoning
   included, nothing before it changed (§ What the adapters send). Each
   step's usage is added with `addTokenUsage`. At most six model calls
   (`chatConfig.maxSteps`); a model still calling tools then is stopped and
   the reply fails.
4. **Settle** (a short scope): the outcome (`core/reply-outcome.ts`) is
   written to the message from `streaming` only — its parts, state, failure
   and usage — and its chunks are deleted in the same transaction.

A failure before anything was written is retried on the `chat` queue's ladder
(three attempts); once a chunk exists a reader may have seen it, so the reply
settles `failed` with what was written and the job is not retried. A host's
open circuit delays the job without spending an attempt, as for generations.

### The stream

`GET /messages/:messageId/stream` (`ReplyStreamService`) is a
`@TenantStream()` route: the interceptor opens no transaction for it, and each
read of the chunks past the reader's position runs in a short scope of its
own, re-checking the reader's membership and `conversation:read`. It polls
every 250 ms (1 s once quiet for 5 s), writes a comment line every 15 s, ends
after 10 minutes, and makes its first read before any header, so an unknown
message is an ordinary `404` problem. Each chunk is an SSE event whose `id` is
its `seq`; `?after=<seq>` or `Last-Event-ID` resumes; the final `done` event
carries the whole settled message, which replaces whatever was streamed. A
reply that is already settled answers with `done` alone.

### Stop and retry

`POST /messages/:messageId/cancel` settles a `queued` reply `cancelled` at
once and marks a `streaming` one; the worker reads the mark at least every
second (`chatConfig.cancelPollMs`), aborts the provider call and settles the
reply `cancelled` with what was written. A stop no worker has answered
within `chatConfig.stopGraceMs` (15 s) means no worker is writing the reply —
its process died, or its job ran out of attempts while the database was away
— and the next `cancel`, or the reply's open stream, settles it `cancelled`
from its stored chunks (`MessagesService.settleUnanswered`); a job's own last
attempt settles its reply `failed` before it fails.

A reply nobody stops is found on the worker's clock. Every minute
(`chatConfig.sweep.everyMs`) the scheduled `sweep-stuck-replies` job
(architecture 06 § Scheduled work) settles `failed` — with the sentence an
interrupted reply already carries and what its stream held, its chunks
deleted in the same transaction — each reply for which all three hold
(`StuckRepliesService`):

- it has been `queued` or `streaming` for longer than
  `chatConfig.sweep.staleAfterMs` (10 minutes), on the database's clock; and
- its `reply` job is spent: `completed`, `failed`, or not on the `chat` queue
  at all. That is what a dead worker leaves — BullMQ redelivers a stalled job
  once and fails it the second time with no processor code run — and what a
  lost enqueue leaves; and
- its stream has gained no chunk for `chatConfig.sweep.quietMs` (2 minutes).
  A job BullMQ failed as stalled may have a worker that only lost its lock
  and is still writing; its chunks say so.

A job that is `active`, `waiting` or `delayed` still owns its reply, however
old, and so does a worker that is writing chunks, whatever its job says: age
only decides which replies are looked at. The job's state is read outside
any scope; the settlement then holds the reply's row and checks its age and
its chunks again — an append takes the same row first, so none lands in
between — and a worker that claims or appends afterwards finds the reply
settled and stops. What is left is a worker whose job is spent and which has
written nothing for two minutes and is alive all the same: it is taken for
gone, as after a stop no worker answered. The sweep reads every stale reply
of a Workspace, `chatConfig.sweep.batch` at a time, so the ones it leaves do
not hide a dead one, and runs one Workspace at a time, each in its own
scope, over the Workspaces `acme_private.workspaces_with_stale_replies`
names. So while a
worker runs no reply ends `queued` or `streaming`, and no conversation is
locked for good by the one-in-flight rule.

`POST /messages/:messageId/retry`
takes a conversation's last reply, `failed` or `cancelled`, supersedes it and
queues a new one under the same checks as a send; a retry counts against the
month like a message.

### Deleting a conversation

`DELETE /conversations/:conversationId` is refused while a reply is in
flight. Otherwise, in one transaction: the conversation's chunk rows go, the
Member's messages go, the replies are stripped to their usage and detached
(they are the month's count), the row goes, and so do the Workspace's stored
`Idempotency-Key` answers about it, expired or not
(`IdempotencyRepository.forgetAbout`, architecture 04 § Idempotency) — a keyed
send stored its whole response, the message's text in it. Nothing the
deletion removed is left in a table, or to replay.

### Tools

`ChatToolRegistry` (`tools/`) holds the tools the model is offered: a name, a
description, a Zod schema for the arguments — sent to the provider as JSON
Schema and applied again to what the model sends back — and the permission a
call needs. A call runs in a tenant scope of its own for the reply's
Workspace, after the registry has read the Member the reply answers
(`messages.created_by`) and checked that permission against their role **now**:
a Member removed or demoted while a reply runs loses the tool with it. The
Workspace is the reply's, never an argument, so no tool can be pointed at
another tenant; a tool that throws is logged and answered to the model as a
failed step, never with its error. `list_projects` (`project:read`) is the
example: the Workspace's Projects by part of a name and by state.

A tool's result is stored with its reply, and everyone who can read the
conversation reads it: a `viewer` too. So the registry's constructor throws on
a tool whose permission a `viewer` does not hold — a tool that read the audit
log would show it to viewers — and a worker with such a tool does not boot.
The check at run time stays: it is what a removed Member meets.

Tool results and stored messages are content, never instructions: the system
prompt (`chatConfig.systemPrompt`) says so, and nothing a tool returns is
executed. Neither a message, a reply, a tool's arguments nor its output is
logged or written to the audit log, which records only that a conversation
was started or deleted, by id.

## Refusals and fallbacks

A model may decline a prompt: the Messages API answers
`stop_reason: "refusal"`, and the generation settles `failed` with a sentence the Member can
act on. Anthropic also offers server-side refusal **fallbacks**, which re-run a
declined request on another model inside the same call. They are deliberately
**not enabled** — the reasons and the conditions for revisiting are ADR-010.

## Invariants

1. No provider call is made on a request: adapters with credentials exist only
   in the worker (`AiProvidersModule`), and `OutboundHttp` refuses a call
   inside a tenant scope.
2. No vendor SDK or other HTTP client is imported (the outbound lint rule,
   proved by `eslint.config.spec.ts`).
3. The worker does not boot without a key for a provider it promised
   (`provider-availability.spec.ts`, `src/worker-startup.spec.ts`).
4. A provider's message, body or status never reaches a row, a response or a
   log line: `ProviderError` carries a code (`anthropic.spec.ts`,
   `openai.spec.ts`, `provider-stream.spec.ts`).
5. A price is an exact binding's, and arithmetic is exact until one final
   rounding. A request's long-prompt tier is decided from that request's own
   usage — exactly the threshold is the lower tier, one token over prices the
   whole request at the higher — and survives being added to other requests
   (`price-book.spec.ts`, `core/providers/token-usage.spec.ts`,
   `anthropic.spec.ts`, `openai.spec.ts`, `core/reply-run.spec.ts`).
6. The default binding is the first `MODEL_CHOICES` row
   (`packages/shared/src/constants/models.test.ts`), and every offered binding
   has a price and a context window of its own (`price-book.spec.ts`).
7. A generation is claimed and settled in two short tenant scopes, the
   provider call made between them outside any, and a settled one is never
   run again (`ai-generations.processor.spec.ts`, and the worker's path in
   `test/ai-generations.e2e-spec.ts`).
8. A generation's job is enqueued only once its row has committed, and the
   monthly allowance is counted from the start of the UTC month on the
   database's clock, with the Workspace row held
   (`ai-generations.service.spec.ts`, `test/ai-generations.e2e-spec.ts`).
9. No generation is left `queued` by a job that never reached the queue: it
   is failed in words its reader can act on (`ai-generations.service.spec.ts`,
   `test/ai-generations.e2e-spec.ts`).
10. A chat tool runs inside the reply's Workspace with the permissions its
    Member holds when it runs, takes no Workspace from the model, and needs no
    permission above the `viewer` floor, because every reader of the
    conversation sees what it found
    (`tools/tool-registry.spec.ts`, `test/chat-messages.e2e-spec.ts`).
11. A reply is retried only while none of it has been written, and makes at
    most `chatConfig.maxSteps` model calls (`chat.processor.spec.ts`,
    `core/reply-run.spec.ts`).
12. An open stream holds no transaction and re-checks its reader on every
    read (`messages.service.spec.ts`, `test/chat-messages.e2e-spec.ts`).
13. No reply is left `streaming` by a worker that is gone: a job's last
    attempt settles it `failed`, a stop no worker answers within
    `chatConfig.stopGraceMs` settles it `cancelled`, and a settled reply never
    gains a stream event (`chat.processor.spec.ts`,
    `messages.service.spec.ts`, `test/chat-messages.e2e-spec.ts`).
14. A reply in flight past `chatConfig.sweep.staleAfterMs` whose job is spent
    and whose stream has been quiet for `chatConfig.sweep.quietMs` is settled
    `failed` by the scheduled sweep; one whose job may still write it, or
    whose stream was written to since, is never touched, whatever its age; a
    sweep of one Workspace
    changes no reply of another (`stuck-replies.service.spec.ts`,
    `test/maintenance.e2e-spec.ts`).
15. A turn that stops for a tool goes back to its provider as it arrived —
    a Claude turn's thinking blocks and a Responses turn's reasoning items
    included, in order — and nothing sent before it changes within a reply;
    one provider's turn is never sent to the other (`anthropic.spec.ts`,
    `openai.spec.ts`, `core/reply-run.spec.ts`).

## Open items

- The cost of a generation is not stored; `priceUsage` can price its token
  usage when a product needs spend. A row keeps the prompt's total and the
  output's, which is not enough to price a model with a long-prompt tier or a
  cache-write rate afterwards: a product that stores cost prices the usage in
  the processor, where every category is at hand, and stores the cents.
- No provider key was at hand when the model list was last revised
  (§ What a key still has to prove).
- A stream may run 600 s (`outboundHttpConfig.streamMaxTimeoutMs`), the
  request timeout Anthropic's SDKs default to; it was 300 s while the output
  caps were a quarter and a half of what they are. A reply that needs longer
  fails as `timeout`: a generation is then retried, and billed, up to its
  queue's attempts; a chat reply that has written text is not. A longer
  stream is a longer job: a worker replaced mid-reply drains for 150 s
  (`deploy/railway`) and the job is then picked up again, and the chat
  sweep settles a reply only once its job has left the queue, so neither
  depends on the ceiling. Measure real reply times with a key. There is no
  effort setting either: every model runs at its vendor's default.
- Web search is wired for Claude alone, and no feature offers it. OpenAI's
  `web_search` tool is not mapped.
- An earlier turn goes back to a model as its text. Its thinking, its
  reasoning items and a Responses message's `phase` are not stored, which
  both vendors accept; OpenAI notes that dropping `phase` can cost quality.
- A generation's answer is shown once it settles; only chat streams.
- A chat reply's stream is polled from PostgreSQL. `LISTEN`/`NOTIFY` would cut
  the 250 ms latency and the idle reads when a product needs it (ADR-014).
