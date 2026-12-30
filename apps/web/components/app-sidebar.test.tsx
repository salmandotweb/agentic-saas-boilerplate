import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { AppSidebar } from "./app-sidebar"

const route = vi.hoisted(() => ({ pathname: "/dashboard" }))
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }))

beforeEach(() => {
  route.pathname = "/dashboard"
})

function renderSidebar(props: Partial<Parameters<typeof AppSidebar>[0]> = {}) {
  return render(
    <AppSidebar
      userMenu={<button type="button">Account menu</button>}
      {...props}
    />
  )
}

describe("AppSidebar", () => {
  it("links every section and Settings, pinned last", () => {
    renderSidebar()

    const links = screen
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")])
    expect(links).toEqual([
      // The brand, home to the dashboard.
      [expect.any(String), "/dashboard"],
      ["Dashboard", "/dashboard"],
      ["Projects", "/projects"],
      ["AI", "/ai"],
      ["Chat", "/chat"],
      ["Settings", "/settings"],
    ])
  })

  it("marks the active section, nested routes included", () => {
    route.pathname = "/projects/proj_1/settings"
    renderSidebar()

    expect(screen.getByRole("link", { name: "Projects" })).toHaveAttribute(
      "aria-current",
      "page"
    )
    expect(screen.getByRole("link", { name: "Dashboard" })).not.toHaveAttribute(
      "aria-current"
    )
  })

  it("carries the user chip it is given", () => {
    renderSidebar()

    expect(
      screen.getByRole("button", { name: "Account menu" })
    ).toBeInTheDocument()
  })

  it("tells the sheet a link was followed, so it can close", () => {
    const onNavigate = vi.fn()
    renderSidebar({ onNavigate })

    screen.getByRole("link", { name: "Projects" }).click()
    expect(onNavigate).toHaveBeenCalledOnce()
  })
})

describe("AppSidebar collapsed (user_preferences.sidebar_collapsed)", () => {
  it("keeps every item as an icon a screen reader can still name", () => {
    const { container } = renderSidebar({ collapsed: true })

    expect(container.querySelector("aside")).toHaveAttribute(
      "data-collapsed",
      "true"
    )
    for (const label of ["Dashboard", "Projects", "AI", "Chat", "Settings"]) {
      expect(screen.getByRole("link", { name: label })).toBeInTheDocument()
    }
  })

  it("still carries the account menu and marks the active surface", () => {
    renderSidebar({ collapsed: true })

    expect(
      screen.getByRole("button", { name: "Account menu" })
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Dashboard" })).toHaveAttribute(
      "aria-current",
      "page"
    )
  })
})
