import type { Conversation, Message, ToolCallPart } from "@acme/shared/schemas"
import type { PlanLimitReached } from "@acme/shared/types/problem"

import { ADA_WORKSPACE_ID, sessionFixture } from "@/features/auth/fixtures"
import { memberFixtures } from "@/features/members/fixtures"

import { type ChatPeople, peopleOf } from "./chat"
import type { ReplyStream } from "./hooks/use-reply-stream"

/**
 * FIXTURES — sample data only: the input of the chat views' tests and of the
 * `/design-system` gallery. Nothing the app renders for a signed-in Member
 * comes from here (architecture 05 § Feature folders).
 *
 * Shaped exactly as `GET /workspaces/:workspaceId/conversations` and
 * `GET /conversations/:conversationId/messages` send them, prefixed wire ids
 * included: the conversations most recently active first, the messages
 * oldest first, and a reply in each state a transcript draws.
 */

/** The reader of every specimen: Ada, the session fixture's user. */
export const CHAT_VIEWER_ID = sessionFixture.user.id

const SAM_USER_ID = "usr_01j9xk3m4np6q7r8s9t0v1w2x4"

/** The Workspace's Members by user id, as a chat page takes them. */
export const chatPeopleFixture: ChatPeople = peopleOf(memberFixtures)

export const conversationFixture: Conversation = {
  id: "conv_01j9xk3m4np6q7r8s9t0v1w2x3",
  workspace_id: ADA_WORKSPACE_ID,
  title: "Which projects are still active?",
  model: "anthropic:claude-opus-5-6",
  created_by: CHAT_VIEWER_ID,
  created_at: "2026-09-21T08:00:00.000Z",
  updated_at: "2026-09-21T08:05:00.000Z",
}

/** A teammate's, its title cut from a long first message as the API cuts it. */
export const teammateConversationFixture: Conversation = {
  id: "conv_01j9xk3m4np6q7r8s9t0v1w2x4",
  workspace_id: ADA_WORKSPACE_ID,
  title: "Draft the release notes for the September launch and keep them…",
  model: "anthropic:claude-sonnet-5-6",
  created_by: SAM_USER_ID,
  created_at: "2026-09-20T14:00:00.000Z",
  updated_at: "2026-09-20T14:30:00.000Z",
}

/** Started, and its first message not sent yet: no title. */
export const untitledConversationFixture: Conversation = {
  id: "conv_01j9xk3m4np6q7r8s9t0v1w2x5",
  workspace_id: ADA_WORKSPACE_ID,
  title: null,
  model: "openai:gpt-6.2-sol",
  created_by: CHAT_VIEWER_ID,
  created_at: "2026-09-19T10:00:00.000Z",
  updated_at: "2026-09-19T10:00:00.000Z",
}

/** One whose starter has since left the Workspace. */
export const orphanedConversationFixture: Conversation = {
  id: "conv_01j9xk3m4np6q7r8s9t0v1w2x6",
  workspace_id: ADA_WORKSPACE_ID,
  title: "Onboarding checklist",
  model: "anthropic:claude-haiku-5-5",
  created_by: null,
  created_at: "2026-09-12T09:00:00.000Z",
  updated_at: "2026-09-12T09:20:00.000Z",
}

/** The Workspace's conversations, the most recently active first. */
export const conversationFixtures: readonly Conversation[] = [
  conversationFixture,
  teammateConversationFixture,
  untitledConversationFixture,
  orphanedConversationFixture,
]

const base = {
  workspace_id: ADA_WORKSPACE_ID,
  conversation_id: conversationFixture.id,
  created_by: CHAT_VIEWER_ID,
  failure: null,
  input_tokens: null,
  output_tokens: null,
} satisfies Partial<Message>

/** Ada's question, which every reply below answers. */
export const userMessageFixture: Message = {
  ...base,
  id: "msg_01j9xk3m4np6q7r8s9t0v1w2x3",
  role: "user",
  state: "completed",
  parts: [{ type: "text", text: "Which projects are still active?" }],
  model: null,
  reply_to: null,
  created_at: "2026-09-21T08:05:00.000Z",
  completed_at: "2026-09-21T08:05:00.000Z",
}

/** A teammate's follow-up, on two lines. */
export const teammateMessageFixture: Message = {
  ...base,
  id: "msg_01j9xk3m4np6q7r8s9t0v1w2x9",
  role: "user",
  state: "completed",
  parts: [
    { type: "text", text: "Thanks.\nAnd which of them did we archive in May?" },
  ],
  model: null,
  reply_to: null,
  created_by: SAM_USER_ID,
  created_at: "2026-09-21T08:07:00.000Z",
  completed_at: "2026-09-21T08:07:00.000Z",
}

const reply = {
  ...base,
  role: "assistant",
  model: "anthropic:claude-opus-5-6",
  reply_to: userMessageFixture.id,
  created_at: "2026-09-21T08:05:00.000Z",
} satisfies Partial<Message>

/** The example tool's call, finished: what it looked up and what it found. */
export const finishedToolCallFixture: ToolCallPart = {
  type: "tool_call",
  id: "call_1",
  name: "list_projects",
  title: "Looked up projects",
  input: { state: "active", limit: 20 },
  state: "succeeded",
  summary: "Found 3 projects",
}

/** The same call while the tool runs: no summary yet. */
export const runningToolCallFixture: ToolCallPart = {
  ...finishedToolCallFixture,
  state: "running",
  summary: null,
}

/** The same call, refused by the tool. */
export const failedToolCallFixture: ToolCallPart = {
  ...finishedToolCallFixture,
  state: "failed",
  summary: "The projects could not be read",
}

/** A finished reply: a line, the tool call, then the answer over two lines. */
export const completedReplyFixture: Message = {
  ...reply,
  id: "msg_01j9xk3m4np6q7r8s9t0v1w2x4",
  state: "completed",
  parts: [
    { type: "text", text: "Let me check your projects." },
    finishedToolCallFixture,
    {
      type: "text",
      text: "Three projects are active:\nApollo, Billing revamp and Website.",
    },
  ],
  input_tokens: 1_840,
  output_tokens: 62,
  completed_at: "2026-09-21T08:05:06.000Z",
}

/** A finished reply whose tool call failed; the model said so. */
export const failedToolReplyFixture: Message = {
  ...completedReplyFixture,
  id: "msg_01j9xk3m4np6q7r8s9t0v1w2xa",
  parts: [
    failedToolCallFixture,
    {
      type: "text",
      text: "I couldn't read your projects just now, so I can't say which are active.",
    },
  ],
}

/** Waiting on the worker: nothing written yet. */
export const queuedReplyFixture: Message = {
  ...reply,
  id: "msg_01j9xk3m4np6q7r8s9t0v1w2x5",
  state: "queued",
  parts: [],
  completed_at: null,
}

/** Being written: its parts are its stream's until it settles. */
export const streamingReplyFixture: Message = {
  ...reply,
  id: "msg_01j9xk3m4np6q7r8s9t0v1w2x6",
  state: "streaming",
  parts: [],
  completed_at: null,
}

/** Stopped part-way: what had been written stays. */
export const stoppedReplyFixture: Message = {
  ...reply,
  id: "msg_01j9xk3m4np6q7r8s9t0v1w2x7",
  state: "cancelled",
  parts: [{ type: "text", text: "Three projects are active: Apollo," }],
  completed_at: "2026-09-21T08:05:03.000Z",
}

/** Failed, with the reason the API gives a reader. */
export const failedReplyFixture: Message = {
  ...reply,
  id: "msg_01j9xk3m4np6q7r8s9t0v1w2x8",
  state: "failed",
  parts: [],
  failure:
    "The model's provider is busy right now. Try again in a few minutes.",
  completed_at: "2026-09-21T08:05:09.000Z",
}

/** The stream of `streamingReplyFixture`, mid-sentence. */
export const streamingFixture: ReplyStream = {
  replyId: streamingReplyFixture.id,
  parts: [
    { type: "text", text: "Three projects are active:\nApollo, Billing" },
  ],
  status: "live",
}

/** The same stream while its tool runs. */
export const runningToolStreamFixture: ReplyStream = {
  replyId: streamingReplyFixture.id,
  parts: [
    { type: "text", text: "Let me check your projects." },
    runningToolCallFixture,
  ],
  status: "live",
}

/** The same stream once its tool has finished and the answer is still to come. */
export const finishedToolStreamFixture: ReplyStream = {
  replyId: streamingReplyFixture.id,
  parts: [
    { type: "text", text: "Let me check your projects." },
    finishedToolCallFixture,
  ],
  status: "live",
}

/** The connection dropped; the page is picking the stream up again. */
export const reconnectingStreamFixture: ReplyStream = {
  ...streamingFixture,
  status: "reconnecting",
}

/** Every try at picking it up failed. */
export const lostStreamFixture: ReplyStream = {
  ...streamingFixture,
  status: "failed",
}

/** `403 plan_limit_reached` on Free's monthly allowance, as `planLimitOf` reads it. */
export const chatLimitFixture: PlanLimitReached = {
  limit: { key: "chatMessagesPerMonth", value: 100 },
  current: 100,
  upgrade_path: "pro",
}

/** The API's sentence for that refusal. */
export const chatLimitDetail =
  "The Free plan includes 100 chat messages a month, and this workspace has used 100 this month. Upgrade to Pro for more."
