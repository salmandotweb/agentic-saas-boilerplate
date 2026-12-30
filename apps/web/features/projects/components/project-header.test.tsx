import type { Project } from "@acme/shared"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import { MEMBER_ROLE, type MemberRole } from "@acme/shared/constants/enums"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api"
import { roleAllows } from "@/lib/roles"

import { PROJECT_CONSEQUENCES } from "./project-danger-zone"

/**
 * The top of a Project's pages (scope 03): its two tabs, Overview and
 * Settings, and on every tab of an archived Project one line saying it is
 * archived and read-only, with the way back beside it — the restore itself
 * for `admin` and above, behind its confirmation and ending in a toast, and
 * who to ask below them. The API is stubbed at `lib/api.ts`, the router at
 * `next/navigation` and the toast at `sonner`.
 */

const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}))
const apiData = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/projects/proj_01j9xk3m4np6q7r8s9t0v1w2x3",
}))
vi.mock("sonner", () => ({ toast }))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  apiData,
}))

const { ProjectHeader } = await import("./project-header")

const project: Project = {
  id: "proj_01j9xk3m4np6q7r8s9t0v1w2x3",
  workspace_id: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
  name: "Checkout",
  slug: "checkout",
  description: null,
  state: "archived",
  created_by: null,
  archived_at: "2026-09-22T08:00:00.000Z",
  created_at: "2026-09-21T08:00:00.000Z",
  updated_at: "2026-09-22T08:00:00.000Z",
}

function renderHeader(role: MemberRole, row: Project = project) {
  const queryClient = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <ProjectHeader project={row} role={role} />
    </QueryClientProvider>
  )
}

function banner(container: HTMLElement): HTMLElement {
  const found = container.querySelector<HTMLElement>(
    '[data-slot="archived-notice"]'
  )
  expect(found).not.toBeNull()
  return found!
}

beforeEach(() => {
  for (const fn of Object.values(router)) fn.mockReset()
  apiData.mockReset()
  for (const fn of Object.values(toast)) fn.mockReset()
})

describe("ProjectHeader, archived", () => {
  it("offers an admin the restore beside the banner, and toasts once it is back", async () => {
    apiData.mockResolvedValue({ ...project, state: "active" })
    const { container } = renderHeader("admin")

    const notice = banner(container)
    expect(notice).toHaveTextContent("This project is archived and read-only.")
    expect(notice).not.toHaveTextContent(/settings|Ask /)
    fireEvent.click(
      within(notice).getByRole("button", { name: "Restore project…" })
    )
    const dialog = await screen.findByRole("dialog")
    expect(dialog).toHaveTextContent(PROJECT_CONSEQUENCES.restore)
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Restore project" })
    )

    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledWith("Checkout restored")
    )
    expect(apiData).toHaveBeenCalledWith(`/projects/${project.id}`, {
      method: "PATCH",
      body: { archived: false },
    })
    expect(router.refresh).toHaveBeenCalled()
  })

  it("keeps a restore past the plan's limit in the dialog, with the limit named", async () => {
    apiData.mockRejectedValue(
      new ApiError(
        403,
        "plan_limit_reached",
        "The Free plan includes 3 active projects, and this workspace has 3. Upgrade to Pro for more.",
        "req_1",
        [],
        null,
        {
          limit: { key: "projects", value: 3 },
          current: 3,
          upgrade_path: "pro",
        }
      )
    )
    const { container } = renderHeader("owner")

    fireEvent.click(
      within(banner(container)).getByRole("button", {
        name: "Restore project…",
      })
    )
    const dialog = await screen.findByRole("dialog")
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Restore project" })
    )

    expect(
      await within(dialog).findByText("Project limit reached")
    ).toBeInTheDocument()
    expect(dialog).toHaveTextContent("Pro lifts this limit")
    expect(toast.success).not.toHaveBeenCalled()
  })

  it.each(MEMBER_ROLE.filter((role) => !roleAllows(role, "manageProjects")))(
    "tells a %s who can restore it, with no restore on offer",
    (role) => {
      const { container } = renderHeader(role)

      const notice = banner(container)
      expect(notice).toHaveTextContent(
        "This project is archived and read-only. Ask an admin or the owner to restore it."
      )
      expect(within(notice).queryByRole("button")).toBeNull()
    }
  )

  it("points an admin on the settings tab to the danger zone's restore, offering no second one", () => {
    const queryClient = new QueryClient()
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <ProjectHeader project={project} role="admin" restoreBelow />
      </QueryClientProvider>
    )

    const notice = banner(container)
    expect(notice).toHaveTextContent(
      "This project is archived and read-only. Restore it in the danger zone below."
    )
    expect(within(notice).queryByRole("button")).toBeNull()
  })

  it("still tells a viewer on the settings tab who can restore it", () => {
    const queryClient = new QueryClient()
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <ProjectHeader project={project} role="viewer" restoreBelow />
      </QueryClientProvider>
    )

    expect(banner(container)).toHaveTextContent(
      "Ask an admin or the owner to restore it."
    )
  })

  it("shows no banner on an active Project", () => {
    const { container } = renderHeader("admin", {
      ...project,
      state: "active",
      archived_at: null,
    })

    expect(container.querySelector('[data-slot="archived-notice"]')).toBeNull()
    expect(
      screen.getByRole("navigation", { name: "Project" })
    ).toBeInTheDocument()
  })
})

describe("ProjectHeader's tabs", () => {
  it("links the Project's Overview and Settings by its id, marking the open one", () => {
    renderHeader("viewer", { ...project, state: "active", archived_at: null })

    const tabs = within(
      screen.getByRole("navigation", { name: "Project" })
    ).getAllByRole("link")
    expect(tabs.map((tab) => tab.textContent)).toEqual(["Overview", "Settings"])
    expect(tabs[0]).toHaveAttribute("href", `/projects/${project.id}`)
    expect(tabs[0]).toHaveAttribute("aria-current", "page")
    expect(tabs[1]).toHaveAttribute("href", `/projects/${project.id}/settings`)
    expect(tabs[1]).not.toHaveAttribute("aria-current")
  })
})
