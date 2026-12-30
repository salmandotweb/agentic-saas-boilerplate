import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { LEGAL_ROUTES } from "@/lib/routes"

import { LegalSection } from "./sections/legal"
import { AuthSection } from "./sections/screens"

/**
 * What a legal page's `status` changes away from the page itself (scope 09),
 * each state on show: the line on the auth cards with both pages published
 * and with one, the footer with its legal links and without them, and the
 * line inside the sign-up and sign-in cards.
 */

const BOTH =
  "By continuing, you agree to the Terms of Service and Privacy Policy."

describe("the gallery's legal pages section", () => {
  it("shows the consent line with both pages published and with one, and says none draws nothing", () => {
    const { container } = render(<LegalSection />)

    const lines = [...container.querySelectorAll('[data-slot="legal-consent"]')]
    expect(lines.map((line) => line.textContent)).toEqual([
      BOTH,
      "By continuing, you agree to the Privacy Policy.",
    ])
    expect(
      screen.getByText(/with none published no line is drawn at all/)
    ).toBeInTheDocument()
  })

  it("shows the footer with its legal links and without them", () => {
    const { container } = render(<LegalSection />)

    const [published, shipped, ...rest] = [
      ...container.querySelectorAll("footer"),
    ] as HTMLElement[]
    expect(rest).toHaveLength(0)

    const legal = within(published!).getByRole("navigation", { name: "Legal" })
    expect(
      within(legal)
        .getAllByRole("link")
        .map((link) => link.getAttribute("href"))
    ).toEqual([LEGAL_ROUTES.terms, LEGAL_ROUTES.privacy])

    expect(
      within(shipped!).queryByRole("navigation", { name: "Legal" })
    ).not.toBeInTheDocument()
    for (const path of Object.values(LEGAL_ROUTES)) {
      expect(shipped!.querySelector(`a[href="${path}"]`)).toBeNull()
    }
  })
})

describe("the gallery's auth pages section", () => {
  it("shows the line inside the sign-up card and a sign-in card with a provider button", async () => {
    render(<AuthSection />)

    fireEvent.click(screen.getByRole("tab", { name: "Legal pages published" }))
    const signUp = (
      await screen.findByRole("heading", { level: 1, name: /^Create/ })
    ).closest<HTMLElement>('[data-slot="card"]')!
    const signIn = screen
      .getByRole("heading", { level: 1, name: /^Sign in/ })
      .closest<HTMLElement>('[data-slot="card"]')!

    expect(within(signUp).getByText(/^By continuing/)).toHaveTextContent(BOTH)
    expect(
      within(signIn).getByRole("link", { name: "Continue with GitHub" })
    ).toBeInTheDocument()
    expect(within(signIn).getByText(/^By continuing/)).toHaveTextContent(BOTH)
  })
})
