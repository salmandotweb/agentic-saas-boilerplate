/**
 * The chat queries' keys (scope 11): a Workspace's conversations, one
 * conversation, and its messages. A mutation updates or invalidates the keys
 * it changes; nothing writes an inline array key.
 */
export const chatKeys = {
  all: ["chat"] as const,
  lists: () => [...chatKeys.all, "list"] as const,
  list: (workspaceId: string) => [...chatKeys.lists(), workspaceId] as const,
  conversation: (conversationId: string) =>
    [...chatKeys.all, "conversation", conversationId] as const,
  messages: (conversationId: string) =>
    [...chatKeys.all, "messages", conversationId] as const,
}
