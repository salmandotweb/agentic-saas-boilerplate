import { PLAN, type Plan } from "@acme/shared"
import { SUPPORT_EMAIL } from "@acme/shared/constants/app"
import { act, render, screen, within } from "@testing-library/react"
import type { ComponentType, ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { hero, planCopy, pricingPage } from "@/features/marketing/content"
import { isRealPage } from "@/features/marketing/links"
import { AUTH_ROUTES, MARKETING_ROUTES, signUpUrl } from "@/lib/routes"

import { Providers } from "../providers"
import MarketingLayout from "./layout"
import LandingPage from "./page"
import PricingPage from "./pricing/page"

/**
 * The highlight has one job (scope 09 § UI): a screen holds one at most.
 * On `/` it is the hero's `cta-highlight`, on `/pricing` the featured plan's
 * `highlight`; the header's CTA and the closing CTA are ink `cta`. The
 * pages are rendered inside the marketing layout, header and footer
 * included, as a visitor sees them.
 */

// The layout reads the published legal pages for the footer, on the server.
vi.mock("server-only", () => ({}))

const HIGHLIGHT = '[data-variant="cta-highlight"], [data-variant="highlight"]'

function renderPage(page: ReactNode) {
  return render(<MarketingLayout>{page}</MarketingLayout>)
}

function headerCta(container: HTMLElement) {
  const header = container.querySelector("header")
  expect(header).not.toBeNull()
  return within(header!).getByRole("button", { name: "Start free" })
}

/**
 * Every link on the page goes somewhere real (`isRealPage`), and a link to
 * a section of the landing page finds that section there.
 */
function expectEveryLinkReal(container: HTMLElement, landing: HTMLElement) {
  const links = [...container.querySelectorAll<HTMLAnchorElement>("a[href]")]
  expect(links.length).toBeGreaterThan(0)
  for (const link of links) {
    const href = link.getAttribute("href")!
    expect(isRealPage(href), href).toBe(true)
    if (href.startsWith(`${MARKETING_ROUTES.home}#`)) {
      expect(landing.querySelector(link.hash), href).not.toBeNull()
    }
  }
}

describe("the landing page", () => {
  it("sends every link, header and footer included, to a real page", () => {
    const { container } = renderPage(<LandingPage />)
    expectEveryLinkReal(container, container)
  })

  it("starts free from the hero, with the docs beside it", () => {
    renderPage(<LandingPage />)
    const heroSection = screen.getByRole("region", {
      name: `${hero.headlineLead} ${hero.headlineTail}`,
    })
    expect(
      within(heroSection).getByRole("button", { name: hero.primaryCta.label })
    ).toHaveAttribute("href", AUTH_ROUTES.signUp)
    expect(
      within(heroSection).getByRole("button", {
        name: hero.secondaryCta.label,
      })
    ).toHaveAttribute("href", MARKETING_ROUTES.docs)
  })

  it("holds one highlight button, the hero's, and the header CTA is cta", () => {
    const { container } = renderPage(<LandingPage />)

    const highlighted = container.querySelectorAll(HIGHLIGHT)
    expect(highlighted).toHaveLength(1)
    expect(highlighted[0]).toHaveAttribute("data-variant", "cta-highlight")
    expect(
      screen.getByRole("region", {
        name: `${hero.headlineLead} ${hero.headlineTail}`,
      })
    ).toContainElement(highlighted[0] as HTMLElement)
    expect(headerCta(container)).toHaveAttribute("data-variant", "cta")
  })
})

describe("the pricing page", () => {
  it("sends every link to a real page, and each plan where its copy says", () => {
    const landing = renderPage(<LandingPage />).container
    const { container } = renderPage(<PricingPage />)
    expectEveryLinkReal(container, landing)

    const cta = (plan: Plan) =>
      within(
        screen.getByRole("article", { name: planCopy[plan].name })
      ).getByRole("button", { name: planCopy[plan].cta.label })
    expect(cta("free")).toHaveAttribute("href", AUTH_ROUTES.signUp)
    expect(cta("pro")).toHaveAttribute("href", signUpUrl("/settings/billing"))
    expect(cta("enterprise")).toHaveAttribute("href", `mailto:${SUPPORT_EMAIL}`)
  })

  it("shows one card per plan, in the shared plan order", () => {
    renderPage(<PricingPage />)
    expect(
      screen
        .getAllByRole("article")
        .map((card) => within(card).getByRole("heading").textContent)
    ).toEqual(PLAN.map((plan) => planCopy[plan].name))
  })

  it("holds one highlight button, the featured plan's, under an ink header CTA", () => {
    const { container } = renderPage(<PricingPage />)

    const highlighted = container.querySelectorAll(HIGHLIGHT)
    expect(highlighted).toHaveLength(1)
    expect(highlighted[0]?.closest("article")).toHaveTextContent(
      pricingPage.featuredBadge
    )
    expect(headerCta(container)).toHaveAttribute("data-variant", "cta")
  })
})

/**
 * Scope 08's "Theme with system, light and dark" row: the marketing group
 * has no session, so it keeps `next-themes`' local preference only — it
 * neither applies the account's stored theme nor writes one back. Each page
 * is mounted under the app's own providers, as the root layout mounts it,
 * with this browser holding dark on a system that prefers light.
 */
describe("the theme on the marketing pages", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        // next-themes still subscribes the old way.
        addListener: vi.fn(),
        removeListener: vi.fn(),
      }))
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    document.documentElement.className = ""
    document.documentElement.removeAttribute("style")
    localStorage.clear()
  })

  it.each([
    ["/", LandingPage],
    ["/pricing", PricingPage],
  ] as const satisfies readonly (readonly [string, ComponentType])[])(
    "%s keeps this browser's theme and never reads or writes the account's",
    async (_path, Page) => {
      localStorage.setItem("theme", "dark")
      const request = vi.spyOn(globalThis, "fetch")
      const store = vi.spyOn(Storage.prototype, "setItem")

      await act(async () => {
        render(
          <Providers>
            <MarketingLayout>
              <Page />
            </MarketingLayout>
          </Providers>
        )
      })

      expect(document.documentElement).toHaveClass("dark")
      expect(document.documentElement).not.toHaveClass("light")
      expect(localStorage.getItem("theme")).toBe("dark")
      // No `GET /auth/me` for a stored theme and no `PATCH
      // /auth/me/preferences`, and the local copy is not rewritten.
      expect(request).not.toHaveBeenCalled()
      expect(store).not.toHaveBeenCalled()
    }
  )
})
