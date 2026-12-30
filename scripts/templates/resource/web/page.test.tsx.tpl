import type { MemberRole } from "@acme/shared/constants/enums"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import type { ReactElement } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { __camel__Fixtures } from "@/features/__kebabs__/fixtures"
import { verifiedSessionFixture } from "@/features/auth/fixtures"

/**
 * `/__kebabs__` as the server builds it: `+ New __human__` is the page's
 * primary action, in ink, in the header while __humans__ are listed and in
 * the empty list when there are none, for `member` and above; nothing on the
 * page is the highlight. Only the session and the API are stubbed.
 */

const session = vi.hoisted(() => ({ current: null as unknown }))
const apiAll = vi.hoisted(() => vi.fn())

vi.mock("server-only", () => ({}))
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}))
vi.mock("@/lib/session", () => ({
  requireSession: async () => session.current,
  withSession: <T,>(read: (init: object) => Promise<T>) =>
    read({ headers: {} }),
}))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  apiAll,
}))

const { default: __Pascals__Page } = await import("./page")

const HIGHLIGHT = '[data-variant="highlight"], [data-variant="cta-highlight"]'
const [home, ...others] = verifiedSessionFixture.workspaces

/** The envelope with the caller holding `role` in their active Workspace. */
function signedInAs(role: MemberRole) {
  session.current = {
    ...verifiedSessionFixture,
    preferences: {
      ...verifiedSessionFixture.preferences,
      last_workspace_id: null,
    },
    workspaces: [{ ...home!, role }, ...others],
  }
}

async function open__Pascals__(): Promise<HTMLElement> {
  const page: ReactElement = await __Pascals__Page()
  return render(
    <QueryClientProvider client={new QueryClient()}>{page}</QueryClientProvider>
  ).container
}

beforeEach(() => {
  apiAll.mockReset()
})

describe("/__kebabs__", () => {
  it("lists the active Workspace's __humans__, each opening by its id", async () => {
    signedInAs("member")
    apiAll.mockResolvedValue({ data: __camel__Fixtures, complete: true })

    await open__Pascals__()

    expect(apiAll).toHaveBeenCalledWith(
      `/workspaces/${home!.id}/__kebabs__`,
      expect.anything()
    )
    for (const __camel__ of __camel__Fixtures) {
      expect(
        screen.getByRole("link", { name: __camel__.name })
      ).toHaveAttribute("href", `/__kebabs__/${__camel__.id}`)
    }
  })

  it("offers New __human__ in the header while some are listed", async () => {
    signedInAs("member")
    apiAll.mockResolvedValue({ data: __camel__Fixtures, complete: true })

    const container = await open__Pascals__()

    const actions = container.querySelector<HTMLElement>(
      '[data-slot="page-header-actions"]'
    )
    expect(actions).not.toBeNull()
    expect(
      within(actions!).getByRole("button", { name: "New __human__" })
    ).toHaveAttribute("data-variant", "default")
    expect(container.querySelectorAll(HIGHLIGHT)).toHaveLength(0)
  })

  it("offers it once, in the empty list, when there are none", async () => {
    signedInAs("member")
    apiAll.mockResolvedValue({ data: [], complete: true })

    const container = await open__Pascals__()

    const offered = screen.getAllByRole("button", { name: "New __human__" })
    expect(offered).toHaveLength(1)
    expect(
      container.querySelector('[data-slot="empty-state"]')
    ).toContainElement(offered[0]!)
    expect(container.querySelectorAll(HIGHLIGHT)).toHaveLength(0)
  })

  it("does not offer it below member, and says who can", async () => {
    signedInAs("viewer")
    apiAll.mockResolvedValue({ data: [], complete: true })

    await open__Pascals__()

    expect(
      screen.queryByRole("button", { name: "New __human__" })
    ).toBeNull()
    expect(
      screen.getByText("Ask a member, an admin or the owner to create one.")
    ).toBeInTheDocument()
  })
})
