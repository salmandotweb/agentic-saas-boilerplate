import type { MessagePart } from "@acme/shared/schemas"
import { messageText } from "@acme/shared/schemas"

import type { StopReason } from "../../ai/core/providers/ai-provider.js"
import type { ProviderErrorCode } from "../../ai/core/providers/provider-error.js"

/** How a reply ends, as its row records it (scope 11 § States). */
export interface ReplyOutcome {
  state: "completed" | "failed" | "cancelled"
  /** What was written, in order: kept whatever the ending. */
  parts: MessagePart[]
  failure: string | null
  inputTokens: number | null
  outputTokens: number | null
}

/** What the model-and-tool loop stopped on (`runReply`). */
export type ReplyEnd =
  /** The model's last step ended without asking for a tool. */
  | { kind: "finished"; stopReason: StopReason }
  /** `chatConfig.maxSteps` model calls, and the model still wanted a tool. */
  | { kind: "step_limit" }
  /** A Member stopped it. */
  | { kind: "cancelled" }
  /** A provider call failed. */
  | { kind: "provider_error"; code: ProviderErrorCode }

/** The tokens a reply's model calls used, summed over its steps. */
export interface ReplyUsage {
  inputTokens: number
  outputTokens: number
}

/**
 * Why a reply failed, in words its reader can act on (scope 11). The
 * provider's own message never reaches the row: a `ProviderError` carries a
 * code and nothing else, and each code maps to a sentence here. `stepLimit`,
 * `notStarted` and `interrupted` are the ones no provider caused.
 */
export const REPLY_FAILURES = {
  refusal: "The model declined to answer this. Rephrase it and try again.",
  empty: "The model returned an empty answer. Try again.",
  stepLimit:
    "The model needed too many steps to answer this. Ask for something narrower and try again.",
  notStarted: "We couldn't start this reply. Try again.",
  interrupted: "This reply was interrupted before it finished. Try again.",
  unavailable:
    "This model isn't set up on this deployment. Choose another model or ask whoever runs it to add one.",
  aborted: "The reply was stopped before it finished. Try again.",
  timeout: "The model took too long to answer. Try again in a few minutes.",
  rate_limited:
    "The model's provider is busy right now. Try again in a few minutes.",
  authentication:
    "The model's provider did not accept this deployment's credentials. Ask whoever runs it to check them.",
  invalid_request:
    "The model's provider could not take this conversation. Start a new one and try again.",
  context_too_large:
    "This conversation is too long for the model. Start a new one and try again.",
  transport:
    "We couldn't reach the model's provider. Try again in a few minutes.",
  invalid_response: "The model's answer could not be read. Try again.",
} as const satisfies Record<
  | ProviderErrorCode
  | "refusal"
  | "empty"
  | "stepLimit"
  | "notStarted"
  | "interrupted",
  string
>

/** What a tool call still running when its reply ended is closed with. */
export const UNFINISHED_TOOL_CALL = "This step did not finish."

/**
 * `parts` as a settled reply stores them: a tool call that was still running
 * when the reply ended is closed as `failed`, so no settled message shows a
 * step that will never finish.
 */
export function closeToolCalls(parts: readonly MessagePart[]): MessagePart[] {
  return parts.map((part) =>
    part.type === "tool_call" && part.state === "running"
      ? { ...part, state: "failed", summary: UNFINISHED_TOOL_CALL }
      : part
  )
}

/**
 * What a reply amounts to. Pure: the processor runs the loop, this decides
 * what its end means. What was written is kept whatever the ending, and the
 * usage is recorded either way — the provider billed it. An answer the
 * output cap cut short (`max_tokens`) is kept whole as `completed`; a
 * refusal, or a reply with no text at all, is a failure the reader can act
 * on.
 */
export function replyOutcome(
  end: ReplyEnd,
  written: readonly MessagePart[],
  usage: ReplyUsage | null
): ReplyOutcome {
  const parts = closeToolCalls(written)
  const tokens = {
    inputTokens: usage?.inputTokens ?? null,
    outputTokens: usage?.outputTokens ?? null,
  }
  const failed = (failure: string): ReplyOutcome => ({
    state: "failed",
    parts,
    failure,
    ...tokens,
  })
  switch (end.kind) {
    case "cancelled":
      return { state: "cancelled", parts, failure: null, ...tokens }
    case "step_limit":
      return failed(REPLY_FAILURES.stepLimit)
    case "provider_error":
      return failed(REPLY_FAILURES[end.code])
    case "finished":
      if (end.stopReason === "refusal") return failed(REPLY_FAILURES.refusal)
      if (messageText(parts).trim().length === 0) {
        return failed(REPLY_FAILURES.empty)
      }
      return { state: "completed", parts, failure: null, ...tokens }
  }
}
