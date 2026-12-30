import { SUPPORT_EMAIL } from "@acme/shared/constants/app"
import { render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { LEGAL_PAGES, legalLink } from "@/features/legal/content"
import { footer } from "@/features/marketing/content"
import { isRealPage } from "@/features/marketing/links"
import { LEGAL_ROUTES } from "@/lib/routes"

import { MarketingFooter } from "./marketing-footer"

/** What the site's layout hands down once both legal pages are published. */
const LEGAL_LINKS = LEGAL_PAGES.map(legalLink)

describe("MarketingFooter", () => {
  it("links the published legal pages beside the copyright", () => {
    render(<MarketingFooter legalLinks={LEGAL_LINKS} />)

    const legal = screen.getByRole("navigation", { name: "Legal" })
    const links = within(legal).getAllByRole("link")
    expect(links.map((link) => link.textContent)).toEqual([
      "Terms of Service",
      "Privacy Policy",
    ])
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      LEGAL_ROUTES.terms,
      LEGAL_ROUTES.privacy,
    ])
    expect(legal.parentElement).toHaveTextContent(
      `© ${new Date().getFullYear()}`
    )
  })

  it("links only the page that is published when the other is a draft", () => {
    render(<MarketingFooter legalLinks={LEGAL_LINKS.slice(1)} />)

    const legal = screen.getByRole("navigation", { name: "Legal" })
    expect(within(legal).getAllByRole("link")).toHaveLength(1)
    expect(
      within(legal).getByRole("link", { name: "Privacy Policy" })
    ).toHaveAttribute("href", LEGAL_ROUTES.privacy)
    expect(
      screen.queryByRole("link", { name: "Terms of Service" })
    ).not.toBeInTheDocument()
  })

  it("has no legal nav while no page is published: the bar is the copyright and support", () => {
    const { container } = render(<MarketingFooter legalLinks={[]} />)

    expect(
      screen.queryByRole("navigation", { name: "Legal" })
    ).not.toBeInTheDocument()
    for (const path of Object.values(LEGAL_ROUTES)) {
      expect(container.querySelector(`a[href="${path}"]`)).toBeNull()
    }
    // The bar as it was before the legal pages: two children, nothing
    // wrapped around the copyright and no empty list beside it.
    const support = screen.getByRole("link", { name: SUPPORT_EMAIL })
    const bar = support.parentElement!
    expect([...bar.children].map((child) => child.tagName)).toEqual(["P", "A"])
    expect(bar.firstElementChild).toHaveTextContent(
      `© ${new Date().getFullYear()}`
    )
    expect(container.querySelector("ul:empty")).toBeNull()
  })

  it.each([
    ["with the legal pages", LEGAL_LINKS],
    ["without them", []],
  ])("keeps its columns and the way to reach support, %s", (_how, links) => {
    render(<MarketingFooter legalLinks={links} />)

    for (const column of footer.columns) {
      expect(
        screen.getByRole("navigation", { name: column.title })
      ).toBeInTheDocument()
    }
    expect(screen.getByRole("link", { name: SUPPORT_EMAIL })).toHaveAttribute(
      "href",
      `mailto:${SUPPORT_EMAIL}`
    )
  })

  it("sends every link to a real page", () => {
    const { container } = render(<MarketingFooter legalLinks={LEGAL_LINKS} />)

    for (const link of container.querySelectorAll("a[href]")) {
      const href = link.getAttribute("href")!
      expect(isRealPage(href), href).toBe(true)
    }
  })
})
