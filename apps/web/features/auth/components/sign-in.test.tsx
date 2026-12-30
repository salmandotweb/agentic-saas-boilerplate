import type { OAuthProviderAvailability } from "@acme/shared/schemas"
import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { LEGAL_PAGES, legalLink } from "@/features/legal/content"

/**
 * `/sign-in` and `/sign-up` as containers, for the one thing they decide
 * about the legal pages (scope 01): the card names the published ones where
 * going on can make an account. Sign-up always can. Sign-in can only through
 * a provider button, which makes an account for someone new. The mutations
 * and the providers query are stubbed at their hooks.
 */

const providers = vi.hoisted(() => ({
  data: undefined as OAuthProviderAvailability[] | undefined,
}))

vi.mock("../hooks/use-sign-in", () => {
  const idle = { isPending: false, isSuccess: false, error: null }
  return {
    useSignIn: () => ({ ...idle, mutate: vi.fn() }),
    useSignUp: () => ({ ...idle, mutate: vi.fn() }),
  }
})
vi.mock("@/features/account/hooks/use-access", () => ({
  useOAuthProviders: () => ({ data: providers.data }),
}))

const { SignIn } = await import("./sign-in")
const { SignUp } = await import("./sign-up")

const LEGAL_LINKS = LEGAL_PAGES.map(legalLink)
const SENTENCE =
  "By continuing, you agree to the Terms of Service and Privacy Policy."

const github: OAuthProviderAvailability = {
  provider: "github",
  available: true,
  url: "/api/v1/auth/oauth/github",
}
const google: OAuthProviderAvailability = {
  provider: "google",
  available: false,
  url: "/api/v1/auth/oauth/google",
}

beforeEach(() => {
  providers.data = undefined
})

describe("SignIn", () => {
  it("names the published legal pages while the card shows a provider button", () => {
    providers.data = [github, google]
    render(<SignIn next={null} legalLinks={LEGAL_LINKS} />)

    expect(
      screen.getByRole("link", { name: "Continue with GitHub" })
    ).toBeInTheDocument()
    expect(screen.getByText(/^By continuing/)).toHaveTextContent(SENTENCE)
  })

  it.each([
    ["no provider is set up", [{ ...github, available: false }, google]],
    ["the providers have not loaded yet", undefined],
  ])("says nothing about agreeing while %s", (_why, data) => {
    providers.data = data
    const { container } = render(
      <SignIn next={null} legalLinks={LEGAL_LINKS} />
    )

    expect(
      screen.queryByRole("link", { name: /^Continue with/ })
    ).not.toBeInTheDocument()
    expect(screen.queryByText(/you agree/)).not.toBeInTheDocument()
    expect(container.querySelector('[data-slot="legal-consent"]')).toBeNull()
  })

  it("says nothing about agreeing beside a provider button while no page is published", () => {
    providers.data = [github]
    const { container } = render(<SignIn next={null} legalLinks={[]} />)

    expect(
      screen.getByRole("link", { name: "Continue with GitHub" })
    ).toBeInTheDocument()
    expect(container.querySelector('[data-slot="legal-consent"]')).toBeNull()
  })

  it("names the one page that is published", () => {
    providers.data = [github]
    render(<SignIn next={null} legalLinks={LEGAL_LINKS.slice(0, 1)} />)

    expect(screen.getByText(/^By continuing/)).toHaveTextContent(
      "By continuing, you agree to the Terms of Service."
    )
  })
})

describe("SignUp", () => {
  it.each([
    ["with a provider button", [github]],
    ["with the form alone", [] as OAuthProviderAvailability[]],
  ])("names the published legal pages %s", (_how, data) => {
    providers.data = data
    render(<SignUp next={null} legalLinks={LEGAL_LINKS} />)

    expect(screen.getAllByText(/^By continuing/)).toHaveLength(1)
    expect(screen.getByText(/^By continuing/)).toHaveTextContent(SENTENCE)
  })

  it("names them for someone who came from an invitation", () => {
    render(<SignUp next="/invite/tok" legalLinks={LEGAL_LINKS} />)

    expect(
      screen.getByText("Create an account to accept your invitation.")
    ).toBeInTheDocument()
    expect(screen.getByText(/^By continuing/)).toHaveTextContent(SENTENCE)
  })

  it("says nothing about agreeing while no page is published", () => {
    providers.data = [github]
    const { container } = render(<SignUp next={null} legalLinks={[]} />)

    expect(screen.queryByText(/you agree/)).not.toBeInTheDocument()
    expect(container.querySelector('[data-slot="legal-consent"]')).toBeNull()
  })
})
