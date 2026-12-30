import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { LEGAL_PAGES, type LegalStatus } from "./content"
import { LegalPage } from "./legal-page"

const [terms, privacy] = LEGAL_PAGES

function renderLegalPage(
  status: LegalStatus,
  page: (typeof LEGAL_PAGES)[number] = terms
) {
  return render(
    <LegalPage
      title={page.title}
      status={status}
      lastUpdated="2026-12-30"
      draftNotice={page.draftNotice}
    >
      <p>The text of the page.</p>
    </LegalPage>
  )
}

describe("LegalPage", () => {
  it("says a draft is not in effect, once, above the title", () => {
    const { container } = renderLegalPage("draft")

    const notice = screen.getByRole("note")
    expect(notice).toHaveTextContent(
      "These terms are a draft and are not in effect yet."
    )
    expect(
      container.querySelectorAll('[data-slot="legal-draft-notice"]')
    ).toHaveLength(1)
    const title = screen.getByRole("heading", {
      level: 1,
      name: "Terms of Service",
    })
    expect(
      notice.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it("words the notice for the page it is on", () => {
    renderLegalPage("draft", privacy)

    expect(screen.getByRole("note")).toHaveTextContent(
      "This privacy policy is a draft and is not in effect yet."
    )
  })

  it("says nothing of a draft once the page is published", () => {
    const { container } = renderLegalPage("published")

    expect(screen.queryByRole("note")).not.toBeInTheDocument()
    expect(screen.queryByText(terms.draftNotice)).not.toBeInTheDocument()
    expect(
      container.querySelector('[data-slot="legal-draft-notice"]')
    ).toBeNull()
    expect(
      screen.getByRole("heading", { level: 1, name: "Terms of Service" })
    ).toBeInTheDocument()
  })

  it.each(["draft", "published"] as const)(
    "shows the day a %s page last changed, in words and for a machine",
    (status) => {
      renderLegalPage(status)

      const day = screen.getByText("30 December 2026")
      expect(day.tagName).toBe("TIME")
      expect(day).toHaveAttribute("datetime", "2026-12-30")
      expect(day.parentElement).toHaveTextContent(
        "Last updated 30 December 2026"
      )
    }
  )

  it("draws the text it is given under the header, in one article", () => {
    renderLegalPage("draft")

    const article = screen.getByRole("article")
    const header = article.querySelector("header")
    const text = screen.getByText("The text of the page.")
    expect(header).toContainElement(screen.getByRole("heading", { level: 1 }))
    expect(article).toContainElement(text)
    expect(
      header!.compareDocumentPosition(text) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })
})
