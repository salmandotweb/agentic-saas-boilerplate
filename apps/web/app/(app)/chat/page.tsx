import { PageHeader } from "@acme/ui/components/page-header"
import type { Metadata } from "next"

import { NoWorkspace } from "@/components/no-workspace"
import { peopleOf } from "@/features/chat/chat"
import { ChatHome } from "@/features/chat/components/chat-home"
import { readConversations } from "@/features/chat/read"
import { readMembers } from "@/features/members/read"
import { activeWorkspace } from "@/lib/active-workspace"
import { roleAllows } from "@/lib/roles"
import { requireSession, withSession } from "@/lib/session"

export const metadata: Metadata = { title: "Chat" }

/**
 * Chat (scope 11): the composer over the active Workspace's conversations,
 * the most recently active first, from `GET
 * /workspaces/:workspaceId/conversations`. `member` and above start one by
 * sending its first message; a viewer reads them all and is told whom to
 * ask. The first page is read here, with the Members' names for who started
 * each one; the client loads older ones on request.
 */
export default async function ChatPage() {
  const session = await requireSession()
  const workspace = activeWorkspace(session)
  if (!workspace) return <NoWorkspace />

  const [firstPage, members] = await Promise.all([
    withSession((init) => readConversations(workspace.id, null, init)),
    withSession((init) => readMembers(workspace.id, init)),
  ])

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow={workspace.name}
        title="Chat"
        description="Ask the assistant about your workspace, and keep every conversation here."
      />
      <ChatHome
        // Another Workspace is another list, not a page of this one.
        key={workspace.id}
        workspaceId={workspace.id}
        viewerId={session.user.id}
        canChat={roleAllows(workspace.role, "chatWithAi")}
        monthlyLimit={workspace.limits.chatMessagesPerMonth}
        people={peopleOf(members)}
        firstPage={firstPage}
      />
    </div>
  )
}
