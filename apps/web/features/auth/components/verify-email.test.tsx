import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api"

/**
 * `/verify` after a dead link (scope 01): a signed-out reader is sent to sign
 * in with `/verify?expired=1` as `next`, and lands on the same card — the
 * link no longer works, and a new one is a click away — rather than on one
 * telling them to open the dead link again. The two mutations are stubbed at
 * their hooks, and the router at `next/navigation`.
 */

const verify = vi.hoisted(() => ({
  state: { isSuccess: false, isError: false, error: null as unknown },
  mutate: vi.fn(),
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn() }),
}))
vi.mock("../hooks/use-verify-email", () => ({
  useVerifyEmail: () => ({ ...verify.state, mutate: verify.mutate }),
  useResendVerification: () => ({
    isPending: false,
    isSuccess: false,
    isError: false,
    error: null,
    mutate: vi.fn(),
  }),
}))

const { VerifyEmail } = await import("./verify-email")

beforeEach(() => {
  verify.state = { isSuccess: false, isError: false, error: null }
  verify.mutate.mockReset()
})

describe("VerifyEmail, after a dead link", () => {
  it("sends a signed-out reader to sign in and back to the dead link's card", () => {
    verify.state = {
      isSuccess: false,
      isError: true,
      error: new ApiError(404, "not_found", "That link is no longer valid."),
    }
    render(<VerifyEmail token="spent" next={null} account={null} />)

    expect(
      screen.getByRole("heading", { name: "This link no longer works" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Sign in to get a new link" })
    ).toHaveAttribute("href", "/sign-in?next=%2Fverify%3Fexpired%3D1")
  })

  it("tells the reader back from sign-in the link no longer works, and offers a new one", () => {
    render(
      <VerifyEmail
        token={null}
        next={null}
        expired
        account={{ email: "ada@example.com", verified: false }}
      />
    )

    expect(
      screen.getByRole("heading", { name: "This link no longer works" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Send a new link" })
    ).toBeInTheDocument()
    // Never "open it" again: that link is the dead one.
    expect(screen.queryByText(/Open it/)).toBeNull()
  })

  it("says the address is confirmed when it already is, whatever the link was", () => {
    render(
      <VerifyEmail
        token={null}
        next={null}
        expired
        account={{ email: "ada@example.com", verified: true }}
      />
    )

    expect(
      screen.getByRole("heading", { name: "Email already confirmed" })
    ).toBeInTheDocument()
  })

  it("keeps a first visit with no link as it was", () => {
    render(
      <VerifyEmail
        token={null}
        next={null}
        account={{ email: "ada@example.com", verified: false }}
      />
    )

    expect(
      screen.getByRole("heading", { name: "Verify your email" })
    ).toBeInTheDocument()
  })
})
