import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { LEGAL_PAGES, legalLink } from "@/features/legal/content"
import { LEGAL_ROUTES } from "@/lib/routes"

import { SignInForm } from "./sign-in-form"

/** What the page hands down once both legal pages are published. */
const LEGAL_LINKS = LEGAL_PAGES.map(legalLink)

function renderForm(overrides: Partial<Parameters<typeof SignInForm>[0]> = {}) {
  const props = {
    status: "idle" as const,
    serverErrors: {},
    failure: null,
    signUpHref: "/sign-up?next=%2Fsettings%2Fmembers",
    resetHref: "/reset",
    onSubmit: vi.fn(),
    ...overrides,
  }
  return { ...props, ...render(<SignInForm {...props} />) }
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

describe("SignInForm", () => {
  it("labels both fields for password managers and posts, never gets", () => {
    renderForm()

    expect(screen.getByLabelText("Email")).toHaveAttribute(
      "autocomplete",
      "email"
    )
    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "autocomplete",
      "current-password"
    )
    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "type",
      "password"
    )
    // A submit before hydration must not put the password in the URL.
    expect(
      screen.getByRole("button", { name: "Sign in" }).closest("form")
    ).toHaveAttribute("method", "post")
  })

  it("sends the email, lower-cased by the shared schema, and the password", () => {
    const props = renderForm()

    fill("Email", "  Ada@Example.com ")
    fill("Password", "correct horse battery staple")
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }))

    expect(props.onSubmit).toHaveBeenCalledWith({
      email: "ada@example.com",
      password: "correct horse battery staple",
    })
  })

  it("refuses an invalid form in the browser, under its fields, without sending", () => {
    const props = renderForm()

    fill("Email", "not-an-address")
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }))

    expect(props.onSubmit).not.toHaveBeenCalled()
    expect(screen.getByLabelText("Email")).toHaveAttribute(
      "aria-invalid",
      "true"
    )
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument()
    expect(screen.getByText("Enter a password.")).toBeInTheDocument()
  })

  it("shows the API's refusal above the form", () => {
    renderForm({
      failure: "That email and password do not match an account.",
    })

    expect(screen.getByRole("alert")).toHaveTextContent(
      "That email and password do not match an account."
    )
  })

  it("says why the account sent the reader here, as a status above the form", () => {
    renderForm({ notice: "Your account was deleted." })

    expect(screen.getByRole("status")).toHaveTextContent(
      "Your account was deleted."
    )
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    // No greeting beside it: "Welcome back." would contradict it.
    expect(screen.queryByText("Welcome back.")).not.toBeInTheDocument()
  })

  it("lets a refusal take the notice's place", () => {
    renderForm({
      notice: "You were signed out on every browser.",
      failure: "That email and password do not match an account.",
    })

    expect(
      screen.queryByText("You were signed out on every browser.")
    ).not.toBeInTheDocument()
    expect(screen.getByRole("alert")).toHaveTextContent(
      "That email and password do not match an account."
    )
  })

  it("puts the API's field message under its field", () => {
    renderForm({ serverErrors: { email: "Enter a valid email address." } })

    expect(screen.getByLabelText("Email")).toHaveAccessibleDescription(
      "Enter a valid email address."
    )
  })

  it("holds the action while the request is in flight", () => {
    renderForm({ status: "submitting" })

    expect(screen.getByRole("button", { name: "Signing in…" })).toBeDisabled()
    expect(
      screen
        .getByRole("heading", { name: "Sign in to Acme" })
        .closest("[aria-busy]")
    ).toHaveAttribute("aria-busy", "true")
  })

  it("keeps the card to a title and a short greeting", () => {
    renderForm()

    expect(
      screen.getByRole("heading", { name: "Sign in to Acme" })
    ).toBeInTheDocument()
    expect(screen.getByText("Welcome back.")).toBeInTheDocument()
  })

  it("offers sign-up, carrying next, and the password reset", () => {
    renderForm()

    expect(
      screen.getByRole("link", { name: "Create an account" })
    ).toHaveAttribute("href", "/sign-up?next=%2Fsettings%2Fmembers")
    expect(
      screen.getByRole("link", { name: "Forgot your password?" })
    ).toHaveAttribute("href", "/reset")
  })

  it("names the legal pages it is handed, once, under the provider button and the form", () => {
    renderForm({
      legalLinks: LEGAL_LINKS,
      providers: <button type="button">Continue with GitHub</button>,
    })

    const lines = screen.getAllByText(/^By continuing/)
    expect(lines).toHaveLength(1)
    const [consent] = lines
    expect(consent).toHaveTextContent(
      "By continuing, you agree to the Terms of Service and Privacy Policy."
    )
    expect(
      within(consent!).getByRole("link", { name: "Terms of Service" })
    ).toHaveAttribute("href", LEGAL_ROUTES.terms)
    expect(
      within(consent!).getByRole("link", { name: "Privacy Policy" })
    ).toHaveAttribute("href", LEGAL_ROUTES.privacy)
    for (const action of [
      screen.getByRole("button", { name: "Continue with GitHub" }),
      screen.getByRole("button", { name: "Sign in" }),
    ]) {
      expect(
        action.compareDocumentPosition(consent!) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    }
  })

  it("says nothing about agreeing when it is handed no legal page", () => {
    const { container } = renderForm({
      providers: <button type="button">Continue with GitHub</button>,
    })

    expect(screen.queryByText(/you agree/)).not.toBeInTheDocument()
    expect(container.querySelector('[data-slot="legal-consent"]')).toBeNull()
    expect(
      screen.queryByRole("link", { name: "Privacy Policy" })
    ).not.toBeInTheDocument()
  })
})
