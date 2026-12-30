# 07 · AI generations

**Status:** Built · **Architecture:** 10, 06 · **Decisions:** ADR-010,
ADR-007

## Goal

A Member can ask an AI model to write something for the team: they send a
prompt, pick a model or keep the default, and get the answer back in the
Workspace, where everyone can read it. It is the template's example of work
done in the background — the request only queues it, the worker calls the
model — and the place a product plugs its own AI features in.

## Behaviour

| Feature                       | What the user sees                                                                                                                                                                                                | Proved by                                                      |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Asking for a generation       | A `member` or above writes a prompt (up to 4,000 characters) and sends it, with a model from the list or the default, Claude Opus 5.6; it appears at once as queued                                               | `ai-generations.service.spec.ts`, `ai-generations.e2e-spec.ts` |
| Waiting for the answer        | The generation moves from queued to running to its answer; the page follows it until it settles                                                                                                                   | `ai-generations.processor.spec.ts`, the e2e's worker path      |
| Reading the answer            | The answer with its line breaks, the model it ran on, when it was asked and the tokens it used; every Member can read every generation in the Workspace                                                           | `ai-generations.e2e-spec.ts`, `generation-list.test.tsx`       |
| When it fails                 | A sentence the reader can act on — "The model declined to answer this prompt. Rephrase it and try again.", "The model's provider is busy right now. Try again in a few minutes." — never the provider's own error | `core/generation.spec.ts`, `ai-generations.processor.spec.ts`  |
| The monthly allowance         | Past the plan's generations this month (Free 50, Pro 2,000, Enterprise unlimited), sending is refused with the limit, the count and the plan that lifts it                                                        | `ai-generations.service.spec.ts`, `ai-generations.e2e-spec.ts` |
| A model this deployment lacks | A model whose provider is not set up here is refused before anything is queued: "AI isn't set up for this model on this deployment…"                                                                              | `ai-generations.service.spec.ts`, `ai-generations.e2e-spec.ts` |

## API

The registry's rows ([API routes](../architecture/00-registry.md#api-routes)),
session only:

| Route                                          | Answers                                                                                                                                                                                                                 |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /workspaces/:workspaceId/ai-generations`  | a cursor page of `aiGenerationSchema`, newest first                                                                                                                                                                     |
| `POST /workspaces/:workspaceId/ai-generations` | `createAiGenerationSchema` (`prompt`, optional `model` from `MODEL_CHOICES`) → `201`, the generation, `queued`; with an `Idempotency-Key`. `409 provider_unavailable`, `403 plan_limit_reached` (`generationsPerMonth`) |
| `GET /ai-generations/:generationId`            | one generation, by its id alone; `404` for an unknown or foreign id                                                                                                                                                     |

A generation carries `id` (`gen_`), `workspace_id`, `created_by`, `model`,
`prompt`, `output`, `state`, `failure`, `input_tokens`, `output_tokens`,
`created_at` and `completed_at`.

## States

```
queued ──▶ running ──▶ succeeded     the answer and its token usage
                  └──▶ failed        a reader-safe reason; the usage, when the provider billed it
```

- **queued** — written by the request; its `generate` job is enqueued once the
  row has committed.
- **running** — the worker has claimed it; a retryable provider failure keeps
  it running while the queue retries.
- **succeeded** or **failed** — settled, with `completed_at`; it never moves
  again. An answer cut short at the output cap still succeeds, with what came
  back; a refusal or an empty answer fails.

The states are `AI_GENERATION_STATE`, stored in the `ai_generation_state`
column (architecture 10).

## Roles and plan gates

| Action             | Floor    | Permission       |
| ------------------ | -------- | ---------------- |
| Read generations   | `viewer` | `workspace:read` |
| Start a generation | `member` | `ai:generate`    |

- **Plan**: `generationsPerMonth` counts the generations started since the
  first instant of the month in UTC, checked with the Workspace row held so
  two sends take turns (scope 06). A failed generation still counts: it was
  started.
- **Deployment**: a model is offered only if its provider is in
  `MODEL_PROVIDERS_CONFIGURED`; the worker holds the key.
- **Service tokens** cannot use AI generations.

## UI

`/ai` (the sidebar's "AI", `g a`) opens with the composer: the prompt,
counted against its 4,000 characters as it is typed; the model picker
(`MODEL_CHOICES`, the default first); the plan's monthly allowance from the
envelope's `limits`; and `Generate`, the page's primary action in
`primary` — the top bar's `New project` is the screen's one highlight. Below
it, the Workspace's generations, newest first, each with its state, its model
and when it was asked; the answer, with its line breaks, once it succeeds, or
its reason once it fails, and the tokens it used. While any generation is
queued or running the list reads itself again every two seconds, and older
ones load below the last. A `viewer` reads every generation and is told whom
to ask for one. The empty state says what belongs there and links the guide.
A refusal over the allowance shows inline as the plan limit, with the plan
that lifts it; a model this deployment cannot run is explained in place ("AI
isn't set up on this deployment"). The count of generations used this month
is the API's to keep: the page shows the allowance, and the refusal the
count.

## Tests

- API: `ai-generations.service.spec.ts` (the order of the refusals, the
  enqueue after commit), `ai-generations.processor.spec.ts` (claim, call,
  settle, retry, the circuit), `core/generation.ts`'s outcomes, the adapters'
  specs (`anthropic.spec.ts`, `openai.spec.ts`, `provider-stream.spec.ts`,
  `token-usage.spec.ts`), `price-book.spec.ts`,
  `provider-availability.spec.ts`;
  `test/ai-generations.e2e-spec.ts` (create, list and read, the role floors,
  `provider_unavailable`, Free's monthly allowance, row-level security, and
  the worker's path through a real BullMQ worker with the stub provider); the
  `ai_generations` row and `item_scope` branch in
  `test/row-level-security.int-spec.ts`; the routes in
  `test/role-floors.e2e-spec.ts`.
- Shared: `schemas/ai.test.ts`, `constants/models.test.ts`.
- Web: `features/ai/generations.test.ts`, `generation-composer.test.tsx` and
  `generation-list.test.tsx`; `/ai` in `app/empty-states.test.tsx`, and the
  gallery's AI section (`app/design-system/sections/ai.tsx`).

## Out of scope

Multi-turn conversations, streaming the answer to the browser as it arrives
and tool use: those are AI chat ([scope 11](11-ai-chat.md)), a feature of its
own beside this one. Also out: web search from the page, attachments,
per-Member allowances, and showing each generation's cost.
