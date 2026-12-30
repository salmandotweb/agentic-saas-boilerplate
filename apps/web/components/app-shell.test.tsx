import type { Project, SessionEnvelope } from "@acme/shared"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react"
import type { ReactNode } from "react"
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"

import { ADA_WORKSPACE_ID, sessionFixture } from "@/features/auth/fixtures"
import { SessionProvider } from "@/hooks/use-session"
import { ApiError } from "@/lib/api"

/**
 * The shell's containers: what a visitor is told when sign-out fails, and
 * scope 08's "Rail, collapse, persistence" row — the rail opens as
 * `sidebar_collapsed` says, a toggle writes it, and below 768 the top bar's
 * menu button opens the rail as a `Sheet` with the user chip in it — the
 * switcher's switch in flight, the top bar's New project, and Create
 * workspace. The API is stubbed at `lib/api.ts`, the toast at `sonner`, the
 * page load at `window.location` and the width at `matchMedia`.
 */

const api = vi.hoisted(() => vi.fn())
const apiData = vi.hoisted(() => vi.fn())
const apiPage = vi.hoisted(() => vi.fn())
const apiAll = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ error: vi.fn() }))
const location = { assign: vi.fn(), pathname: "/dashboard", search: "" }
const viewport = vi.hoisted(() => ({ narrow: false }))
const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}))
const route = vi.hoisted(() => ({ pathname: "/dashboard" }))

vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useRouter: () => router,
}))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  api,
  apiData,
  apiPage,
  apiAll,
}))
vi.mock("sonner", () => ({ toast }))

const { ShellFrame, ShellUserMenu } = await import("./app-shell")

beforeAll(() => {
  Element.prototype.getAnimations = vi.fn(() => [])
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
})

function withSession(session: SessionEnvelope) {
  return function Wrapper({ children }: { children: ReactNode }) {
    const queryClient = new QueryClient({
      defaultOptions: {
        queries: { retry: false },
        mutations: { retry: false },
      },
    })
    return (
      <QueryClientProvider client={queryClient}>
        <SessionProvider session={session}>{children}</SessionProvider>
      </QueryClientProvider>
    )
  }
}

const Wrapper = withSession(sessionFixture)

async function signOutFrom(variant: "chip" | "compact") {
  render(<ShellUserMenu variant={variant} />, { wrapper: Wrapper })
  fireEvent.click(screen.getByRole("button", { name: "Account menu" }))
  fireEvent.click(await screen.findByRole("menuitem", { name: "Sign out" }))
}

beforeEach(() => {
  api.mockReset()
  apiData.mockReset()
  apiData.mockResolvedValue(sessionFixture.preferences)
  apiPage.mockReset()
  apiAll.mockReset()
  apiPage.mockResolvedValue({ data: [], next_cursor: null, has_more: false })
  toast.error.mockReset()
  router.push.mockReset()
  router.replace.mockReset()
  router.refresh.mockReset()
  route.pathname = "/dashboard"
  location.assign.mockReset()
  vi.stubGlobal("location", location)
  viewport.narrow = false
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: viewport.narrow,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("ShellUserMenu", () => {
  it.each(["chip", "compact"] as const)(
    "says a failed sign-out left the %s menu's User signed in",
    async (variant) => {
      api.mockRejectedValue(
        new ApiError(500, "internal", "Something went wrong on our side.")
      )

      await signOutFrom(variant)

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "Sign-out failed. You are still signed in.",
          { description: "Something went wrong on our side." }
        )
      )
      expect(location.assign).not.toHaveBeenCalled()
    }
  )

  it("leaves for sign-in once the session has ended", async () => {
    api.mockResolvedValue(undefined)

    await signOutFrom("compact")

    await waitFor(() =>
      expect(location.assign).toHaveBeenCalledWith("/sign-in")
    )
    expect(toast.error).not.toHaveBeenCalled()
  })
})

function renderFrame(
  collapsed: boolean,
  session: SessionEnvelope = sessionFixture
) {
  return render(
    <ShellFrame>
      <p>The page</p>
    </ShellFrame>,
    {
      wrapper: withSession({
        ...session,
        preferences: { ...session.preferences, sidebar_collapsed: collapsed },
      }),
    }
  )
}

describe("ShellFrame: the rail, collapsed and kept", () => {
  it("opens the rail as the account left it, icons only when collapsed", () => {
    const { unmount } = renderFrame(true)
    const rail = screen.getByRole("complementary", { name: "Primary" })
    expect(rail).toHaveAttribute("data-collapsed", "true")
    // Each icon is still named.
    expect(
      within(rail).getByRole("link", { name: "Projects" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Expand sidebar" })
    ).toBeInTheDocument()
    unmount()

    renderFrame(false)
    expect(
      screen.getByRole("complementary", { name: "Primary" })
    ).not.toHaveAttribute("data-collapsed")
  })

  it("writes sidebar_collapsed as the rail collapses and opens again", async () => {
    renderFrame(false)

    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }))

    expect(
      screen.getByRole("complementary", { name: "Primary" })
    ).toHaveAttribute("data-collapsed", "true")
    await waitFor(() =>
      expect(apiData).toHaveBeenCalledWith("/auth/me/preferences", {
        method: "PATCH",
        body: { sidebar_collapsed: true },
      })
    )

    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }))
    await waitFor(() =>
      expect(apiData).toHaveBeenLastCalledWith("/auth/me/preferences", {
        method: "PATCH",
        body: { sidebar_collapsed: false },
      })
    )
  })

  it("keeps the rail where it is and says so when the write fails", async () => {
    apiData.mockRejectedValue(
      new ApiError(500, "internal", "Something went wrong on our side.")
    )
    renderFrame(false)

    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }))

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "The sidebar setting was not saved to your account.",
        { description: "Something went wrong on our side." }
      )
    )
    expect(
      screen.getByRole("complementary", { name: "Primary" })
    ).toHaveAttribute("data-collapsed", "true")
  })

  it("opens the rail as a sheet below 768, with the account menu in it", async () => {
    viewport.narrow = true
    // Collapsed on a wide screen: the sheet is the whole rail regardless.
    renderFrame(true)

    fireEvent.click(screen.getByRole("button", { name: "Open navigation" }))

    const sheet = await screen.findByRole("dialog", { name: "Navigation" })
    expect(sheet).toHaveAccessibleDescription(
      "Sections, settings and your account."
    )
    const rail = within(sheet).getByRole("complementary", { name: "Primary" })
    expect(rail).not.toHaveAttribute("data-collapsed")
    expect(
      within(rail).getByRole("button", { name: "Account menu" })
    ).toBeInTheDocument()

    // Following a link closes it. (jsdom cannot load the page it names.)
    const stay = (event: Event) => event.preventDefault()
    document.addEventListener("click", stay)
    fireEvent.click(within(rail).getByRole("link", { name: "Projects" }))
    document.removeEventListener("click", stay)
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Navigation" })
      ).not.toBeInTheDocument()
    )
  })

  it("puts the page in the shell's one <main>, after a skip link to it", () => {
    renderFrame(false)

    expect(screen.getByRole("main")).toHaveTextContent("The page")
    expect(screen.getByRole("main")).toHaveAttribute("id", "main")
    expect(
      screen.getByRole("link", { name: "Skip to content" })
    ).toHaveAttribute("href", "#main")
  })
})

describe("ShellFrame: a switch in flight", () => {
  function trigger() {
    return screen.getByRole("button", { name: "Switch workspace" })
  }

  async function chooseAcme() {
    fireEvent.click(trigger())
    fireEvent.click(await screen.findByRole("menuitem", { name: /Acme/ }))
  }

  it("names the Workspace chosen while the switch lands", async () => {
    let save: (value: unknown) => void = () => {}
    apiData.mockReturnValue(new Promise((resolve) => (save = resolve)))
    renderFrame(false)

    await chooseAcme()

    // The label is the confirmation (no toast): it is already the choice.
    await waitFor(() => expect(trigger()).toHaveAttribute("aria-busy", "true"))
    expect(within(trigger()).getByText("Acme")).toBeInTheDocument()

    await act(async () => save(sessionFixture.preferences))
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/dashboard"))
  })

  it("names the Workspace it stayed in when the switch fails", async () => {
    apiData.mockRejectedValue(
      new ApiError(500, "internal", "Something went wrong on our side.")
    )
    renderFrame(false)

    await chooseAcme()

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "The workspace was not switched.",
        { description: "Something went wrong on our side." }
      )
    )
    expect(trigger()).toHaveAttribute("aria-busy", "false")
    expect(within(trigger()).getByText("Ada's workspace")).toBeInTheDocument()
  })
})

describe("ShellFrame: New project, the top bar's one highlighted action", () => {
  const billing: Project = {
    id: "proj_01j9xk3m4np6q7r8s9t0v1w2x9",
    workspace_id: ADA_WORKSPACE_ID,
    name: "Billing",
    slug: "billing",
    description: null,
    state: "active",
    created_by: sessionFixture.user.id,
    archived_at: null,
    created_at: "2026-09-25T08:00:00.000Z",
    updated_at: "2026-09-25T08:00:00.000Z",
  }
  const projectsPath = `/workspaces/${ADA_WORKSPACE_ID}/projects`

  function topbar() {
    return screen.getByRole("banner")
  }

  it("is offered to a member and above, highlighted, and to no viewer", () => {
    const { unmount } = renderFrame(false)
    const create = within(topbar()).getByRole("button", {
      name: "New project",
    })
    expect(create).toHaveAttribute("data-variant", "highlight")
    // The one highlight control on the screen.
    expect(
      document.querySelectorAll('[data-variant="highlight"]')
    ).toHaveLength(1)
    unmount()

    const viewer: SessionEnvelope = {
      ...sessionFixture,
      workspaces: sessionFixture.workspaces.map((workspace) => ({
        ...workspace,
        role: "viewer",
      })),
    }
    renderFrame(false, viewer)
    expect(
      within(topbar()).queryByRole("button", { name: "New project" })
    ).not.toBeInTheDocument()
  })

  it("creates the Project with an Idempotency-Key and opens its overview", async () => {
    apiData.mockImplementation(
      async (path: string, init?: { method?: string }) =>
        path === projectsPath && init?.method === "POST"
          ? billing
          : sessionFixture.preferences
    )
    apiPage.mockResolvedValue({ data: [], next_cursor: null, has_more: false })
    renderFrame(false)

    fireEvent.click(
      within(topbar()).getByRole("button", { name: "New project" })
    )
    const dialog = await screen.findByRole("dialog", { name: "New project" })
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: "Billing" },
    })
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create project" })
    )

    await waitFor(() =>
      expect(router.push).toHaveBeenCalledWith(`/projects/${billing.id}`)
    )
    expect(apiData).toHaveBeenCalledWith(projectsPath, {
      method: "POST",
      body: expect.objectContaining({ name: "Billing" }),
      // A retry of the same create is answered, never made twice (scope 10).
      headers: { "Idempotency-Key": expect.stringMatching(/^[0-9a-f]{32}$/) },
    })
  })
})

describe("ShellFrame: Create workspace", () => {
  const created = {
    id: "ws_01j9xk3m4np6q7r8s9t0v1w2z9",
    name: "Acme Labs",
    slug: "acme-labs",
    plan: "free",
    owner_id: sessionFixture.user.id,
    created_at: "2026-09-25T08:00:00.000Z",
    updated_at: "2026-09-25T08:00:00.000Z",
  }

  async function createFromSwitcher(name: string) {
    renderFrame(false)
    fireEvent.click(screen.getByRole("button", { name: "Switch workspace" }))
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Create workspace" })
    )
    const dialog = await screen.findByRole("dialog", {
      name: "Create workspace",
    })
    fireEvent.change(within(dialog).getByLabelText("Name"), {
      target: { value: name },
    })
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Create workspace" })
    )
    return dialog
  }

  it("creates the Workspace, then switches to it and lands on its dashboard", async () => {
    apiData.mockImplementation(async (path: string) =>
      path === "/workspaces" ? created : sessionFixture.preferences
    )

    await createFromSwitcher("Acme Labs")

    await waitFor(() =>
      expect(apiData).toHaveBeenCalledWith("/auth/me/preferences", {
        method: "PATCH",
        body: { last_workspace_id: created.id },
      })
    )
    expect(apiData).toHaveBeenCalledWith("/workspaces", {
      method: "POST",
      body: { name: "Acme Labs" },
    })
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/dashboard"))
    expect(router.refresh).toHaveBeenCalled()
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Create workspace" })
      ).not.toBeInTheDocument()
    )
  })

  it("keeps a refusal in the dialog and switches nowhere", async () => {
    const refusal =
      "You already own 10 workspaces. Delete one, or transfer it to another member, before creating another."
    apiData.mockImplementation(async (path: string) => {
      if (path === "/workspaces") throw new ApiError(409, "conflict", refusal)
      return sessionFixture.preferences
    })

    const dialog = await createFromSwitcher("One too many")

    expect(await within(dialog).findByRole("alert")).toHaveTextContent(refusal)
    expect(within(dialog).getByLabelText("Slug")).not.toHaveAttribute(
      "aria-invalid"
    )
    expect(apiData).not.toHaveBeenCalledWith(
      "/auth/me/preferences",
      expect.anything()
    )
    expect(router.push).not.toHaveBeenCalled()
  })
})
