import { MODEL_PROVIDER, type ModelProvider } from "./enums.js"

/**
 * Model bindings (architecture 10): a provider and a model id as one
 * `provider:model` string — `anthropic:claude-opus-5-6`. The API's provider
 * registry resolves one to an adapter, the price book prices one, and the
 * web offers `MODEL_CHOICES`. Which providers a deployment can reach is its
 * keys' business, never this file's.
 */

/** The two halves of a `provider:model` binding. */
export interface ModelBindingParts {
  provider: ModelProvider
  model: string
}

/**
 * Reads `anthropic:claude-opus-5-6` back into its parts, or null when the
 * string is not a binding we can honour — an unknown provider, a missing
 * model id, no separator at all. Null rather than a throw because the caller
 * is usually rendering a row it did not write, and a bad binding is a thing
 * to show, not a crash.
 *
 * Only the first colon separates: a vendor is free to put colons in its own
 * model ids and we do not want a second catalogue of which ones do.
 */
export function parseModelBinding(value: string): ModelBindingParts | null {
  const separator = value.indexOf(":")
  if (separator === -1) return null

  const provider = value.slice(0, separator)
  const model = value.slice(separator + 1).trim()
  if (model.length === 0) return null
  if (!(MODEL_PROVIDER as readonly string[]).includes(provider)) return null

  return { provider: provider as ModelProvider, model }
}

/** Writes a binding the way it is stored and sent. */
export function formatModelBinding(
  provider: ModelProvider,
  model: string
): string {
  return `${provider}:${model.trim()}`
}

/** The model a generation or a conversation uses when the request names none. */
export const DEFAULT_MODEL_BINDING = "anthropic:claude-opus-5-6"

/**
 * The models the web offers, the default first. Each is priced in the API's
 * price book and has its context window in `provider-config.ts`; a model
 * added here without either is refused by `price-book.spec.ts`. Architecture
 * 10 § Keeping the model list current says where else an id lives and which
 * vendor pages to check before changing this list.
 */
export const MODEL_CHOICES = [
  { binding: "anthropic:claude-opus-5-6", label: "Claude Opus 5.6" },
  { binding: "anthropic:claude-sonnet-5-6", label: "Claude Sonnet 5.6" },
  { binding: "anthropic:claude-haiku-5-5", label: "Claude Haiku 5.5" },
  { binding: "openai:gpt-6.2-sol", label: "GPT-6.2 Sol" },
] as const satisfies readonly { binding: string; label: string }[]
export type ModelChoice = (typeof MODEL_CHOICES)[number]["binding"]
