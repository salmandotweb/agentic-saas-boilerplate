import type { MessagePart } from "@acme/shared/schemas"

import type { ProviderErrorCode } from "../../ai/core/providers/provider-error.js"
import {
  closeToolCalls,
  REPLY_FAILURES,
  replyOutcome,
  UNFINISHED_TOOL_CALL,
} from "./reply-outcome.js"

const text = (value: string): MessagePart => ({ type: "text", text: value })
const call = (
  state: "running" | "succeeded" | "failed",
  summary: string | null = null
): MessagePart => ({
  type: "tool_call",
  id: "call-1",
  name: "list_projects",
  title: "Looked up projects",
  input: {},
  state,
  summary,
})
const usage = { inputTokens: 120, outputTokens: 30 }

/** Every code a `ProviderError` carries: the record below fails to compile on a new one. */
const PROVIDER_ERROR_CODES = Object.keys({
  aborted: true,
  timeout: true,
  rate_limited: true,
  authentication: true,
  invalid_request: true,
  context_too_large: true,
  transport: true,
  invalid_response: true,
  unavailable: true,
} satisfies Record<ProviderErrorCode, true>) as ProviderErrorCode[]

describe("replyOutcome", () => {
  it("is completed for an answer the model finished, with its parts and usage", () => {
    const parts = [text("Let me look."), call("succeeded", "Found 2 projects")]
    expect(
      replyOutcome(
        { kind: "finished", stopReason: "end_turn" },
        [...parts, text("You have two.")],
        usage
      )
    ).toEqual({
      state: "completed",
      parts: [...parts, text("You have two.")],
      failure: null,
      inputTokens: 120,
      outputTokens: 30,
    })
  })

  it("keeps an answer the output cap cut short as completed", () => {
    expect(
      replyOutcome(
        { kind: "finished", stopReason: "max_tokens" },
        [text("A long answer that stops mid")],
        usage
      ).state
    ).toBe("completed")
  })

  it("fails a refusal and an answer with no text, in the reader's words, usage kept", () => {
    expect(
      replyOutcome(
        { kind: "finished", stopReason: "refusal" },
        [text("I can't help with that.")],
        usage
      )
    ).toMatchObject({
      state: "failed",
      failure: REPLY_FAILURES.refusal,
      inputTokens: 120,
    })
    for (const parts of [[], [text("  \n ")], [call("succeeded", "Found 0")]]) {
      expect(
        replyOutcome({ kind: "finished", stopReason: "end_turn" }, parts, null)
      ).toMatchObject({
        state: "failed",
        failure: REPLY_FAILURES.empty,
        parts,
        inputTokens: null,
        outputTokens: null,
      })
    }
  })

  it("is cancelled for a stop, with what was written kept and no failure", () => {
    expect(
      replyOutcome({ kind: "cancelled" }, [text("Half an ans")], usage)
    ).toEqual({
      state: "cancelled",
      parts: [text("Half an ans")],
      failure: null,
      ...usage,
    })
    expect(replyOutcome({ kind: "cancelled" }, [], null)).toMatchObject({
      state: "cancelled",
      parts: [],
      failure: null,
    })
  })

  it("fails at the step cap, and keeps the steps it took", () => {
    const parts = [call("succeeded", "Found 2 projects")]
    expect(replyOutcome({ kind: "step_limit" }, parts, usage)).toEqual({
      state: "failed",
      parts,
      failure: REPLY_FAILURES.stepLimit,
      ...usage,
    })
  })

  it.each(PROVIDER_ERROR_CODES)(
    "has a sentence for a provider's %s, and never the provider's own words",
    (code) => {
      const outcome = replyOutcome({ kind: "provider_error", code }, [], null)
      expect(outcome.state).toBe("failed")
      expect(outcome.failure).toBe(REPLY_FAILURES[code])
      expect(outcome.failure).toMatch(/[.]$/)
    }
  )

  it("closes a tool call that was still running when the reply ended", () => {
    const written = [text("Looking."), call("running")]
    for (const end of [
      { kind: "cancelled" } as const,
      { kind: "provider_error", code: "transport" } as const,
    ]) {
      expect(replyOutcome(end, written, null).parts).toEqual([
        text("Looking."),
        call("failed", UNFINISHED_TOOL_CALL),
      ])
    }
    // The list it was given is left as it was.
    expect(written[1]).toEqual(call("running"))
  })
})

describe("closeToolCalls", () => {
  it("leaves text and finished calls alone", () => {
    const parts = [
      text("One."),
      call("succeeded", "Found 1 project"),
      call("failed", "This step failed."),
    ]
    expect(closeToolCalls(parts)).toEqual(parts)
  })
})
