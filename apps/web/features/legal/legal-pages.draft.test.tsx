import { render, screen, within } from "@testing-library/react"
import type { ReactNode } from "react"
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
import NotFound from "@/app/not-found"
import sitemap from "@/app/sitemap"
import { isRealPage } from "@/features/marketing/links"
import { LEGAL_ROUTES, MARKETING_ROUTES } from "@/lib/routes"

import { publishedLegalLinks } from "./documents"

/**
 * Both pages while their files say `draft`, which is how they ship. The
 * status is set here rather than read from the files, so these hold after a
 * builder publishes; `legal-pages.published.test.tsx` is the other half,
 * and `legal-pages.one-published.test.tsx` the state between the two.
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
  status: "draft",
}))

function renderPage(page: ReactNode) {
  return render(<MarketingLayout>{page}</MarketingLayout>)
}

describe("a legal page whose text is a draft", () => {
  it("says the terms are a draft and not in effect, above the title", () => {
    renderPage(<TermsPage />)

    const article = screen.getByRole("article")
    expect(within(article).getByRole("note")).toHaveTextContent(
      "These terms are a draft and are not in effect yet."
    )
    expect(
      within(article).getByRole("heading", {
        level: 1,
        name: "Terms of Service",
      })
    ).toBeInTheDocument()
    expect(within(article).getByText(/^Last updated/)).toBeInTheDocument()
  })

  it("says the privacy policy is a draft and not in effect, above the title", () => {
    renderPage(<PrivacyPage />)

    const article = screen.getByRole("article")
    expect(within(article).getByRole("note")).toHaveTextContent(
      "This privacy policy is a draft and is not in effect yet."
    )
    expect(
      within(article).getByRole("heading", { level: 1, name: "Privacy Policy" })
    ).toBeInTheDocument()
  })

  it("asks search engines not to index either page", () => {
    expect(termsMetadata).toMatchObject({
      title: "Terms of Service",
      alternates: { canonical: LEGAL_ROUTES.terms },
      robots: { index: false, follow: false },
    })
    expect(privacyMetadata).toMatchObject({
      title: "Privacy Policy",
      alternates: { canonical: LEGAL_ROUTES.privacy },
      robots: { index: false, follow: false },
    })
  })

  it("is left out of the sitemap, which still lists the rest of the site", () => {
    const paths = sitemap().map(({ url }) => new URL(url).pathname)

    expect(paths).not.toContain(LEGAL_ROUTES.terms)
    expect(paths).not.toContain(LEGAL_ROUTES.privacy)
    expect(paths).toContain(MARKETING_ROUTES.home)
    expect(paths).toContain(MARKETING_ROUTES.pricing)
  })

  it("is not linked from the footer, on a page of the site or on the 404", () => {
    expect(publishedLegalLinks()).toEqual([])

    for (const page of [
      <MarketingLayout key="site">
        <p>The page</p>
      </MarketingLayout>,
      <NotFound key="404" />,
    ]) {
      const { container, unmount } = render(page)
      const footer = within(screen.getByRole("contentinfo"))
      expect(
        footer.queryByRole("navigation", { name: "Legal" })
      ).not.toBeInTheDocument()
      for (const path of Object.values(LEGAL_ROUTES)) {
        expect(container.querySelector(`a[href="${path}"]`)).toBeNull()
      }
      unmount()
    }
  })

  it("is not something the sign-up or the sign-in card says anyone agrees to", async () => {
    const signUp = await SignUpPage({ searchParams: Promise.resolve({}) })
    const signIn = await SignInPage({ searchParams: Promise.resolve({}) })

    expect(signUp.props.legalLinks).toEqual([])
    expect(signIn.props.legalLinks).toEqual([])
  })

  it.each([
    ["/terms", <TermsPage key="terms" />],
    ["/privacy", <PrivacyPage key="privacy" />],
  ])(
    "%s sends every link, header and footer included, to a real page",
    (_path, page) => {
      const { container } = renderPage(page)

      const links = [...container.querySelectorAll("a[href]")]
      expect(links.length).toBeGreaterThan(0)
      for (const link of links) {
        const href = link.getAttribute("href")!
        expect(isRealPage(href), href).toBe(true)
      }
    }
  )
})
