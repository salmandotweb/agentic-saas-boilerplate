import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { RememberWorkspace } from "@/components/remember-workspace"
import { conversationTitle, peopleOf } from "@/features/chat/chat"
import { ConversationView } from "@/features/chat/components/conversation-view"
import { readMessages } from "@/features/chat/read"
import { readConversationOrNull } from "@/features/chat/read-conversation"
import { readMembers } from "@/features/members/read"
import { roleAllows } from "@/lib/roles"
import { requireSession, withSession } from "@/lib/session"

type ConversationPageProps = { params: Promise<{ conversationId: string }> }

export async function generateMetadata({
  params,
}: ConversationPageProps): Promise<Metadata> {
  const conversation = await readConversationOrNull(
    (await params).conversationId
  )
  return {
    title: conversation ? conversationTitle(conversation) : "Conversation",
  }
}

/**
 * A conversation (scope 11), by its id alone: it works from any context,
 * and opening it moves the workspace switcher to its Workspace. An unknown
 * or foreign id is a 404 inside the shell, before anything else is read. The
 * transcript is read whole, with the Members' names for each message's
 * author; the client follows the reply in flight on its stream. The
 * caller's role and the month's allowance are the ones of the
 * conversation's own Workspace, from the envelope.
 */
export default async function ConversationPage({
  params,
}: ConversationPageProps) {
  const { conversationId } = await params
  const [session, conversation] = await Promise.all([
    requireSession(),
    readConversationOrNull(conversationId),
  ])
  if (!conversation) notFound()
  const membership = session.workspaces.find(
    (workspace) => workspace.id === conversation.workspace_id
  )
  if (!membership) notFound()

  const [messages, members] = await Promise.all([
    withSession((init) => readMessages(conversation.id, init)),
    withSession((init) => readMembers(conversation.workspace_id, init)),
  ])

  return (
    <>
      <RememberWorkspace workspaceId={conversation.workspace_id} />
      <ConversationView
        // Another conversation is another transcript, not more of this one.
        key={conversation.id}
        conversation={conversation}
        messages={messages}
        people={peopleOf(members)}
        viewerId={session.user.id}
        canChat={roleAllows(membership.role, "chatWithAi")}
        monthlyLimit={membership.limits.chatMessagesPerMonth}
      />
    </>
  )
}
