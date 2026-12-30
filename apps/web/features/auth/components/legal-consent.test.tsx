import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { LEGAL_PAGES, legalLink } from "@/features/legal/content"
import { LEGAL_ROUTES } from "@/lib/routes"

import { LegalConsent } from "./legal-consent"

const [TERMS, PRIVACY] = LEGAL_PAGES.map(legalLink)

describe("LegalConsent", () => {
  it("names both pages when both are published, each linked in a new tab", () => {
    const { container } = render(<LegalConsent links={[TERMS!, PRIVACY!]} />)

    expect(container.textContent).toBe(
      "By continuing, you agree to the Terms of Service and Privacy Policy."
    )
    const terms = screen.getByRole("link", { name: "Terms of Service" })
    const privacy = screen.getByRole("link", { name: "Privacy Policy" })
    expect(terms).toHaveAttribute("href", LEGAL_ROUTES.terms)
    expect(privacy).toHaveAttribute("href", LEGAL_ROUTES.privacy)
    // A new tab, so what the reader has typed is still in the form.
    expect(terms).toHaveAttribute("target", "_blank")
    expect(privacy).toHaveAttribute("target", "_blank")
    expect(screen.getAllByRole("link")).toHaveLength(2)
  })

  it.each([
    [TERMS!, "By continuing, you agree to the Terms of Service."],
    [PRIVACY!, "By continuing, you agree to the Privacy Policy."],
  ])("names only $label when it alone is published", (link, sentence) => {
    const { container } = render(<LegalConsent links={[link]} />)

    expect(container.textContent).toBe(sentence)
    expect(screen.getAllByRole("link")).toHaveLength(1)
    expect(screen.getByRole("link", { name: link.label })).toHaveAttribute(
      "href",
      link.href
    )
  })

  it("draws nothing at all while no page is published", () => {
    const { container } = render(<LegalConsent links={[]} />)

    expect(container).toBeEmptyDOMElement()
  })

  it("lists a third page with a comma, should a product add one", () => {
    const { container } = render(
      <LegalConsent
        links={[TERMS!, PRIVACY!, { label: "Cookie Policy", href: "/cookies" }]}
      />
    )

    expect(container.textContent).toBe(
      "By continuing, you agree to the Terms of Service, Privacy Policy and Cookie Policy."
    )
  })
})
