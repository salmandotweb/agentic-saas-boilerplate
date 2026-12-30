import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { sessionFixture } from "@/features/auth/fixtures"
import { ApiError } from "@/lib/api"
import { APP_ROUTES } from "@/lib/routes"

/**
 * Scope 08's "Skeletons, error boundaries, 404, 403" row: an unknown id 404s
 * with the shell intact. An item page calls `notFound()`, which renders
 * `(app)/not-found.tsx` inside the `(app)` layout — the rail and the top bar
 * stay — for an id the API does not know or one in another Workspace (`404`)
 * and a malformed one (`422`); any other failure is the route's own boundary.
 */

const apiData = vi.hoisted(() => vi.fn())

vi.mock("server-only", () => ({}))
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  // Per-request memoisation is React's; each test is its own request here.
  cache: <T,>(fn: T) => fn,
}))
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND")
  },
  useRouter: () => ({ refresh: vi.fn() }),
}))
vi.mock("@/lib/session", () => ({
  // The layout has already read it; a page that needs the envelope reads it
  // again, memoised per request.
  requireSession: async () => sessionFixture,
  withSession: <T,>(read: (init: object) => Promise<T>) =>
    read({ headers: {} }),
}))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  apiData,
}))

const { default: ProjectPage } = await import("./projects/[projectId]/page")
const { default: ProjectSettingsPage } =
  await import("./projects/[projectId]/settings/page")
const { default: ConversationPage } =
  await import("./chat/[conversationId]/page")
const { default: AppNotFound } = await import("./not-found")

const PAGES = [
  [
    "/projects/:projectId",
    (id: string) => ProjectPage({ params: Promise.resolve({ projectId: id }) }),
  ],
  [
    "/projects/:projectId/settings",
    (id: string) =>
      ProjectSettingsPage({ params: Promise.resolve({ projectId: id }) }),
  ],
  [
    "/chat/:conversationId",
    (id: string) =>
      ConversationPage({ params: Promise.resolve({ conversationId: id }) }),
  ],
] as const

beforeEach(() => {
  apiData.mockReset()
})

describe.each(PAGES)("%s", (_route, open) => {
  it("404s in the shell for an id the API does not know, or not in this workspace", async () => {
    apiData.mockRejectedValue(
      new ApiError(404, "not_found", "Not found.", "req_404")
    )
    await expect(open("proj_01K5W3J9Q7ZC2X8B4N6M0PTRVA")).rejects.toThrow(
      "NEXT_NOT_FOUND"
    )
  })

  it("404s in the shell for an id that is not one at all", async () => {
    apiData.mockRejectedValue(
      new ApiError(422, "validation_failed", "Malformed id.", "req_422")
    )
    await expect(open("nonsense")).rejects.toThrow("NEXT_NOT_FOUND")
  })

  it("leaves any other failure to the route's boundary", async () => {
    const down = new ApiError(503, "upstream_unavailable", "Down.", "req_503")
    apiData.mockRejectedValue(down)
    await expect(open("proj_01K5W3J9Q7ZC2X8B4N6M0PTRVA")).rejects.toBe(down)
  })
})

describe("the in-shell 404", () => {
  it("holds for any path it meets — an id, or no page at all — and offers the way on", () => {
    render(<AppNotFound />)

    // The empty state is the page, so its title is the page's heading.
    expect(
      screen.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeInTheDocument()
    const description = screen.getByText(
      "The link may be wrong, or what it pointed to was removed."
    )
    // Any item page may land here, so it names no kind of thing.
    expect(description.textContent).not.toMatch(/project|workspace|member/i)
    // Scope 08: a 404 keeps the shell and offers the palette, with this
    // platform's shortcut (jsdom is no Mac).
    expect(screen.getByRole("button", { name: /Search/ })).toHaveTextContent(
      "Ctrl K"
    )
    expect(
      screen.getByRole("link", { name: "Go to dashboard" })
    ).toHaveAttribute("href", APP_ROUTES.dashboard)
  })
})
