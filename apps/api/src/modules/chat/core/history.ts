import type { MessageRole } from "@acme/shared/constants/enums"
import { type MessagePart, messageText } from "@acme/shared/schemas"

import type { ProviderMessage } from "../../ai/core/providers/ai-provider.js"

/** As much of a stored message as its conversation's model is given. */
export interface HistoryMessage {
  role: MessageRole
  parts: readonly MessagePart[]
}

/**
 * A conversation's stored messages as the model's input (scope 11): their
 * text alone, oldest first. An earlier turn's tool calls are not replayed —
 * the model is given what it went on to say — and a message with no text (a
 * reply that failed before it wrote any) is left out. The first message a
 * provider is given must be a Member's, so replies that open the window —
 * the cut of `chatConfig.historyMessages` can fall on one — are dropped.
 */
export function historyMessages(
  messages: readonly HistoryMessage[]
): ProviderMessage[] {
  const turns: ProviderMessage[] = []
  for (const message of messages) {
    const content = messageText(message.parts).trim()
    if (content.length === 0) continue
    if (turns.length === 0 && message.role !== "user") continue
    turns.push({ role: message.role, content })
  }
  return turns
}

/**
 * A conversation's title from its first message: its first line, cut at a
 * word to `max` characters.
 */
export function titleFromMessage(content: string, max: number): string {
  const line =
    content
      .split(/\r?\n/)
      .map((part) => part.trim().replace(/\s+/g, " "))
      .find((part) => part.length > 0) ?? ""
  if (line.length <= max) return line
  const cut = line.slice(0, max - 1)
  const space = cut.lastIndexOf(" ")
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`
}
