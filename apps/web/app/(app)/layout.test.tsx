import type { SessionEnvelope } from "@acme/shared"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { render, screen, within } from "@testing-library/react"
import type { ReactNode } from "react"
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"

import {
  sessionFixture,
  verifiedSessionFixture,
} from "@/features/auth/fixtures"

/**
 * Scope 01's "Email and password sign-up, sign-in, verification" row: an
 * unverified session sees the notice on every app page. Every page under
 * `(app)` renders inside this one layout — a nested layout adds to it and
 * never replaces it — so the layout itself is what is rendered here, with
 * a page of any kind as its child: the notice sits in the shell above the
 * page's `<main>` while `email_verified_at` is null, and is gone once it is
 * set. The session is stubbed at `requireSession`, the API at `lib/api.ts`.
 */

const session = vi.hoisted(() => ({
  current: undefined as SessionEnvelope | undefined,
}))
const client = vi.hoisted(() => ({
  api: vi.fn(),
  apiData: vi.fn(),
  apiPage: vi.fn(),
  apiAll: vi.fn(),
}))

vi.mock("@/lib/session", () => ({
  requireSession: async () => session.current,
}))
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
}))
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  ...client,
}))

const { default: AppLayout } = await import("./layout")

beforeAll(() => {
  Element.prototype.getAnimations = vi.fn(() => [])
  Element.prototype.scrollIntoView = vi.fn()
})

beforeEach(() => {
  for (const spy of Object.values(client)) spy.mockReset()
  client.apiData.mockResolvedValue(sessionFixture.preferences)
  client.apiPage.mockResolvedValue({
    data: [],
    next_cursor: null,
    has_more: false,
  })
  client.apiAll.mockResolvedValue([])
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  )
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
    }))
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function renderApp(envelope: SessionEnvelope, page: ReactNode) {
  session.current = envelope
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      {await AppLayout({ children: page })}
    </QueryClientProvider>
  )
}

/** Pages of different kinds: the layout wraps each the same way. */
const PAGES = [
  ["the dashboard", <h1 key="page">Dashboard</h1>],
  ["the Members settings", <h1 key="page">Members</h1>],
  ["a Project", <h1 key="page">Checkout v2</h1>],
] as const

describe("the (app) layout", () => {
  it.each(PAGES)(
    "shows the verify notice above %s while the address is unconfirmed",
    async (_, page) => {
      expect(sessionFixture.user.email_verified_at).toBeNull()
      await renderApp(sessionFixture, page)

      const notice = screen.getByRole("region", { name: "Email verification" })
      expect(notice).toHaveTextContent(`Confirm ${sessionFixture.user.email}`)
      expect(
        within(notice).getByRole("button", { name: "Resend link" })
      ).toBeInTheDocument()

      // In the shell, not the page: above `<main>` and outside it.
      const main = screen.getByRole("main")
      expect(main).toContainElement(screen.getByRole("heading", { level: 1 }))
      expect(main).not.toContainElement(notice)
      expect(
        notice.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    }
  )

  it.each(PAGES)(
    "shows no notice above %s once the address is verified",
    async (_, page) => {
      await renderApp(verifiedSessionFixture, page)

      expect(screen.getByRole("main")).toContainElement(
        screen.getByRole("heading", { level: 1 })
      )
      expect(
        screen.queryByRole("region", { name: "Email verification" })
      ).not.toBeInTheDocument()
    }
  )
})
