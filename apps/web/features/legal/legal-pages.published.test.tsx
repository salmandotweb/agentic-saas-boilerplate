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
import { LEGAL_ROUTES, isMarketingPath } from "@/lib/routes"

import { LEGAL_PAGES } from "./content"
import { publishedLegalLinks } from "./documents"

/**
 * Both pages once their files say `published`: what a builder gets by
 * changing one word in each file. `legal-pages.draft.test.tsx` is the other
 * half, and `legal-pages.one-published.test.tsx` the state between the two.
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

/** Both pages as plain data, in the order the footer lists them. */
const BOTH = [
  { label: "Terms of Service", href: LEGAL_ROUTES.terms },
  { label: "Privacy Policy", href: LEGAL_ROUTES.privacy },
]

vi.mock("@/content/legal/terms.mdx", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/content/legal/terms.mdx")>()),
  status: "published",
  lastUpdated: "2027-03-01",
}))
vi.mock("@/content/legal/privacy.mdx", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/content/legal/privacy.mdx")>()),
  status: "published",
  lastUpdated: "2027-03-02",
}))

function renderPage(page: ReactNode) {
  return render(<MarketingLayout>{page}</MarketingLayout>)
}

describe("a legal page whose text is published", () => {
  it.each([
    ["Terms of Service", <TermsPage key="terms" />, "1 March 2027"],
    ["Privacy Policy", <PrivacyPage key="privacy" />, "2 March 2027"],
  ])(
    "shows the %s with no draft notice, and its file's day",
    (title, page, day) => {
      const { container } = renderPage(page)

      const article = screen.getByRole("article")
      expect(
        within(article).getByRole("heading", { level: 1, name: title })
      ).toBeInTheDocument()
      expect(within(article).queryByRole("note")).not.toBeInTheDocument()
      expect(
        container.querySelector('[data-slot="legal-draft-notice"]')
      ).toBeNull()
      for (const { draftNotice } of LEGAL_PAGES) {
        expect(screen.queryByText(draftNotice)).not.toBeInTheDocument()
      }
      expect(within(article).getByText(day).parentElement).toHaveTextContent(
        `Last updated ${day}`
      )
    }
  )

  it("lets search engines index both pages", () => {
    expect(termsMetadata).toMatchObject({
      title: "Terms of Service",
      alternates: { canonical: LEGAL_ROUTES.terms },
    })
    expect(privacyMetadata).toMatchObject({
      title: "Privacy Policy",
      alternates: { canonical: LEGAL_ROUTES.privacy },
    })
    expect(termsMetadata).not.toHaveProperty("robots")
    expect(privacyMetadata).not.toHaveProperty("robots")
  })

  it("is listed in the sitemap, once, among the public pages", () => {
    const paths = sitemap().map(({ url }) => new URL(url).pathname)

    expect(paths.filter((path) => path === LEGAL_ROUTES.terms)).toHaveLength(1)
    expect(paths.filter((path) => path === LEGAL_ROUTES.privacy)).toHaveLength(
      1
    )
    expect(new Set(paths).size).toBe(paths.length)
    for (const path of paths) {
      expect(isRealPage(path), path).toBe(true)
      expect(isMarketingPath(path), path).toBe(true)
    }
  })

  it("is linked from the footer, on a page of the site and on the 404", () => {
    expect(publishedLegalLinks()).toEqual(BOTH)

    for (const page of [
      <MarketingLayout key="site">
        <p>The page</p>
      </MarketingLayout>,
      <NotFound key="404" />,
    ]) {
      const { unmount } = render(page)
      const legal = within(screen.getByRole("contentinfo")).getByRole(
        "navigation",
        { name: "Legal" }
      )
      expect(
        within(legal)
          .getAllByRole("link")
          .map((link) => ({
            label: link.textContent,
            href: link.getAttribute("href"),
          }))
      ).toEqual(BOTH)
      unmount()
    }
  })

  it("is what the sign-up and the sign-in card are handed to name", async () => {
    const signUp = await SignUpPage({ searchParams: Promise.resolve({}) })
    const signIn = await SignInPage({ searchParams: Promise.resolve({}) })

    expect(signUp.props.legalLinks).toEqual(BOTH)
    expect(signIn.props.legalLinks).toEqual(BOTH)
  })
})
