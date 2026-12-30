import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, within } from "@testing-library/react"
import type { ReactElement } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { verifiedSessionFixture } from "@/features/auth/fixtures"
import { projectRecordFixtures } from "@/features/projects/fixtures"
import type { MemberRole } from "@acme/shared/constants/enums"

/**
 * `/projects` as the server builds it (scope 08's inventory, Projects row):
 * `+ New project` is the page's primary action, in ink — the highlight is the top
 * bar's own `New project` alone — in the page header while Projects are
 * listed and in the empty list when none is active, and nothing on the page
 * is the highlight. The Free limit's inline notice is the dialog's
 * (`new-project-dialog.test.tsx`). `?create=1` opens the dialog on arrival
 * (scope 03 § UI). Only the request and the API are stubbed.
 */

const apiData = vi.hoisted(() => vi.fn())
const apiAll = vi.hoisted(() => vi.fn())
const apiPage = vi.hoisted(() => vi.fn())
const replace = vi.hoisted(() => vi.fn())

vi.mock("server-only", () => ({}))
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  // Per-request memoisation is React's; each test is its own request here.
  cache: <T,>(fn: T) => fn,
}))
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "acme_session" ? { name, value: "opaque" } : undefined,
  }),
  headers: async () => ({ get: () => null }),
}))
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT ${to}`)
  },
  usePathname: () => "/projects",
  useRouter: () => ({ push: vi.fn(), replace, refresh: vi.fn() }),
}))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  apiData,
  apiAll,
  apiPage,
}))

const { default: ProjectsPage } = await import("./page")

const HIGHLIGHT = '[data-variant="highlight"], [data-variant="cta-highlight"]'
const active = projectRecordFixtures.filter((row) => row.state === "active")

/** The envelope with the caller holding `role` in their active Workspace. */
function signedInAs(role: MemberRole) {
  const [home, ...rest] = verifiedSessionFixture.workspaces
  apiData.mockResolvedValue({
    ...verifiedSessionFixture,
    preferences: {
      ...verifiedSessionFixture.preferences,
      last_workspace_id: null,
    },
    workspaces: [{ ...home!, role }, ...rest],
  })
}

async function openProjects(
  searchParams: Record<string, string> = {}
): Promise<HTMLElement> {
  const page: ReactElement = await ProjectsPage({
    searchParams: Promise.resolve(searchParams),
  })
  const client = new QueryClient()
  return render(
    <QueryClientProvider client={client}>{page}</QueryClientProvider>
  ).container
}

beforeEach(() => {
  apiData.mockReset()
  apiAll.mockReset()
  apiPage.mockReset()
  apiPage.mockResolvedValue({ data: [], next_cursor: null, has_more: false })
  replace.mockReset()
})

describe("+ New project", () => {
  it("is the page header's primary action while Projects are listed", async () => {
    signedInAs("member")
    apiAll.mockResolvedValue({ data: active })

    const container = await openProjects()

    const actions = container.querySelector<HTMLElement>(
      '[data-slot="page-header-actions"]'
    )
    expect(actions).not.toBeNull()
    expect(
      within(actions!).getByRole("button", { name: "New project" })
    ).toHaveAttribute("data-variant", "default")
    expect(container.querySelectorAll(HIGHLIGHT)).toHaveLength(0)
  })

  it("is the empty list's primary action when no Project is active, and offered once", async () => {
    signedInAs("member")
    apiAll.mockResolvedValue({ data: [] })

    const container = await openProjects()

    const offered = screen.getAllByRole("button", { name: "New project" })
    expect(offered).toHaveLength(1)
    expect(offered[0]).toHaveAttribute("data-variant", "default")
    expect(
      container.querySelector('[data-slot="empty-state"]')
    ).toContainElement(offered[0]!)
    expect(container.querySelectorAll(HIGHLIGHT)).toHaveLength(0)
  })

  it("is not offered below member", async () => {
    signedInAs("viewer")
    apiAll.mockResolvedValue({ data: active })

    await openProjects()

    expect(screen.queryByRole("button", { name: "New project" })).toBeNull()
  })
})

describe("/projects?create=1", () => {
  it("opens the create dialog on arrival", async () => {
    signedInAs("member")
    apiAll.mockResolvedValue({ data: active })

    await openProjects({ create: "1" })

    expect(
      within(screen.getByRole("dialog")).getByLabelText("Name")
    ).toBeInTheDocument()
  })

  it("opens it from the empty list too", async () => {
    signedInAs("member")
    apiAll.mockResolvedValue({ data: [] })

    await openProjects({ create: "1" })

    expect(screen.getByRole("dialog")).toBeInTheDocument()
  })

  it("leaves the address once the dialog is closed", async () => {
    signedInAs("member")
    apiAll.mockResolvedValue({ data: active })
    await openProjects({ create: "1" })

    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Cancel",
      })
    )

    expect(screen.queryByRole("dialog")).toBeNull()
    expect(replace).toHaveBeenCalledWith("/projects")
  })

  it("stays closed without the parameter, and its closing leaves the address alone", async () => {
    signedInAs("member")
    apiAll.mockResolvedValue({ data: active })
    await openProjects()
    expect(screen.queryByRole("dialog")).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "New project" }))
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Cancel",
      })
    )

    expect(replace).not.toHaveBeenCalled()
  })

  it("opens nothing below member", async () => {
    signedInAs("viewer")
    apiAll.mockResolvedValue({ data: active })

    await openProjects({ create: "1" })

    expect(screen.queryByRole("dialog")).toBeNull()
  })
})
