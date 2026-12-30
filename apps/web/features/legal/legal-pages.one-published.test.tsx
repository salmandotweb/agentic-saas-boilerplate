import { render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import SignInPage from "@/app/(auth)/sign-in/page"
import SignUpPage from "@/app/(auth)/sign-up/page"
import MarketingLayout from "@/app/(marketing)/layout"
import PrivacyPage, {
  metadata as privacyMetadata,
} from "@/app/(marketing)/privacy/page"
import TermsPage, {
  metadata as termsMetadata,
} from "@/app/(marketing)/terms/page"
import sitemap from "@/app/sitemap"
import { LEGAL_ROUTES } from "@/lib/routes"

import { publishedLegalLinks } from "./documents"

/**
 * One page published and the other still a draft: the Privacy Policy is
 * written, the Terms are not. Each file's `status` decides for its own page
 * alone, everywhere a visitor meets it. `legal-pages.draft.test.tsx` and
 * `legal-pages.published.test.tsx` are the two ends.
 */
// The auth pages ask for the session before they draw: nobody is signed in.
vi.mock("server-only", () => ({}))
vi.mock("@/lib/session", () => ({
  hasLiveSession: async () => false,
  holdsEndedSession: async () => false,
}))
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
}))
vi.mock("@/content/legal/terms.mdx", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/content/legal/terms.mdx")>()),
  status: "draft",
}))
vi.mock("@/content/legal/privacy.mdx", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/content/legal/privacy.mdx")>()),
  status: "published",
  lastUpdated: "2027-03-02",
}))

const PRIVACY = { label: "Privacy Policy", href: LEGAL_ROUTES.privacy }

describe("one legal page published, the other a draft", () => {
  it("lists only the published page as plain data", () => {
    expect(publishedLegalLinks()).toEqual([PRIVACY])
  })

  it("links only the published page from the footer", () => {
    const { container } = render(
      <MarketingLayout>
        <p>The page</p>
      </MarketingLayout>
    )

    const legal = within(screen.getByRole("contentinfo")).getByRole(
      "navigation",
      { name: "Legal" }
    )
    expect(within(legal).getAllByRole("link")).toHaveLength(1)
    expect(
      within(legal).getByRole("link", { name: PRIVACY.label })
    ).toHaveAttribute("href", PRIVACY.href)
    expect(
      container.querySelector(`a[href="${LEGAL_ROUTES.terms}"]`)
    ).toBeNull()
  })

  it("hands only the published page to the sign-up and the sign-in card", async () => {
    const signUp = await SignUpPage({ searchParams: Promise.resolve({}) })
    const signIn = await SignInPage({ searchParams: Promise.resolve({}) })

    expect(signUp.props.legalLinks).toEqual([PRIVACY])
    expect(signIn.props.legalLinks).toEqual([PRIVACY])
  })

  it("lists only the published page in the sitemap", () => {
    const paths = sitemap().map(({ url }) => new URL(url).pathname)

    expect(paths).toContain(LEGAL_ROUTES.privacy)
    expect(paths).not.toContain(LEGAL_ROUTES.terms)
  })

  it("still draws the draft by its address, with its notice and not indexed", () => {
    render(<TermsPage />)

    expect(screen.getByRole("note")).toHaveTextContent(
      "These terms are a draft and are not in effect yet."
    )
    expect(termsMetadata).toMatchObject({
      robots: { index: false, follow: false },
    })
  })

  it("draws the published page with no notice, and lets it be indexed", () => {
    render(<PrivacyPage />)

    expect(screen.queryByRole("note")).not.toBeInTheDocument()
    expect(privacyMetadata).not.toHaveProperty("robots")
  })
})
