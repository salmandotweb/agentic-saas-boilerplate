import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import {
  type ResendState,
  VerifyEmailView,
  type VerifyReader,
} from "./verify-email-view"

const idle: ResendState = { status: "idle" }
const signedIn: VerifyReader = { kind: "signed_in", email: "ada@example.com" }
const signedOut: VerifyReader = {
  kind: "signed_out",
  signInHref: "/sign-in?next=%2Fverify",
}

function renderView(
  props: Partial<Parameters<typeof VerifyEmailView>[0]> = {}
) {
  const onResend = vi.fn()
  const onRetry = vi.fn()
  render(
    <VerifyEmailView
      link={{ status: "checking" }}
      resend={idle}
      onResend={onResend}
      onRetry={onRetry}
      {...props}
    />
  )
  return { onResend, onRetry }
}

describe("VerifyEmailView", () => {
  it("marks the card busy while the link is checked", () => {
    renderView()

    expect(
      screen.getByRole("heading", { name: "Checking the link" })
    ).toBeInTheDocument()
    expect(
      screen
        .getByRole("heading", { name: "Checking the link" })
        .closest("[aria-busy]")
    ).toHaveAttribute("aria-busy", "true")
  })

  it("tells a confirmed account its address needs nothing more, and offers no new link", () => {
    renderView({
      link: { status: "already_verified", continueHref: "/dashboard" },
      reader: signedIn,
    })

    expect(
      screen.getByRole("heading", { name: "Email already confirmed" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("You're all set. There's nothing more to do.")
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Continue" })).toHaveAttribute(
      "href",
      "/dashboard"
    )
    expect(
      screen.queryByRole("button", { name: "Send a new link" })
    ).not.toBeInTheDocument()
  })

  it("confirms the address and links onward", () => {
    renderView({ link: { status: "verified", continueHref: "/projects" } })

    expect(
      screen.getByRole("heading", { name: "Email verified" })
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Continue" })).toHaveAttribute(
      "href",
      "/projects"
    )
  })

  it("treats a used or expired link as a normal outcome and offers a new one", () => {
    const { onResend } = renderView({
      link: { status: "expired" },
      reader: signedIn,
    })

    expect(
      screen.getByRole("heading", { name: "This link no longer works" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("Links work once and expire after a day.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }))
    expect(onResend).toHaveBeenCalledOnce()
  })

  it("sends a signed-out reader of a dead link to sign in, not to a resend that cannot work", () => {
    renderView({ link: { status: "expired" }, reader: signedOut })

    expect(
      screen.getByRole("link", { name: "Sign in to get a new link" })
    ).toHaveAttribute("href", "/sign-in?next=%2Fverify")
    expect(
      screen.queryByRole("button", { name: "Send a new link" })
    ).not.toBeInTheDocument()
  })

  it("names the address the link went to when the page has no token", () => {
    const { onResend } = renderView({
      link: { status: "no_token" },
      reader: signedIn,
    })

    expect(
      screen.getByRole("heading", { name: "Verify your email" })
    ).toBeInTheDocument()
    expect(
      screen.getByText(/We sent a link to/).closest("[data-slot]")
    ).toHaveTextContent(
      "We sent a link to ada@example.com. Open it, or send a new one."
    )
    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }))
    expect(onResend).toHaveBeenCalledOnce()
  })

  it("sends a signed-out reader with no token to sign in for a new link", () => {
    renderView({ link: { status: "no_token" }, reader: signedOut })

    expect(
      screen.getByText("Open the link in the email we sent you.")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Sign in to get a new link" })
    ).toHaveAttribute("href", "/sign-in?next=%2Fverify")
  })

  it("offers a new link to an unknown reader when the page has no token", () => {
    const { onResend } = renderView({ link: { status: "no_token" } })

    expect(
      screen.getByText(
        "Open the link we emailed you, or send yourself a new one."
      )
    ).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Send a new link" }))
    expect(onResend).toHaveBeenCalledOnce()
  })

  it("announces any other failure with its reference and a retry", () => {
    const { onRetry } = renderView({
      link: {
        status: "failed",
        detail: "Something went wrong on our side.",
        reference: "req_01j9",
      },
    })

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Something went wrong on our side."
    )
    expect(screen.getByRole("alert")).toHaveTextContent("Reference req_01j9")
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    expect(onRetry).toHaveBeenCalledOnce()
  })

  it("disables the resend action while it is in flight", () => {
    renderView({
      link: { status: "expired" },
      reader: signedIn,
      resend: { status: "sending" },
    })

    expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled()
  })

  it("says plainly where a resent link went when the address is known", () => {
    renderView({
      link: { status: "no_token" },
      reader: signedIn,
      resend: { status: "sent" },
    })

    expect(screen.getByRole("status")).toHaveTextContent(
      "New link sent to ada@example.com."
    )
    expect(
      screen.queryByRole("button", { name: "Send a new link" })
    ).not.toBeInTheDocument()
  })

  it("confirms a resent link without promising more than the API did when the address is not known", () => {
    renderView({ link: { status: "no_token" }, resend: { status: "sent" } })

    expect(screen.getByRole("status")).toHaveTextContent(
      "If your address still needs confirming, a new link is on its way."
    )
  })

  it("asks a reader whose session ended to sign in before resending", () => {
    renderView({
      link: { status: "expired" },
      reader: signedIn,
      resend: { status: "signed_out", signInHref: "/sign-in?next=%2Fverify" },
    })

    expect(
      screen.getByText("Sign in to send yourself a new link.")
    ).toBeInTheDocument()
    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/sign-in?next=%2Fverify"
    )
  })

  it("announces a failed resend and keeps the action", () => {
    renderView({
      link: { status: "expired" },
      reader: signedIn,
      resend: { status: "failed", detail: "The mail queue is unavailable." },
    })

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The mail queue is unavailable."
    )
    expect(
      screen.getByRole("button", { name: "Send a new link" })
    ).toBeEnabled()
  })
})
