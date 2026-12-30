import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

import { AppTopbar } from "./app-topbar"

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }))

beforeAll(() => {
  // jsdom has none of these; the popover asks.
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

afterEach(() => {
  vi.restoreAllMocks()
})

function renderTopbar(
  overrides: Partial<Parameters<typeof AppTopbar>[0]> = {}
) {
  const props = {
    switcher: <span>Acme</span>,
    onSearch: vi.fn(),
    onToggleTheme: vi.fn(),
    onRailToggle: vi.fn(),
    onOpenNavigation: vi.fn(),
    ...overrides,
  }
  const view = render(<AppTopbar {...props} />)
  return { ...view, props }
}

describe("AppTopbar", () => {
  it("carries the switcher it is given, and no navigation of its own", () => {
    renderTopbar()

    expect(screen.getByText("Acme")).toBeInTheDocument()
    // The sidebar holds the sections and a page its own tabs: the bar
    // repeats neither, and has no breadcrumb.
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument()
  })

  it("lays itself out by its own width, so the switcher always shows", () => {
    const { container } = renderTopbar()

    // A container query: the sidebar beside the bar is 240px open and 56px
    // collapsed, so the window's width does not say how much room it has.
    expect(container.querySelector("header")).toHaveClass("@container")
    // The location takes what is left, up to 240px, and truncates.
    const location = container.querySelector('[data-slot="topbar-location"]')
    expect(location).toHaveClass("min-w-0", "max-w-60")
  })

  it("puts the primary action it is given last on the row, and nothing when it has none", () => {
    const { container, rerender, props } = renderTopbar({
      primaryAction: <button type="button">New project</button>,
    })

    const actions = container.querySelector("header > div:last-child")
    expect(actions?.lastElementChild).toHaveTextContent("New project")

    rerender(<AppTopbar {...props} primaryAction={null} />)
    expect(screen.queryByText("New project")).not.toBeInTheDocument()
  })

  it("collapses the sidebar from 768 up, and says which way it goes", () => {
    const { props, rerender } = renderTopbar()

    const collapse = screen.getByRole("button", { name: "Collapse sidebar" })
    expect(collapse).toHaveClass("hidden", "md:inline-flex")
    // Named by the design system's tooltip, not the browser's.
    expect(collapse).not.toHaveAttribute("title")
    fireEvent.click(collapse)
    expect(props.onRailToggle).toHaveBeenCalledOnce()

    rerender(<AppTopbar {...props} railCollapsed />)
    expect(
      screen.getByRole("button", { name: "Expand sidebar" })
    ).toBeInTheDocument()
  })

  it("opens the sidebar as a sheet below 768, where the sidebar is hidden", () => {
    const { props } = renderTopbar()

    const menu = screen.getByRole("button", { name: "Open navigation" })
    expect(menu).toHaveClass("md:hidden")
    fireEvent.click(menu)
    expect(props.onOpenNavigation).toHaveBeenCalledOnce()
    // The sheet carries the user chip and sign-out (`app-shell.test.tsx`):
    // the top bar has no account menu of its own.
    expect(
      screen.queryByRole("button", { name: "Account menu" })
    ).not.toBeInTheDocument()
  })

  it("opens the palette from search at every width, and toggles the theme", () => {
    const { props } = renderTopbar()

    fireEvent.click(screen.getByRole("button", { name: /^Search…/ }))
    fireEvent.click(screen.getByRole("button", { name: "Search" }))
    expect(props.onSearch).toHaveBeenCalledTimes(2)

    fireEvent.click(screen.getByRole("button", { name: "Toggle theme" }))
    expect(props.onToggleTheme).toHaveBeenCalledOnce()
  })

  it("shows Ctrl K off a Mac, and ⌘K on one", () => {
    const { unmount } = renderTopbar()
    expect(screen.getByRole("button", { name: /^Search…/ })).toHaveTextContent(
      "Ctrl K"
    )
    unmount()

    vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel")
    renderTopbar()
    expect(screen.getByRole("button", { name: /^Search…/ })).toHaveTextContent(
      "⌘K"
    )
  })
})
