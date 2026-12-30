import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api"

/**
 * `/reset` with a dead token (scope 01): the request form comes back with
 * one line saying why, until the reader asks for a new link. The two
 * mutations are stubbed at their hooks, and the router at `next/navigation`.
 */

type RequestState = {
  isPending: boolean
  isSuccess: boolean
  error: unknown
  variables: { email: string } | undefined
}

const request = vi.hoisted(() => ({
  state: {
    isPending: false,
    isSuccess: false,
    error: null,
    variables: undefined,
  } as RequestState,
  mutate: vi.fn(),
  reset: vi.fn(),
}))

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), refresh: vi.fn() }),
}))
vi.mock("../hooks/use-password-reset", () => ({
  useConfirmPasswordReset: () => ({
    isPending: false,
    isSuccess: false,
    isError: true,
    error: new ApiError(404, "not_found", "That link is no longer valid."),
    mutate: vi.fn(),
  }),
  useRequestPasswordReset: () => ({
    ...request.state,
    mutate: request.mutate,
    reset: request.reset,
  }),
}))

const { ResetPassword } = await import("./reset-password")

beforeEach(() => {
  request.state = {
    isPending: false,
    isSuccess: false,
    error: null,
    variables: undefined,
  }
  request.mutate.mockReset()
  request.reset.mockReset()
})

describe("ResetPassword, after a dead link", () => {
  it("says why the form is back, and stops saying it once a new link is asked for", () => {
    const { rerender } = render(<ResetPassword token="spent" />)

    expect(screen.getByRole("alert")).toHaveTextContent(
      "That reset link has expired or was already used."
    )
    fireEvent.change(screen.getByLabelText("Email"), {
      target: { value: "ada@example.com" },
    })
    fireEvent.click(screen.getByRole("button", { name: "Send reset link" }))
    expect(request.mutate).toHaveBeenCalledWith({ email: "ada@example.com" })

    // Sent; then "Use a different email" resets the request alone.
    request.state = {
      ...request.state,
      isSuccess: true,
      variables: { email: "ada@example.com" },
    }
    rerender(<ResetPassword token="spent" />)
    fireEvent.click(
      screen.getByRole("button", { name: "Use a different email" })
    )
    expect(request.reset).toHaveBeenCalledOnce()
    request.state = { ...request.state, isSuccess: false, variables: undefined }
    rerender(<ResetPassword token="spent" />)

    expect(
      screen.getByRole("heading", { name: "Reset your password" })
    ).toBeInTheDocument()
    expect(screen.queryByRole("alert")).toBeNull()
  })
})
