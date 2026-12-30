import type { InvitationPreview } from "@acme/shared"
import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { ROLE_SUMMARY } from "@/lib/roles"
import { LEGAL_ROUTES } from "@/lib/routes"

import { invitationPreviewFixture } from "../fixtures"
import { type InviteAccount, InviteLandingView } from "./invite-landing-view"

const signedOut: InviteAccount = {
  kind: "signed_out",
  signInHref: "/sign-in?next=%2Finvite%2Ftok",
  signUpHref: "/sign-up?next=%2Finvite%2Ftok",
}

function renderView(
  preview: InvitationPreview | null,
  account: InviteAccount,
  overrides: Partial<Parameters<typeof InviteLandingView>[0]> = {}
) {
  const props = {
    preview,
    account,
    homeHref: "/dashboard",
    onAccept: vi.fn(),
    onSwitchAccount: vi.fn(),
    ...overrides,
  }
  return { ...props, ...render(<InviteLandingView {...props} />) }
}

describe("InviteLandingView", () => {
  it("shows the Workspace, the inviter and the role before any action", () => {
    renderView(invitationPreviewFixture, signedOut)

    expect(
      screen.getByRole("heading", { name: "Join Acme" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("Marco Diaz invited you to join Acme.")
    ).toBeInTheDocument()
    expect(screen.getByText("Member")).toBeInTheDocument()
    expect(screen.getByText(ROLE_SUMMARY.member)).toBeInTheDocument()
  })

  it("says who invited when the inviter's account is gone", () => {
    renderView(
      { ...invitationPreviewFixture, invited_by_name: null },
      signedOut
    )

    expect(
      screen.getByText("You were invited to join Acme.")
    ).toBeInTheDocument()
  })

  it("names the invited address once, beside the actions, for a signed-out visitor", () => {
    renderView(invitationPreviewFixture, signedOut)

    expect(screen.getAllByText("a•••@example.com")).toHaveLength(1)
    expect(screen.getByText(/The invitation works only for/)).toHaveTextContent(
      "The invitation works only for a•••@example.com."
    )
  })

  it("sends a signed-out visitor to sign in or sign up, and back here", () => {
    renderView(invitationPreviewFixture, signedOut)

    expect(
      screen.getByRole("link", { name: "Sign in to accept" })
    ).toHaveAttribute("href", "/sign-in?next=%2Finvite%2Ftok")
    expect(
      screen.getByRole("link", { name: "Create an account" })
    ).toHaveAttribute("href", "/sign-up?next=%2Finvite%2Ftok")
    expect(
      screen.queryByRole("button", { name: /Accept/ })
    ).not.toBeInTheDocument()
  })

  it.each([
    ["signed out", signedOut],
    ["signed in", { kind: "ready", email: "ada@example.com" }],
  ] satisfies [string, InviteAccount][])(
    "says nothing about agreeing to anything, %s: the sign-up card it leads to does",
    (_who, account) => {
      const { container } = renderView(invitationPreviewFixture, account)

      expect(screen.queryByText(/you agree/)).not.toBeInTheDocument()
      expect(container.querySelector('[data-slot="legal-consent"]')).toBeNull()
      for (const path of Object.values(LEGAL_ROUTES)) {
        expect(container.querySelector(`a[href="${path}"]`)).toBeNull()
      }
    }
  )

  it("offers Accept to a signed-in User whose address may be the invited one", () => {
    const props = renderView(invitationPreviewFixture, {
      kind: "ready",
      email: "ada@example.com",
    })

    expect(screen.getByText(/You are signed in as/)).toHaveTextContent(
      "You are signed in as ada@example.com."
    )
    fireEvent.click(screen.getByRole("button", { name: "Accept invitation" }))
    expect(props.onAccept).toHaveBeenCalledOnce()
  })

  it("holds the action while joining", () => {
    renderView(
      invitationPreviewFixture,
      { kind: "ready", email: "ada@example.com" },
      { accepting: true }
    )

    expect(screen.getByRole("button", { name: "Joining…" })).toBeDisabled()
  })

  it("tells another account why it cannot accept, with switching first and a way home", () => {
    const props = renderView(invitationPreviewFixture, {
      kind: "wrong_account",
      email: "bo@other.com",
    })

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This invitation is for a•••@example.com. You are signed in as bo@other.com."
    )
    expect(
      screen.queryByRole("button", { name: /Accept/ })
    ).not.toBeInTheDocument()

    const switchAccount = screen.getByRole("button", {
      name: "Sign in with another account",
    })
    // The only way forward is the primary, not the quiet half of a pair.
    expect(switchAccount).toHaveAttribute("data-variant", "cta")
    fireEvent.click(switchAccount)
    expect(props.onSwitchAccount).toHaveBeenCalledOnce()

    expect(
      screen.getByRole("link", { name: "Go to your dashboard" })
    ).toHaveAttribute("href", "/dashboard")
  })

  it("holds the switch while signing out", () => {
    renderView(
      invitationPreviewFixture,
      { kind: "wrong_account", email: "bo@other.com" },
      { switching: true }
    )

    expect(screen.getByRole("button", { name: "Signing out…" })).toBeDisabled()
  })

  it.each([
    [
      "revoked",
      "Invitation withdrawn",
      "To join Acme, ask Marco Diaz for a new one.",
    ],
    ["expired", "Invitation expired", "Ask Marco Diaz for a new one."],
    [
      "accepted",
      "Invitation already used",
      "If that was you, sign in. If not, ask Marco Diaz for a new one.",
    ],
  ] as const)(
    "names a %s invitation, and who to ask",
    (state, title, reason) => {
      renderView({ ...invitationPreviewFixture, state }, signedOut)

      expect(screen.getByRole("heading", { name: title })).toBeInTheDocument()
      expect(
        screen.getByRole("heading", { name: title }).parentElement
      ).toHaveTextContent(reason)
      expect(
        screen.queryByRole("link", { name: "Sign in to accept" })
      ).not.toBeInTheDocument()
      expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
        "href",
        "/sign-in"
      )
    }
  )

  it("does not tell a signed-in reader to sign in when their invitation was used", () => {
    renderView(
      { ...invitationPreviewFixture, state: "accepted" },
      { kind: "ready", email: "ada@example.com" }
    )

    expect(
      screen.getByText("If that wasn't you, ask Marco Diaz for a new one.")
    ).toBeInTheDocument()
    expect(screen.queryByText(/sign in/i)).not.toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Go to your dashboard" })
    ).toHaveAttribute("href", "/dashboard")
  })

  it("asks an admin when the inviter's account is gone", () => {
    renderView(
      { ...invitationPreviewFixture, state: "expired", invited_by_name: null },
      signedOut
    )

    expect(screen.getByText(/Ask an admin of Acme/)).toBeInTheDocument()
  })

  it("says a link the API does not know does not work, and what to do", () => {
    renderView(null, { kind: "ready", email: "ada@example.com" })

    expect(
      screen.getByRole("heading", { name: "Invitation not found" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(
        "Check the link is complete, or ask whoever invited you for a new one."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Go to your dashboard" })
    ).toHaveAttribute("href", "/dashboard")
  })

  it("announces a refusal above the actions", () => {
    renderView(
      invitationPreviewFixture,
      { kind: "ready", email: "ada@example.com" },
      { failure: "This invitation is no longer open." }
    )

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This invitation is no longer open."
    )
  })
})
