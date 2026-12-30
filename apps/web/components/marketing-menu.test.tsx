import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { header } from "@/features/marketing/content"
import { AUTH_ROUTES, MARKETING_ROUTES } from "@/lib/routes"

import { MarketingMenu } from "./marketing-menu"

describe("the public mobile menu", () => {
  it("opens the header's links, sign-in included, and closes on navigation", async () => {
    render(<MarketingMenu />)
    fireEvent.click(screen.getByRole("button", { name: "Open menu" }))
    const menu = await screen.findByRole("dialog", { name: header.menuTitle })
    expect(menu).toBeInTheDocument()

    const links = screen
      .getAllByRole("link")
      .map((link) => [link.textContent, link.getAttribute("href")])
    expect(links).toEqual([
      ...header.nav.map((item) => [item.label, item.href]),
      [header.signIn.label, AUTH_ROUTES.signIn],
    ])
    expect(screen.getByRole("link", { name: "Pricing" })).toHaveAttribute(
      "href",
      MARKETING_ROUTES.pricing
    )

    const docs = screen.getByRole("link", { name: "Docs" })
    expect(docs).toHaveAttribute("href", MARKETING_ROUTES.docs)
    fireEvent.click(docs)
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    )
  })
})
