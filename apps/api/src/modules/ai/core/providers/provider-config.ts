import type { ModelProvider } from "@acme/shared/constants/enums"

import { outboundHttpConfig } from "../../../../common/http/outbound-http.config.js"
import type { ModelParams } from "./ai-provider.js"
import { ProviderError } from "./provider-error.js"

/** Fixed vendor endpoints; requests still pass through the protected transport. */
export const PROVIDER_ENDPOINTS = {
  anthropic: "https://api.anthropic.com/v1/messages",
  openai: "https://api.openai.com/v1/responses",
} as const

export const DEFAULT_PROVIDER_TIMEOUT_MS = 120_000
/** Separate absolute transport cap; provider timeout measures SSE event silence. */
export const MAX_PROVIDER_REQUEST_MS = outboundHttpConfig.streamMaxTimeoutMs
export const FALLBACK_CONTEXT_WINDOW = 8_192
export const MAX_SSE_FRAME_CHARACTERS = 1_048_576
/**
 * The most output a caller may ask for and still read to the end: the
 * transport refuses a stream past `streamMaxResponseBytes`, and one streamed
 * token is allowed 512 bytes of it (the arithmetic is beside that limit).
 * `ai.config.spec.ts` and `chat.config.spec.ts` hold the output caps to it.
 */
export const MAX_STREAMED_OUTPUT_TOKENS = Math.floor(
  outboundHttpConfig.streamMaxResponseBytes / 512
)

/** Enforce the actual UTF-8 wire size, including vendor framing and JSON escaping. */
export function serializeProviderRequest(
  body: Record<string, unknown>
): string {
  const serialized = JSON.stringify(body)
  if (
    Buffer.byteLength(serialized, "utf8") > outboundHttpConfig.maxRequestBytes
  ) {
    throw new ProviderError("context_too_large", false)
  }
  return serialized
}

/**
 * Explicit entries: never infer a future model's window by prefix.
 * https://platform.claude.com/docs/en/models/overview
 * https://developers.openai.com/api/docs/models/gpt-6.2-sol
 * Unknown bindings deliberately receive the small fallback until reviewed.
 * Every `MODEL_CHOICES` binding needs a row: `price-book.spec.ts` checks.
 */
const CONTEXT_WINDOWS: Readonly<Record<string, number>> = {
  "claude-opus-5-6": 1_000_000,
  "claude-opus-5-5": 1_000_000,
  "claude-opus-5": 1_000_000,
  "claude-sonnet-5-6": 1_000_000,
  "claude-sonnet-5-5": 1_000_000,
  "claude-sonnet-5": 1_000_000,
  "claude-sonnet-4-6": 1_000_000,
  "claude-haiku-5-5": 1_000_000,
  "claude-haiku-4-5": 200_000,
  // The window; a request's input alone is capped lower, at 922,000 tokens.
  "gpt-6.2-sol": 1_050_000,
  // Shut down by OpenAI on 2027-01-14: delete with their price-book rows.
  "gpt-4.1": 1_047_576,
  "gpt-4.1-2025-04-14": 1_047_576,
}

export function providerContextWindow(model: string): number {
  return Object.hasOwn(CONTEXT_WINDOWS, model)
    ? (CONTEXT_WINDOWS[model] ?? FALLBACK_CONTEXT_WINDOW)
    : FALLBACK_CONTEXT_WINDOW
}

/**
 * The models that still take `temperature`, each until the date its vendor
 * retires it; every id here is one a stored row may name, none is offered.
 * https://platform.claude.com/docs/en/about-claude/model-deprecations
 * https://developers.openai.com/api/docs/deprecations
 */
const TEMPERATURE_MODELS: Record<ModelProvider, ReadonlySet<string>> = {
  anthropic: new Set([
    "claude-sonnet-4-6",
    "claude-opus-4-6",
    // Deprecated; retired by Anthropic on 2027-01-22.
    "claude-opus-4-5",
    "claude-opus-4-5-20251101",
    "claude-haiku-4-5",
    "claude-haiku-4-5-20251001",
  ]),
  // Shut down by OpenAI on 2027-01-14: delete the set's contents after it.
  openai: new Set([
    "gpt-4.1",
    "gpt-4.1-2025-04-14",
    "gpt-4.1-mini",
    "gpt-4.1-mini-2025-04-14",
  ]),
}

/**
 * The OpenAI models that reason before they answer. Each is asked by name
 * for its reasoning items' `encrypted_content`: with `store: false` a turn
 * that called a function goes back whole, and its reasoning items are only
 * taken back with that field. OpenAI's reasoning guide says a stateless
 * response carries it without being asked and that this `include` value is
 * the older way to ask, still accepted; asking does not depend on that
 * default. It is not sent to a model that does not reason (`gpt-4.1`),
 * where nothing documents it, nor to an unknown binding. A model added to
 * `MODEL_CHOICES` gets its row here: `openai.spec.ts` fails on an offered
 * OpenAI model that is not asked.
 * https://developers.openai.com/api/docs/guides/reasoning
 * https://developers.openai.com/api/reference/resources/responses/methods/create
 */
const OPENAI_REASONING_MODELS: ReadonlySet<string> = new Set(["gpt-6.2-sol"])

/** The one `include` value this app sends, and only to the Responses API. */
export const ENCRYPTED_REASONING = "reasoning.encrypted_content"

/** What one model's request carries beyond the fields every request has. */
export interface ModelRequestFields extends ModelParams {
  include?: [typeof ENCRYPTED_REASONING]
}

/**
 * Request fields are model-specific, not portable across the provider.
 * Claude models after Opus 4.6 and Sonnet 4.6 reject a non-default
 * temperature, and the Messages API removes the parameter for every model
 * from version `2026-10-21` (this adapter sends `2023-06-01`). OpenAI's
 * GPT-6.2 guide says to omit `temperature` on a Responses request. Keep
 * vendor defaults for modern or unknown bindings rather than forwarding a
 * caller's generic default and causing a 400.
 * https://platform.claude.com/docs/en/models/opus-5-6/migration-guide
 * https://developers.openai.com/api/docs/guides/latest-model/gpt-6.2-astra
 */
export function providerModelParams(
  provider: ModelProvider,
  model: string,
  params: ModelParams
): ModelRequestFields {
  const fields: ModelRequestFields = {}
  if (provider === "openai" && OPENAI_REASONING_MODELS.has(model)) {
    fields.include = [ENCRYPTED_REASONING]
  }
  const { temperature } = params
  if (TEMPERATURE_MODELS[provider].has(model) && temperature !== undefined) {
    if (
      !Number.isFinite(temperature) ||
      temperature < 0 ||
      temperature > (provider === "anthropic" ? 1 : 2)
    ) {
      throw new ProviderError("invalid_request", false)
    }
    fields.temperature = temperature
  }
  return fields
}
