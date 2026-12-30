import type { Project } from "@acme/shared"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import {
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
import { projectKeys } from "@/features/projects/hooks/use-projects"
import { SessionProvider } from "@/hooks/use-session"

/**
 * Scope 08's "Command palette and keyboard navigation" row, through the
 * shell's own container: matches appear as the reader types, with no
 * request; the Workspace's Projects are read once when it opens, unless the
 * cache holds them; a pasted `proj_` id navigates; recent picks come first;
 * the in-shell 404 opens it; and every shortcut yields to typing,
 * composition and an open overlay.
 */

const router = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}))
const theme = vi.hoisted(() => ({ setTheme: vi.fn() }))
const client = vi.hoisted(() => ({
  api: vi.fn(),
  apiData: vi.fn(),
  apiPage: vi.fn(),
  apiAll: vi.fn(),
}))

vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/dashboard",
}))
vi.mock("next-themes", () => ({
  useTheme: () => ({
    theme: "system",
    resolvedTheme: "light",
    setTheme: theme.setTheme,
  }),
}))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  ...client,
}))

const { ShellCommands } = await import("./command-palette")
const { default: AppNotFound } = await import("@/app/(app)/not-found")

const PROJECT_ID = "proj_01j9xk3m4np6q7r8s9t0v1w2x3"
const projects: Partial<Project>[] = [
  { id: PROJECT_ID, name: "Checkout revamp" },
]

let fetchSpy: ReturnType<typeof vi.spyOn>

beforeAll(() => {
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.getAnimations = vi.fn(() => [])
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
})

beforeEach(() => {
  for (const spy of [
    router.push,
    router.refresh,
    theme.setTheme,
    ...Object.values(client),
  ])
    spy.mockReset()
  client.apiData.mockResolvedValue(sessionFixture.preferences)
  client.apiPage.mockResolvedValue({
    data: [],
    next_cursor: null,
    has_more: false,
  })
  fetchSpy = vi.spyOn(globalThis, "fetch")
  localStorage.clear()
})

afterEach(() => {
  fetchSpy.mockRestore()
})

function renderShell(
  children: ReactNode = <input aria-label="Notes" />,
  { cached = true }: { cached?: boolean } = {}
) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  // What the Projects page had loaded before the palette opened.
  if (cached)
    queryClient.setQueryData(projectKeys.list(ADA_WORKSPACE_ID), projects)
  return render(
    <QueryClientProvider client={queryClient}>
      <SessionProvider session={sessionFixture}>
        <ShellCommands>{children}</ShellCommands>
      </SessionProvider>
    </QueryClientProvider>
  )
}

function pressCommandK(target: Element | Window = window) {
  fireEvent.keyDown(target, { key: "k", metaKey: true })
}

function search(text: string) {
  fireEvent.change(screen.getByRole("combobox"), { target: { value: text } })
}

function noRequestSent() {
  for (const spy of Object.values(client)) expect(spy).not.toHaveBeenCalled()
  expect(fetchSpy).not.toHaveBeenCalled()
}

describe("the command palette", () => {
  it("opens with ⌘K and searches the envelope, the pages and the Projects, sending no request", async () => {
    renderShell()

    pressCommandK()
    const palette = await screen.findByRole("dialog", {
      name: "Command palette",
    })
    expect(within(palette).getByText("Go to")).toBeInTheDocument()

    search("check")
    expect(
      within(palette).getByRole("option", { name: /Checkout revamp/ })
    ).toBeInTheDocument()
    search("acme")
    expect(
      within(palette).getByRole("option", { name: /Switch to Acme/ })
    ).toBeInTheDocument()
    search("audit")
    expect(
      within(palette).getByRole("option", { name: /Audit log/ })
    ).toBeInTheDocument()

    noRequestSent()
  })

  it("reads the Workspace's Projects once it opens, when the shell has none", async () => {
    client.apiPage.mockResolvedValue({
      data: projects,
      next_cursor: null,
      has_more: false,
    })
    renderShell(undefined, { cached: false })
    expect(client.apiPage).not.toHaveBeenCalled()

    pressCommandK()
    await screen.findByRole("dialog", { name: "Command palette" })
    search("check")

    expect(
      await screen.findByRole("option", { name: /Checkout revamp/ })
    ).toBeInTheDocument()
    expect(client.apiPage).toHaveBeenCalledOnce()
    expect(client.apiPage).toHaveBeenCalledWith(
      `/workspaces/${ADA_WORKSPACE_ID}/projects`,
      expect.objectContaining({ limit: expect.any(Number) })
    )
  })

  it("asks in a few words, and says a search found nothing in two short lines", async () => {
    renderShell()
    pressCommandK()
    const palette = await screen.findByRole("dialog", {
      name: "Command palette",
    })
    expect(screen.getByRole("combobox")).toHaveAttribute(
      "placeholder",
      "Search or jump to…"
    )

    search("  zzqx ")

    const empty = await waitFor(() => {
      const found = palette.querySelector('[data-slot="command-empty"]')
      expect(found).not.toBeNull()
      return found!
    })
    expect(
      within(empty as HTMLElement).getByText("No results for “zzqx”")
    ).toBeInTheDocument()
    expect(
      within(empty as HTMLElement).getByText(
        "Try a name or paste a project id."
      )
    ).toBeInTheDocument()
    expect(palette).toHaveAccessibleDescription(
      /Find a page, project or action, or paste a project id/
    )
  })

  it("keeps its key hints for a keyboard, from 640 up", async () => {
    renderShell()
    pressCommandK()
    const palette = await screen.findByRole("dialog", {
      name: "Command palette",
    })

    const hints = within(palette).getByText("Esc to close").parentElement
    expect(hints).toHaveClass("hidden", "sm:flex")
  })

  it("emphasises the stretch of a label the query matched", async () => {
    renderShell()
    pressCommandK()
    await screen.findByRole("dialog", { name: "Command palette" })

    search("mem")
    const members = screen.getByRole("option", { name: /Members/ })
    expect(members.querySelector("mark")).toHaveTextContent("Mem")
  })

  it("navigates to a Project from its pasted proj_ id", async () => {
    renderShell()
    pressCommandK()
    await screen.findByRole("dialog", { name: "Command palette" })

    search(PROJECT_ID)
    fireEvent.click(
      screen.getByRole("option", { name: `Open the project ${PROJECT_ID}` })
    )

    expect(router.push).toHaveBeenCalledWith(`/projects/${PROJECT_ID}`)
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Command palette" })
      ).not.toBeInTheDocument()
    )
  })

  it("lists the last pick first the next time it opens", async () => {
    renderShell()
    pressCommandK()
    await screen.findByRole("dialog", { name: "Command palette" })
    fireEvent.click(screen.getByRole("option", { name: /Audit log/ }))
    expect(router.push).toHaveBeenCalledWith("/settings/audit-log")
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )

    pressCommandK()
    const palette = await screen.findByRole("dialog", {
      name: "Command palette",
    })
    const [first] = within(palette).getAllByRole("group")
    expect(first).toHaveAccessibleName("Recent")
    expect(within(first!).getByRole("option")).toHaveTextContent("Audit log")
  })

  it("toggles the theme and writes it to the account", async () => {
    renderShell()
    pressCommandK()
    await screen.findByRole("dialog", { name: "Command palette" })

    fireEvent.click(screen.getByRole("option", { name: /Toggle theme/ }))

    expect(theme.setTheme).toHaveBeenCalledWith("dark")
    await waitFor(() =>
      expect(client.apiData).toHaveBeenCalledWith("/auth/me/preferences", {
        method: "PATCH",
        body: { theme: "dark" },
      })
    )
  })

  it("opens the new-project dialog in place for a member and above", async () => {
    renderShell()
    pressCommandK()
    await screen.findByRole("dialog", { name: "Command palette" })

    fireEvent.click(screen.getByRole("option", { name: /New project/ }))

    expect(
      await screen.findByRole("dialog", { name: "New project" })
    ).toBeInTheDocument()
    expect(router.push).not.toHaveBeenCalled()
  })

  it("is what the in-shell 404 offers", async () => {
    renderShell(<AppNotFound />)

    fireEvent.click(screen.getByRole("button", { name: /Search/ }))

    expect(
      await screen.findByRole("dialog", { name: "Command palette" })
    ).toBeInTheDocument()
    noRequestSent()
  })

  // Each yield on its own, with nothing else on screen that would also hold
  // ⌘K back, so dropping any one of the checks fails its case.
  function paletteIsClosed() {
    expect(
      screen.queryByRole("dialog", { name: "Command palette" })
    ).not.toBeInTheDocument()
  }

  it("does not open over typing", () => {
    renderShell(<input aria-label="Notes" />)

    pressCommandK(screen.getByLabelText("Notes"))

    paletteIsClosed()
    // The same press off the field opens it: only the field held it back.
    pressCommandK(document.body)
    expect(
      screen.getByRole("dialog", { name: "Command palette" })
    ).toBeInTheDocument()
  })

  it("does not open mid-composition", () => {
    renderShell(<p>Nothing to type in</p>)

    fireEvent.keyDown(document.body, {
      key: "k",
      metaKey: true,
      isComposing: true,
    })
    paletteIsClosed()
    // An IME that reports the composition only as keyCode 229.
    fireEvent.keyDown(document.body, { key: "k", metaKey: true, keyCode: 229 })
    paletteIsClosed()
  })

  it("does not open over another open overlay", () => {
    renderShell(<div role="dialog" aria-label="Something else" />)

    pressCommandK(document.body)

    paletteIsClosed()
  })
})

describe("the keyboard shortcuts", () => {
  it("goes to a section with g then its key, and consumes a key that names none", () => {
    renderShell()

    for (const [key, path] of [
      ["p", "/projects"],
      ["a", "/ai"],
      ["c", "/chat"],
      ["s", "/settings"],
    ] as const) {
      fireEvent.keyDown(document.body, { key: "g" })
      fireEvent.keyDown(document.body, { key })
      expect(router.push).toHaveBeenCalledWith(path)
      router.push.mockReset()
    }
    fireEvent.keyDown(document.body, { key: "g" })
    // `fireEvent` answers false when the event's default was prevented.
    expect(fireEvent.keyDown(document.body, { key: "x" })).toBe(false)
    expect(router.push).not.toHaveBeenCalled()
    // `g d` is the dashboard, never the theme as well.
    fireEvent.keyDown(document.body, { key: "g" })
    fireEvent.keyDown(document.body, { key: "d" })
    expect(router.push).toHaveBeenCalledWith("/dashboard")
    expect(theme.setTheme).not.toHaveBeenCalled()
  })

  it("toggles the theme with D", async () => {
    renderShell()

    fireEvent.keyDown(document.body, { key: "D", shiftKey: true })

    expect(theme.setTheme).toHaveBeenCalledWith("dark")
    await waitFor(() => expect(client.apiData).toHaveBeenCalled())
  })

  it("yields to typing, composition and an open overlay", () => {
    renderShell(<input aria-label="Notes" />)
    const notes = screen.getByLabelText("Notes")

    fireEvent.keyDown(notes, { key: "g" })
    fireEvent.keyDown(notes, { key: "p" })
    fireEvent.keyDown(notes, { key: "d" })
    fireEvent.keyDown(document.body, { key: "d", isComposing: true })
    expect(router.push).not.toHaveBeenCalled()
    expect(theme.setTheme).not.toHaveBeenCalled()
  })

  it("waits while a dialog is open", async () => {
    renderShell()
    pressCommandK()
    await screen.findByRole("dialog", { name: "Command palette" })

    fireEvent.keyDown(document.body, { key: "g" })
    fireEvent.keyDown(document.body, { key: "p" })
    fireEvent.keyDown(document.body, { key: "d" })

    expect(router.push).not.toHaveBeenCalled()
    expect(theme.setTheme).not.toHaveBeenCalled()
  })

  it("opens the shortcut sheet with ?, listing every chord", async () => {
    renderShell()

    fireEvent.keyDown(document.body, { key: "?", shiftKey: true })

    const sheet = await screen.findByRole("dialog", {
      name: "Keyboard shortcuts",
    })
    for (const label of ["Dashboard", "Projects", "AI", "Chat", "Settings"]) {
      expect(within(sheet).getByText(label)).toBeInTheDocument()
    }
  })
})
