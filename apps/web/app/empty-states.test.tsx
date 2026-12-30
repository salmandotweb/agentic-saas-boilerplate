import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, within } from "@testing-library/react"
import type { ReactElement } from "react"
import { describe, expect, it, vi } from "vitest"

import { PlanFeatureNotice } from "@/components/plan-feature-notice"
import { SessionsList } from "@/features/account/components/sessions-list"
import { currentSessionFixture } from "@/features/account/fixtures"
import { GenerationList } from "@/features/ai/components/generation-list"
import { AuditLogView } from "@/features/audit-log/components/audit-log-view"
import { sessionFixture } from "@/features/auth/fixtures"
import { ConversationList } from "@/features/chat/components/conversation-list"
import { CHAT_VIEWER_ID, chatPeopleFixture } from "@/features/chat/fixtures"
import { RecentProjects } from "@/features/dashboard/components/recent-projects"
import { DOC_PAGES } from "@/features/docs/content"
import { MembersView } from "@/features/members/components/members-view"
import { memberFixtures, ownerFixture } from "@/features/members/fixtures"
import { ProjectList } from "@/features/projects/components/project-list"
import { SessionProvider } from "@/hooks/use-session"
import { docsPath } from "@/lib/routes"

/**
 * Scope 08's "Empty states and the gallery" row: every list the shell reaches
 * renders `EmptyState` with one sentence on what belongs there and one
 * action — never "No data", never a blank panel — for every role that can
 * reach it, and a page whose feature the plan leaves out says which plan has
 * it the same way. Each case is the product's own screen with nothing in it,
 * and says how many empty lists it holds, so a screen that offers the same
 * empty twice fails. One list is an exception, tested below for its reason:
 * an empty Invitations list is left out, since the toolbar beside it already
 * offers the invite.
 */

const noop = () => {}

function sessionsActions() {
  return {
    revokingId: null,
    errors: {},
    onRevoke: noop,
    onSignOutHere: noop,
    signingOutHere: false,
    onSignOutEverywhere: () => Promise.resolve(),
    signingOutEverywhere: false,
    everywhereFailure: null,
    onEverywhereClosed: noop,
    onRetry: noop,
  }
}

function membersActions() {
  return {
    busyId: null,
    errors: {},
    planLimits: {},
    resent: new Set<string>(),
    onInvite: noop,
    onChangeRole: noop,
    onRemove: () => Promise.resolve(),
    removing: false,
    removeFailure: null,
    onRemoveClosed: noop,
    onResend: noop,
    onRevoke: () => Promise.resolve(),
    revoking: false,
    revokeFailure: null,
    onRevokeClosed: noop,
    onLeave: () => Promise.resolve(),
    leaving: false,
    leaveFailure: null,
    onLeaveClosed: noop,
  }
}

type Case = [where: string, view: () => ReactElement, empties?: number]

const LISTS: readonly Case[] = [
  [
    "/projects, no active Project, for a member",
    () => (
      <ProjectList
        view="active"
        projects={[]}
        createAction={<button type="button">New project</button>}
      />
    ),
  ],
  [
    "/projects, no active Project, for a viewer",
    () => <ProjectList view="active" projects={[]} />,
  ],
  [
    "/projects?state=archived, none archived",
    () => <ProjectList view="archived" projects={[]} />,
  ],
  [
    "/dashboard's recent projects, none yet, for a member",
    () => (
      <RecentProjects
        projects={[]}
        workspace={{ id: WORKSPACE_ID, role: "member", projectLimit: 3 }}
      />
    ),
  ],
  [
    "/dashboard's recent projects, none yet, for a viewer",
    () => (
      <RecentProjects
        projects={[]}
        workspace={{ id: WORKSPACE_ID, role: "viewer", projectLimit: 3 }}
      />
    ),
  ],
  [
    "/settings/audit-log, nothing recorded yet",
    () => (
      <SessionProvider session={sessionFixture}>
        <AuditLogView
          rows={[]}
          members={[]}
          filters={{}}
          status="empty"
          onFilter={noop}
          onRetry={noop}
          onLoadMore={noop}
        />
      </SessionProvider>
    ),
  ],
  [
    "/settings/audit-log on Free, for the owner",
    () => <PlanFeatureNotice feature="audit_log" role="owner" />,
  ],
  [
    "/settings/service-tokens on Free, for an admin",
    () => <PlanFeatureNotice feature="service_tokens" role="admin" />,
  ],
  [
    "/settings/members, a solo owner",
    () => (
      <MembersView
        workspaceName="Ada's workspace"
        meId={ownerFixture.user_id}
        canManage
        members={[ownerFixture]}
        invitations={[]}
        seatLimit={3}
        actions={membersActions()}
      />
    ),
  ],
  [
    "/account/security, no browser signed in but this one",
    () => (
      <SessionsList
        state={{ status: "ready", sessions: [currentSessionFixture] }}
        timeZone={null}
        passwordHref="#password"
        actions={sessionsActions()}
      />
    ),
  ],
  [
    "/ai, no generation yet, for a member",
    () => (
      <GenerationList
        generations={[]}
        status="empty"
        canGenerate
        onRetry={noop}
        onLoadMore={noop}
      />
    ),
  ],
  [
    "/ai, no generation yet, for a viewer",
    () => (
      <GenerationList
        generations={[]}
        status="empty"
        canGenerate={false}
        onRetry={noop}
        onLoadMore={noop}
      />
    ),
  ],
  [
    "/chat, no conversation yet, for a member",
    () => (
      <ConversationList
        conversations={[]}
        status="empty"
        people={chatPeopleFixture}
        viewerId={CHAT_VIEWER_ID}
        canChat
        onRetry={noop}
        onLoadMore={noop}
        onCompose={noop}
      />
    ),
  ],
  [
    "/chat, no conversation yet, for a viewer",
    () => (
      <ConversationList
        conversations={[]}
        status="empty"
        people={chatPeopleFixture}
        viewerId={CHAT_VIEWER_ID}
        canChat={false}
        onRetry={noop}
        onLoadMore={noop}
        onCompose={noop}
      />
    ),
  ],
]

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))
vi.mock("next-themes", () => ({
  useTheme: () => ({
    theme: "system",
    resolvedTheme: "light",
    setTheme: vi.fn(),
  }),
}))

const WORKSPACE_ID = sessionFixture.workspaces[0]!.id

describe("every list, empty", () => {
  it.each(LISTS)("%s: one sentence and one action", (_where, view, count) => {
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        {view()}
      </QueryClientProvider>
    )

    const empties = Array.from(
      container.querySelectorAll<HTMLElement>('[data-slot="empty-state"]')
    )
    expect(empties).toHaveLength(count ?? 1)

    for (const empty of empties) {
      const title = empty.querySelector('[data-slot="empty-state-title"]')
      expect(title?.textContent).not.toMatch(/no data/i)

      // One sentence: a single full stop, at the end.
      const description = empty.querySelector(
        '[data-slot="empty-state-description"]'
      )?.textContent
      expect(description).toMatch(/^[^.]+\.$/)

      // At least the one action that fills it or the one link that explains
      // where things went; nothing in the highlight.
      const actions = [
        ...within(empty).queryAllByRole("button"),
        ...within(empty).queryAllByRole("link"),
      ]
      expect(actions.length).toBeGreaterThanOrEqual(1)
      expect(empty.innerHTML).not.toMatch(/highlight/)
      if (!_where.startsWith("/account/security")) {
        const guide = within(empty).getByRole("link", {
          name: "Read the guide",
        })
        expect(
          DOC_PAGES.filter((page) => page.slug.startsWith("concepts/")).map(
            (page) => docsPath(page.slug)
          )
        ).toContain(guide.getAttribute("href"))
      }
    }
  })
})

describe("the lists that are exceptions, each for its reason", () => {
  it("/settings/members leaves out an empty Invitations list, whose invite the toolbar already offers", () => {
    const { container } = render(
      <MembersView
        workspaceName="Analytical Engines"
        meId={ownerFixture.user_id}
        canManage
        members={memberFixtures}
        invitations={[]}
        seatLimit={null}
        actions={membersActions()}
      />
    )

    expect(container.querySelector('[data-slot="empty-state"]')).toBeNull()
    expect(
      within(container).queryByRole("region", { name: "Invitations" })
    ).toBeNull()
    expect(
      within(container).getAllByRole("button", { name: "Invite people" })
    ).toHaveLength(1)
  })
})
