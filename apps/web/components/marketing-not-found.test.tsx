import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import MarketingNotFoundPage from "@/app/(marketing)/not-found"

import { MarketingNotFound } from "./marketing-not-found"

describe("MarketingNotFound", () => {
  it("says the page is not there, as the page's one heading, with two ways on", () => {
    render(<MarketingNotFound />)

    expect(
      screen.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("The link may be wrong, or the page was moved.")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Browse the docs" })
    ).toHaveAttribute("href", "/docs")
    expect(screen.getByRole("link", { name: "Back to home" })).toHaveAttribute(
      "href",
      "/"
    )
  })

  it("leaves the `main` landmark to the site's layout, which stays on screen", () => {
    const { container } = render(<MarketingNotFound />)
    expect(container.querySelector("main")).toBeNull()
  })

  it("is what the public site's not-found boundary draws", () => {
    const { container } = render(<MarketingNotFoundPage />)
    expect(
      container.querySelector('[data-slot="marketing-not-found"]')
    ).not.toBeNull()
  })
})
