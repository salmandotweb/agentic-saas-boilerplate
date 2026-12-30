import { render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import { OAuthButtonsView } from "@/features/auth/components/oauth-buttons"
import { LinkedIdentitiesView } from "./linked-identities"

describe("account access journeys", () => {
  it("offers only configured providers and preserves the intended destination", () => {
    render(
      <OAuthButtonsView
        next="/settings/members"
        providers={[
          {
            provider: "github",
            available: true,
            url: "http://localhost:4000/api/v1/auth/oauth/github",
          },
          {
            provider: "google",
            available: false,
            url: "http://localhost:4000/api/v1/auth/oauth/google",
          },
        ]}
      />
    )
    expect(
      screen.getByRole("link", { name: "Continue with GitHub" })
    ).toHaveAttribute(
      "href",
      "http://localhost:4000/api/v1/auth/oauth/github?next=%2Fsettings%2Fmembers"
    )
    expect(
      screen.queryByRole("link", { name: "Continue with Google" })
    ).not.toBeInTheDocument()
  })
  it("leaves the section out when no provider is on offer and nothing is linked", () => {
    const { container } = render(
      <LinkedIdentitiesView
        providers={[
          { provider: "github", available: false, url: "#github" },
          { provider: "google", available: false, url: "#google" },
        ]}
        identities={[]}
        onRetry={vi.fn()}
        onUnlink={vi.fn(async () => undefined)}
      />
    )
    expect(container).toBeEmptyDOMElement()
  })
  it("draws the section while it loads, and when the read failed", () => {
    const { rerender } = render(
      <LinkedIdentitiesView
        providers={[]}
        identities={[]}
        loading
        onRetry={vi.fn()}
        onUnlink={vi.fn(async () => undefined)}
      />
    )
    expect(screen.getByRole("status")).toHaveTextContent(
      "Loading linked accounts…"
    )
    rerender(
      <LinkedIdentitiesView
        providers={[]}
        identities={[]}
        failure="Accounts could not be loaded."
        onRetry={vi.fn()}
        onUnlink={vi.fn(async () => undefined)}
      />
    )
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Accounts could not be loaded."
    )
    expect(screen.getByRole("button", { name: "Try again" })).toBeEnabled()
  })
  it("offers each provider on offer, and says nothing is linked yet", () => {
    render(
      <LinkedIdentitiesView
        providers={[
          { provider: "github", available: true, url: "https://api.test/gh" },
          { provider: "google", available: false, url: "https://api.test/go" },
        ]}
        identities={[]}
        onRetry={vi.fn()}
        onUnlink={vi.fn(async () => undefined)}
      />
    )
    expect(screen.getByText("No accounts linked yet.")).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Link GitHub" })).toHaveAttribute(
      "href",
      "https://api.test/gh?intent=link"
    )
    expect(screen.queryByRole("link", { name: "Link Google" })).toBeNull()
  })
  it("explains why the last sign-in identity cannot be removed", () => {
    render(
      <LinkedIdentitiesView
        providers={[]}
        identities={[
          {
            id: "ident_01j9xk3m4np6q7r8s9t0v1w2x3",
            provider: "github",
            email: "owner@example.com",
            created_at: "2026-09-25T00:00:00Z",
            can_unlink: false,
          },
        ]}
        onRetry={vi.fn()}
        onUnlink={vi.fn(async () => undefined)}
      />
    )
    expect(screen.getByRole("button", { name: "Unlink…" })).toBeDisabled()
    // An account linked before the provider was withdrawn still shows, with
    // no word about how the product is set up.
    expect(screen.getByText("owner@example.com")).toBeInTheDocument()
    expect(screen.queryByText(/not configured/)).toBeNull()
    expect(
      screen.getByText(
        "Keep this account until you add another sign-in method."
      )
    ).toBeInTheDocument()
  })
})
