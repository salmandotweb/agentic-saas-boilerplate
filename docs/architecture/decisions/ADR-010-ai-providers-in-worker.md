# ADR-010 · AI provider calls only in the worker, over raw HTTP adapters

**Status:** Accepted · **Date:** 2026-09-28 ·
**Scope refs:** 07 · **Related:** ADR-003, ADR-005, ADR-007

## Context

A call to a language model takes seconds to minutes, streams, fails in
several distinct ways (rate limits, timeouts, refusals, malformed streams),
and costs money on every attempt. Made on a request, it would hold the
request's pooled connection and tenant transaction for the whole call, be lost
on a deploy, and be retried — if at all — by whoever wrote that handler.

Each vendor also ships an SDK. An SDK makes its own HTTP requests, with its
own client, retries and timeouts, so it sidesteps everything `OutboundHttp`
guarantees: public addresses only, a pinned connection, size caps, no
redirects, a circuit per host, and never a call inside a tenant scope
(architecture 07 § Outbound requests). Its retries would also fight the
queue's.

## Decision

- **Model calls are made only in the worker.** A request that wants a model
  writes a row and enqueues a job after its commit (the `ai` queue's
  `generate`, architecture 06); the worker makes the call outside any tenant
  scope, in short scopes before and after it. A request never waits on a
  model.
- **Keys live in the worker alone.** `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`
  are given to the worker; the API reads only the non-secret
  `MODEL_PROVIDERS_CONFIGURED` to refuse a model no worker could run
  (`409 provider_unavailable`). The worker refuses to boot when that list names a
  provider whose key is missing.
- **Adapters speak each vendor's HTTP API directly**, through `OutboundHttp`
  (`modules/ai/core/providers/`): Anthropic's Messages API and OpenAI's
  Responses API, streamed as server-sent events, behind one `AiProvider`
  interface and a registry keyed by the `provider:model` binding. The vendor
  SDKs (`@anthropic-ai/sdk`, `openai`) are banned by lint, with every other
  request-making client.
- **One call per adapter run**, with no retries inside it: retries are the
  queue's, driven by `ProviderError.retryable`.
- **The default model is `anthropic:claude-opus-5-6`**, first in
  `MODEL_CHOICES`; prices are the price book's, per exact binding. Anthropic
  serves it only with 30-day data retention; a deployment under zero data
  retention offers `anthropic:claude-opus-5-5` in its place (architecture 10
  § Model bindings). The list goes out of date on the vendors' schedule, not
  the template's: architecture 10 § Keeping the model list current.
- **Anthropic's server-side refusal fallbacks are deliberately not enabled.**
  The Messages API can re-run a request that a model declined
  (`stop_reason: "refusal"`) on a fallback model inside the same call, opted
  into with a beta header and a `fallbacks` parameter. The template does not
  send them, because:
  - a fallback changes the model that answered while the generation records
    the binding it asked for, and the price book prices by that binding — the
    record and its cost would both be wrong;
  - it is a beta that adds its own response shape (fallback content blocks and
    per-model usage iterations) the raw adapter would have to parse and test;
  - a refusal is a legitimate outcome: the generation settles `failed` with a
    sentence the Member can act on ("The model declined to answer this prompt.
    Rephrase it and try again.").
- **The raw HTTP adapters stay for now.** If the template wants SDK features —
  tool runners, typed helpers, new API surfaces as they ship — the sanctioned
  path is the official **`@anthropic-ai/sdk` with a custom `fetch` routed
  through `OutboundHttp`**, its own retries turned off (`maxRetries: 0`) so the
  queue keeps them, allowed by the lint rule for the adapter's file alone. That
  keeps every outbound guarantee and replaces only the request building and
  stream parsing.

## Consequences

- A generation survives a deploy and a provider outage: it is a row and a job,
  retried on the queue's backoff and visible while it waits.
- The HTTP process holds no model credential, so a compromise of the API alone
  does not leak one.
- The adapters are ours to maintain: a new API feature, a new stop reason or a
  changed stream event is a change to `anthropic.ts` or `openai.ts` and their
  specs, where an SDK upgrade would have carried it.
- Model parameters are applied per model, not passed through: a modern model
  that rejects `temperature` never receives one.
- The answer arrives when the generation settles; streaming it to the browser
  would need a server-sent events route of its own.

## Alternatives considered

- **Calls on the request, streamed to the browser** — the best perceived
  latency, and a request that holds a connection for minutes and dies with a
  deploy.
- **The vendor SDKs as shipped** — less code, and every request bypasses
  `OutboundHttp`, with the SDK's retries doubling the queue's.
- **An AI gateway or an abstraction library** — one more vendor between the
  worker and the model, and its own client outside `OutboundHttp`.
- **Enabling refusal fallbacks** — fewer failed generations, at the cost of
  records that name a model which did not answer (above).

## Revisit when

- Legitimate prompts are refused often enough to matter — then enable
  fallbacks (`fallbacks: "default"` with its beta header), record the model
  that actually answered (`response.model`) and price by it.
- The adapters lag a vendor feature the product needs — then move that vendor
  to its SDK with a custom `fetch` through `OutboundHttp`, as above.
