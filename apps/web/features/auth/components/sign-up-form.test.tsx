import { fireEvent, render, screen, within } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { LEGAL_PAGES, legalLink } from "@/features/legal/content"
import { LEGAL_ROUTES } from "@/lib/routes"

import { SignUpForm } from "./sign-up-form"

/** What the page hands down once both legal pages are published. */
const LEGAL_LINKS = LEGAL_PAGES.map(legalLink)

function renderForm(overrides: Partial<Parameters<typeof SignUpForm>[0]> = {}) {
  const props = {
    status: "idle" as const,
    serverErrors: {},
    failure: null,
    signInHref: "/sign-in",
    onSubmit: vi.fn(),
    ...overrides,
  }
  return { ...props, ...render(<SignUpForm {...props} />) }
}

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

describe("SignUpForm", () => {
  it("asks for a name, an email and a new password, with the right autocomplete", () => {
    renderForm()

    expect(screen.getByLabelText("Name")).toHaveAttribute(
      "autocomplete",
      "name"
    )
    expect(screen.getByLabelText("Work email")).toHaveAttribute(
      "autocomplete",
      "email"
    )
    expect(screen.getByLabelText("Password")).toHaveAttribute(
      "autocomplete",
      "new-password"
    )
    expect(
      screen.getByRole("button", { name: "Create account" }).closest("form")
    ).toHaveAttribute("method", "post")
  })

  it("sends the three fields through the shared schema", () => {
    const props = renderForm()

    fill("Name", " Ada Okafor ")
    fill("Work email", "Ada@Example.com")
    fill("Password", "correct horse battery staple")
    fireEvent.click(screen.getByRole("button", { name: "Create account" }))

    expect(props.onSubmit).toHaveBeenCalledWith({
      name: "Ada Okafor",
      email: "ada@example.com",
      password: "correct horse battery staple",
    })
  })

  it("refuses an empty form in the browser, field by field", () => {
    const props = renderForm()

    fireEvent.click(screen.getByRole("button", { name: "Create account" }))

    expect(props.onSubmit).not.toHaveBeenCalled()
    expect(screen.getByText("Enter a name.")).toBeInTheDocument()
    expect(screen.getByText("Enter a valid email address.")).toBeInTheDocument()
    expect(screen.getByText("Enter a password.")).toBeInTheDocument()
  })

  it("says in plain words what signing up gives", () => {
    renderForm()

    expect(
      screen.getByText("Your workspace is ready the moment you sign up.")
    ).toBeInTheDocument()
  })

  it("tells someone who came from an invitation what the account is for", () => {
    renderForm({ invited: true })

    expect(
      screen.getByText("Create an account to accept your invitation.")
    ).toBeInTheDocument()
    expect(
      screen.queryByText("Your workspace is ready the moment you sign up.")
    ).toBeNull()
  })

  it("states the password rule under the field before the first submit", () => {
    renderForm()

    expect(screen.getByLabelText("Password")).toHaveAccessibleDescription(
      "At least 8 characters. Not your email or a common password."
    )
  })

  it("puts the API's password rule and an address in use under their fields", () => {
    renderForm({
      serverErrors: {
        password: "Use at least 8 characters.",
        email: "An account already uses that email address.",
      },
    })

    expect(screen.getByLabelText("Password")).toHaveAccessibleDescription(
      "Use at least 8 characters."
    )
    expect(
      screen.queryByText(
        "At least 8 characters. Not your email or a common password."
      )
    ).not.toBeInTheDocument()
    expect(screen.getByLabelText("Work email")).toHaveAccessibleDescription(
      "An account already uses that email address."
    )
  })

  it("offers sign-in and a reset under an address that already has an account", () => {
    renderForm({
      serverErrors: { email: "An account already uses that email address." },
      emailInUse: true,
      signInHref: "/sign-in?next=%2Finvite%2Ftok",
      resetHref: "/reset",
    })

    expect(
      screen.getByRole("link", { name: "Sign in instead" })
    ).toHaveAttribute("href", "/sign-in?next=%2Finvite%2Ftok")
    expect(
      screen.getByRole("link", { name: "Reset password" })
    ).toHaveAttribute("href", "/reset")
  })

  it("drops the way on once the browser refuses the address it was about", () => {
    renderForm({
      serverErrors: { email: "An account already uses that email address." },
      emailInUse: true,
    })

    fill("Work email", "not-an-address")
    fireEvent.click(screen.getByRole("button", { name: "Create account" }))

    expect(screen.getByLabelText("Work email")).toHaveAccessibleDescription(
      "Enter a valid email address."
    )
    expect(
      screen.queryByRole("link", { name: "Sign in instead" })
    ).not.toBeInTheDocument()
  })

  it("offers no way on for an address the API did not refuse as in use", () => {
    renderForm({ serverErrors: { email: "Enter a valid email address." } })

    expect(
      screen.queryByRole("link", { name: "Sign in instead" })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole("link", { name: "Reset password" })
    ).not.toBeInTheDocument()
  })

  it("holds the action while the account is created", () => {
    renderForm({ status: "submitting" })

    expect(
      screen.getByRole("button", { name: "Creating your account…" })
    ).toBeDisabled()
  })

  it("links to sign-in", () => {
    renderForm({ signInHref: "/sign-in?next=%2Finvite%2Ftok" })

    expect(screen.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      "/sign-in?next=%2Finvite%2Ftok"
    )
  })

  it("names the published legal pages in one line, each linked in a new tab", () => {
    renderForm({ legalLinks: LEGAL_LINKS })

    const consent = screen.getByText(/^By continuing/)
    expect(consent).toHaveTextContent(
      "By continuing, you agree to the Terms of Service and Privacy Policy."
    )
    const terms = within(consent).getByRole("link", {
      name: "Terms of Service",
    })
    const privacy = within(consent).getByRole("link", {
      name: "Privacy Policy",
    })
    expect(terms).toHaveAttribute("href", LEGAL_ROUTES.terms)
    expect(privacy).toHaveAttribute("href", LEGAL_ROUTES.privacy)
    // A new tab, so what the reader has typed is still in the form.
    expect(terms).toHaveAttribute("target", "_blank")
    expect(privacy).toHaveAttribute("target", "_blank")
  })

  it("names only the page that is published when the other is a draft", () => {
    renderForm({ legalLinks: LEGAL_LINKS.slice(1) })

    expect(screen.getByText(/^By continuing/)).toHaveTextContent(
      "By continuing, you agree to the Privacy Policy."
    )
    expect(
      screen.queryByRole("link", { name: "Terms of Service" })
    ).not.toBeInTheDocument()
  })

  it("says nothing about agreeing while no legal page is published", () => {
    const { container } = renderForm()

    expect(screen.queryByText(/you agree/)).not.toBeInTheDocument()
    expect(container.querySelector('[data-slot="legal-consent"]')).toBeNull()
    // Nothing is left where the line would be: no empty paragraph to space.
    for (const paragraph of container.querySelectorAll("p")) {
      expect(paragraph).not.toBeEmptyDOMElement()
    }
    expect(
      screen.queryByRole("link", { name: "Privacy Policy" })
    ).not.toBeInTheDocument()
  })

  it("says it once for the whole card: the provider buttons and the form, on an invitation too", () => {
    renderForm({
      invited: true,
      legalLinks: LEGAL_LINKS,
      providers: <button type="button">Continue with GitHub</button>,
    })

    expect(
      screen.getByText("Create an account to accept your invitation.")
    ).toBeInTheDocument()
    const lines = screen.getAllByText(/^By continuing/)
    expect(lines).toHaveLength(1)
    const [consent] = lines
    for (const action of [
      screen.getByRole("button", { name: "Continue with GitHub" }),
      screen.getByRole("button", { name: "Create account" }),
    ]) {
      expect(
        action.compareDocumentPosition(consent!) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
    }
  })
})
