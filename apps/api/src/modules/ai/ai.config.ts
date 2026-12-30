import { APP_NAME } from "@acme/shared/constants/app"
import { DEFAULT_MODEL_BINDING } from "@acme/shared/constants/models"

/** Config, not env: product decisions, identical in every deployment. */
export const aiConfig = {
  /** The binding a generation uses when the request names none. */
  defaultModel: DEFAULT_MODEL_BINDING,
  /**
   * What every generation's model is told before the Member's prompt: a
   * neutral line, so the answer is the product's own voice and nothing more.
   * Replace it with your product's instructions; it is sent, never shown.
   * It asks for plain text because the AI page draws an answer as written:
   * Markdown would reach the reader as asterisks and pound signs. Drop that
   * sentence when the page renders Markdown.
   */
  systemPrompt: `You are a helpful assistant for ${APP_NAME}. Answer the request clearly and concisely. Write plain text without Markdown.`,
  /**
   * The most output one generation may ask a provider for: a ceiling on what
   * one answer can cost, not what one spends. Every model offered thinks or
   * reasons before it answers, and those tokens count toward this number,
   * so a cap sized for the answer alone can end a hard request with no
   * answer at all. Both vendors say to leave room: OpenAI to reserve at
   * least 25,000 tokens for reasoning and output together, Anthropic to
   * raise `max_tokens` by about 16,000 for work on documents and to allow
   * twice the output expected, thinking included. 32,000 is under the
   * lowest output limit of any model a stored row may name (`gpt-4.1`:
   * 32,768) and fits the stream the transport will read
   * (`MAX_STREAMED_OUTPUT_TOKENS`, `ai.config.spec.ts`).
   * https://developers.openai.com/api/docs/guides/reasoning
   * https://platform.claude.com/docs/en/models/sonnet-5-6/migration-guide
   */
  maxOutputTokens: 32_000,
  /** Native search is bounded separately for every vendor request. */
  webSearchMaxUses: 5,
} as const
