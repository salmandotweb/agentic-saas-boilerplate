import type { Invitation, Member, Project } from "@acme/shared/schemas"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { sessionFixture } from "@/features/auth/fixtures"
import {
  invitationFixtures,
  memberFixtures,
  ownerFixture,
} from "@/features/members/fixtures"
import { projectRecordFixtures } from "@/features/projects/fixtures"
import { ApiError } from "@/lib/api"

/**
 * Scope 08's "Onboarding card" row and the dashboard's other panels as
 * `/dashboard` builds them on the server, with the API mocked at `lib/api`.
 * The invitations are read only from `admin` up — below it the API refuses
 * them — and only the pending ones count; a Project counts, an archived one
 * included; the card renders nothing once all three steps hold; and a
 * failed read stays in its panel's place.
 */

const apiAll = vi.hoisted(() => vi.fn())
const apiPage = vi.hoisted(() => vi.fn())

vi.mock("server-only", () => ({}))
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  // Per-request memoisation is React's; each test is its own request here.
  cache: <T,>(fn: T) => fn,
}))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  unstable_rethrow: (error: unknown) => {
    if (error instanceof Error && error.message === "NEXT_REDIRECT") throw error
  },
}))
vi.mock("@/lib/session", () => ({
  withSession: <T,>(read: (init: object) => Promise<T>) =>
    read({ headers: {} }),
}))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  apiAll,
  apiPage,
}))

const { OnboardingPanel, OverviewPanel, RecentProjectsPanel } =
  await import("./dashboard-panels")

const [home] = sessionFixture.workspaces
// Sign-up named it after the owner: "Ada's workspace".
const workspace = { ...home!, name: "Ada's workspace" }
const pending = invitationFixtures.find((row) => row.state === "pending")!
const expired = invitationFixtures.find((row) => row.state === "expired")!
const [firstProject] = projectRecordFixtures
const archivedProject = projectRecordFixtures.find(
  (project) => project.state === "archived"
)!

/** Answers each list the panels read, as the API would for this caller. */
function answer({
  members,
  invitations,
  active = [],
  archived = [],
}: {
  members: readonly Member[] | Error
  invitations?: readonly Invitation[]
  active?: readonly Project[] | Error
  archived?: readonly Project[]
}) {
  apiAll.mockImplementation(async (path: string) => {
    if (path.endsWith("/members")) {
      if (members instanceof Error) throw members
      return { data: members }
    }
    if (path.endsWith("/invitations")) {
      if (!invitations) {
        throw new ApiError(
          403,
          "forbidden",
          "Only admins and the owner can do this. You're a viewer.",
          "req_403"
        )
      }
      return { data: invitations }
    }
    throw new Error(`unexpected read ${path}`)
  })
  apiPage.mockImplementation(
    async (path: string, init: { query?: Record<string, unknown> }) => {
      if (!path.endsWith("/projects")) throw new Error(`unexpected ${path}`)
      if (init.query?.include_archived) {
        return {
          data: archived.slice(0, 1),
          next_cursor: null,
          has_more: false,
        }
      }
      if (active instanceof Error) throw active
      return { data: active, next_cursor: null, has_more: false }
    }
  )
}

function invitationReads() {
  return apiAll.mock.calls.filter(([path]) =>
    String(path).endsWith("/invitations")
  )
}

function renderPanel(panel: ReactNode) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      {panel}
    </QueryClientProvider>
  )
}

function steps() {
  return Array.from(
    screen.getByRole("list", { name: "Setup steps" }).children
  ) as HTMLElement[]
}

beforeEach(() => {
  apiAll.mockReset()
  apiPage.mockReset()
  vi.spyOn(console, "error").mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("OnboardingPanel", () => {
  it("shows a new owner all three steps, reading the invitations", async () => {
    answer({ members: [ownerFixture], invitations: [] })

    renderPanel(
      await OnboardingPanel({ workspace: { ...workspace, role: "owner" } })
    )

    expect(invitationReads()).toHaveLength(1)
    expect(screen.getByText(/of 3 done/)).toHaveTextContent("0 of 3 done")
    expect(steps().map((row) => row.dataset.step)).toEqual([
      "name_workspace",
      "invite_teammate",
      "create_project",
    ])
  })

  it("never asks for the invitations below admin, and still shows all three", async () => {
    answer({ members: memberFixtures })

    renderPanel(
      await OnboardingPanel({ workspace: { ...workspace, role: "viewer" } })
    )

    expect(invitationReads()).toHaveLength(0)
    // No refusal drawn in its place: by role, not copy, so a new heading
    // cannot quietly make this pass.
    expect(screen.queryByRole("alert")).toBeNull()
    expect(document.querySelector('[data-slot="role-refusal"]')).toBeNull()
    const rows = steps()
    expect(rows).toHaveLength(3)
    expect(rows[0]).toHaveTextContent("Ask an admin or the owner to rename it.")
    expect(rows[1]).toHaveTextContent("Invite people, done")
    expect(rows[2]).toHaveTextContent(
      "Ask a member, an admin or the owner to create one."
    )
  })

  it("counts a pending invitation as a teammate, and an expired one not", async () => {
    const owner = { ...workspace, role: "owner" as const }

    answer({ members: [ownerFixture], invitations: [expired] })
    const { unmount } = renderPanel(await OnboardingPanel({ workspace: owner }))
    expect(steps()[1]).toHaveTextContent("Invite people, to do")
    unmount()

    answer({ members: [ownerFixture], invitations: [pending, expired] })
    renderPanel(await OnboardingPanel({ workspace: owner }))
    expect(steps()[1]).toHaveTextContent("Invite people, done")
  })

  it("counts a Project, an archived one included, asking for archived ones only when no active one answers", async () => {
    const owner = { ...workspace, role: "owner" as const }

    answer({
      members: [ownerFixture],
      invitations: [],
      active: [firstProject!],
    })
    const { unmount } = renderPanel(await OnboardingPanel({ workspace: owner }))
    expect(steps()[2]).toHaveTextContent("Create a project, done")
    expect(apiPage).toHaveBeenCalledTimes(1)
    unmount()

    apiPage.mockClear()
    answer({
      members: [ownerFixture],
      invitations: [],
      archived: [archivedProject],
    })
    renderPanel(await OnboardingPanel({ workspace: owner }))
    expect(steps()[2]).toHaveTextContent("Create a project, done")
    expect(apiPage).toHaveBeenLastCalledWith(
      `/workspaces/${owner.id}/projects`,
      expect.objectContaining({ query: { include_archived: true }, limit: 1 })
    )
  })

  it("renders nothing once all three hold", async () => {
    answer({
      members: [ownerFixture],
      invitations: [pending],
      active: [firstProject!],
    })

    const panel = await OnboardingPanel({
      workspace: { ...workspace, name: "Analytical Engines", role: "owner" },
    })

    expect(panel).toBeNull()
  })

  it("shows its own failure, with the reference and a retry, when the Members did not load", async () => {
    answer({
      members: new ApiError(500, "internal", "Something broke.", "req_500"),
    })

    renderPanel(
      await OnboardingPanel({ workspace: { ...workspace, role: "owner" } })
    )

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("Getting started did not load")
    expect(alert).toHaveTextContent("Reference req_500")
    expect(
      within(alert).getByRole("button", { name: "Try again" })
    ).toBeEnabled()
  })

  it("lets a lapsed session's redirect through", async () => {
    apiAll.mockRejectedValue(new Error("NEXT_REDIRECT"))
    apiPage.mockResolvedValue({ data: [], next_cursor: null, has_more: false })

    await expect(
      OnboardingPanel({ workspace: { ...workspace, role: "owner" } })
    ).rejects.toThrow("NEXT_REDIRECT")
  })
})

describe("OverviewPanel", () => {
  it("counts the Members and active Projects beside the plan's limits", async () => {
    answer({ members: memberFixtures, active: [firstProject!] })

    renderPanel(await OverviewPanel({ workspace }))

    const members = screen
      .getByText("Members")
      .closest('[data-slot="metric-card"]')!
    expect(members).toHaveTextContent(String(memberFixtures.length))
    expect(members).toHaveTextContent(
      `${workspace.limits.seats} seats on this plan`
    )
    expect(
      screen.getByText("Active projects").closest('[data-slot="metric-card"]')
    ).toHaveTextContent(
      `${workspace.limits.projects} active projects on this plan`
    )
    expect(screen.getByText("Free")).toBeInTheDocument()
  })

  it("says a full page of Projects is that many or more", async () => {
    apiAll.mockResolvedValue({ data: [ownerFixture] })
    apiPage.mockResolvedValue({
      data: [firstProject],
      next_cursor: "c1",
      has_more: true,
    })

    renderPanel(await OverviewPanel({ workspace }))

    expect(screen.getByText("1+")).toBeInTheDocument()
  })

  it("shows its own failure in its place", async () => {
    answer({
      members: new ApiError(503, "upstream_unavailable", "Down.", "req_503"),
    })

    renderPanel(await OverviewPanel({ workspace }))

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The overview did not load"
    )
  })
})

describe("RecentProjectsPanel", () => {
  it("links the newest Projects, and the whole list", async () => {
    answer({ members: [], active: projectRecordFixtures.slice(0, 2) })

    renderPanel(await RecentProjectsPanel({ workspace }))

    const section = screen.getByRole("region", { name: "Recent projects" })
    expect(
      within(section).getByRole("link", { name: "First project" })
    ).toHaveAttribute("href", `/projects/${firstProject!.id}`)
    expect(
      within(section).getByRole("link", { name: "View all" })
    ).toHaveAttribute("href", "/projects")
  })

  it("offers the first Project to a member, and names who can to a viewer", async () => {
    answer({ members: [] })
    const { unmount } = renderPanel(
      await RecentProjectsPanel({ workspace: { ...workspace, role: "member" } })
    )
    expect(screen.getByText("No projects yet")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "New project" })
    ).toBeInTheDocument()
    unmount()

    renderPanel(
      await RecentProjectsPanel({ workspace: { ...workspace, role: "viewer" } })
    )
    expect(
      screen.queryByRole("button", { name: "New project" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText("Ask a member, an admin or the owner to create one.")
    ).toBeInTheDocument()
  })

  it("shows its own failure in its place", async () => {
    answer({
      members: [],
      active: new ApiError(503, "upstream_unavailable", "Down.", "req_503"),
    })

    renderPanel(await RecentProjectsPanel({ workspace }))

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Recent projects did not load"
    )
  })
})
