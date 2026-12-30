import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { UserMenu, type UserMenuUser } from "./user-menu"

const user: UserMenuUser = {
  name: "Ada Okafor",
  email: "ada@example.com",
  avatarUrl: null,
  role: "owner",
}

describe("UserMenu", () => {
  it("shows the initials, the name and the role in the active workspace", () => {
    render(<UserMenu user={user} onSignOut={vi.fn()} />)

    const chip = screen.getByRole("button", { name: "Account menu" })
    expect(within(chip).getByText("AO")).toBeInTheDocument()
    expect(within(chip).getByText("Ada Okafor")).toBeInTheDocument()
    expect(within(chip).getByText("Owner")).toBeInTheDocument()
  })

  it("signs out from the menu", async () => {
    const onSignOut = vi.fn()
    render(<UserMenu user={user} onSignOut={onSignOut} />)

    fireEvent.click(screen.getByRole("button", { name: "Account menu" }))
    const menu = await screen.findByRole("menu")
    expect(within(menu).getByText("ada@example.com")).toBeInTheDocument()

    fireEvent.click(within(menu).getByRole("menuitem", { name: "Sign out" }))
    expect(onSignOut).toHaveBeenCalledOnce()
  })

  it("opens the account's own pages", async () => {
    render(<UserMenu user={user} onSignOut={vi.fn()} />)

    fireEvent.click(screen.getByRole("button", { name: "Account menu" }))
    const menu = await screen.findByRole("menu")
    expect(
      within(menu).getByRole("menuitem", { name: "Account" })
    ).toHaveAttribute("href", "/account")
  })

  it("offers the docs and an email to support, with sign out last", async () => {
    render(<UserMenu user={user} onSignOut={vi.fn()} />)

    fireEvent.click(screen.getByRole("button", { name: "Account menu" }))
    const menu = await screen.findByRole("menu")
    expect(
      within(menu).getByRole("menuitem", { name: "Help" })
    ).toHaveAttribute("href", "/docs")
    expect(
      within(menu).getByRole("menuitem", { name: "Contact support" })
    ).toHaveAttribute("href", "mailto:support@acme.test")
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent)
    ).toEqual(["Account", "Help", "Contact support", "Sign out"])
  })

  it("holds the item while signing out", async () => {
    render(<UserMenu user={user} signingOut onSignOut={vi.fn()} />)

    fireEvent.click(screen.getByRole("button", { name: "Account menu" }))
    const item = await screen.findByRole("menuitem", { name: "Signing out…" })
    expect(item).toHaveAttribute("aria-disabled", "true")
  })

  it("is the avatar alone in the collapsed rail's compact form, with the same menu", async () => {
    const onSignOut = vi.fn()
    render(<UserMenu user={user} variant="compact" onSignOut={onSignOut} />)

    const trigger = screen.getByRole("button", { name: "Account menu" })
    expect(within(trigger).getByText("AO")).toBeInTheDocument()
    expect(within(trigger).queryByText("Ada Okafor")).not.toBeInTheDocument()

    fireEvent.click(trigger)
    const menu = await screen.findByRole("menu")
    expect(within(menu).getByText("Ada Okafor")).toBeInTheDocument()
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Sign out" }))
    expect(onSignOut).toHaveBeenCalledOnce()
  })

  it("says so for a User in no workspace", () => {
    render(<UserMenu user={{ ...user, role: null }} onSignOut={vi.fn()} />)

    expect(screen.getByText("No workspace")).toBeInTheDocument()
  })
})
