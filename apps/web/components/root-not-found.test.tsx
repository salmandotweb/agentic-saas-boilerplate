import { render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import NotFound from "@/app/not-found"
import MarketingLayout from "@/app/(marketing)/layout"
import { LEGAL_PAGES, legalLink } from "@/features/legal/content"

import { MarketingFrame } from "./marketing-frame"
import { RootNotFound } from "./root-not-found"

// The 404 and the layout read the published legal pages for the footer.
vi.mock("server-only", () => ({}))

describe("RootNotFound", () => {
  it("keeps the site's header and footer around a page that is not there", () => {
    render(<NotFound />)

    // The header's way home and the footer's links are still on screen.
    const header = screen.getByRole("banner")
    expect(
      within(header).getByRole("link", { name: "Sign in" })
    ).toBeInTheDocument()
    expect(screen.getByRole("contentinfo")).toBeInTheDocument()

    // The 404 is the page: its heading is the `h1`, in the `main` landmark.
    const main = screen.getByRole("main")
    expect(main).toHaveAttribute("id", "main")
    expect(
      within(main).getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeInTheDocument()
    expect(
      within(main).getByRole("link", { name: "Browse the docs" })
    ).toHaveAttribute("href", "/docs")
    expect(
      within(main).getByRole("link", { name: "Back to home" })
    ).toHaveAttribute("href", "/")
    expect(
      screen.getByRole("link", { name: "Skip to content" })
    ).toHaveAttribute("href", "#main")
  })

  it("is a block with no landmark or skip link of its own inside another page", () => {
    const { container } = render(<RootNotFound as="div" legalLinks={[]} />)

    expect(container.querySelector("main")).toBeNull()
    expect(container.querySelector("#main")).toBeNull()
    expect(screen.queryByRole("link", { name: "Skip to content" })).toBeNull()
    expect(
      screen.getByRole("heading", { level: 1, name: "Page not found" })
    ).toBeInTheDocument()
  })
})

describe("MarketingFrame", () => {
  it("is what the public site's layout draws around its pages", () => {
    const { container } = render(
      <MarketingLayout>
        <p>The page</p>
      </MarketingLayout>
    )

    expect(
      container.querySelector('[data-slot="marketing-frame"]')
    ).not.toBeNull()
    expect(screen.getByRole("banner")).toBeInTheDocument()
    expect(screen.getByRole("main")).toHaveTextContent("The page")
    expect(screen.getByRole("contentinfo")).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Skip to content" })
    ).toHaveAttribute("href", "#main")
  })

  it("passes a class to its frame, as the gallery sizes a specimen", () => {
    const { container } = render(
      <MarketingFrame as="div" className="min-h-0" legalLinks={[]}>
        <p>The page</p>
      </MarketingFrame>
    )
    expect(container.firstElementChild).toHaveClass("min-h-0")
  })

  it("hands the legal pages it is given to the footer, and no others", () => {
    const [terms] = LEGAL_PAGES.map(legalLink)
    render(
      <MarketingFrame legalLinks={[terms!]}>
        <p>The page</p>
      </MarketingFrame>
    )

    const legal = within(screen.getByRole("contentinfo")).getByRole(
      "navigation",
      { name: "Legal" }
    )
    expect(within(legal).getAllByRole("link")).toHaveLength(1)
    expect(
      within(legal).getByRole("link", { name: terms!.label })
    ).toHaveAttribute("href", terms!.href)
  })
})
