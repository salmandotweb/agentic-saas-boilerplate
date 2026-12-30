import { fireEvent, render, screen } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { ServiceTokensView } from "./service-tokens-settings"

const tokenProps = {
  workspaceId: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
  tokens: [],
  canManage: true,
  onCreate: vi.fn(),
  onRevoke: vi.fn(async () => undefined),
  onRetry: vi.fn(),
  onDismissSecret: vi.fn(),
}

describe("ServiceTokensView (scope 05)", () => {
  it("creates tokens with only the explicitly selected permissions", () => {
    const create = vi.fn()
    render(<ServiceTokensView {...tokenProps} onCreate={create} />)
    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Build pipeline" },
    })
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Create and edit projects" })
    )
    fireEvent.click(screen.getByRole("button", { name: "Create token" }))
    expect(create).toHaveBeenCalledWith({
      name: "Build pipeline",
      scopes: ["projects:read", "projects:write"],
      expires_in_days: 30,
    })
  })
  it("keeps the one-time token selectable and blocks another creation until it is saved", () => {
    const dismiss = vi.fn()
    const { rerender } = render(
      <ServiceTokensView
        {...tokenProps}
        secret="one-time-secret"
        onDismissSecret={dismiss}
      />
    )
    const secret = screen.getByRole("textbox", { name: "New service token" })
    expect(secret).toHaveAttribute("readonly")
    expect(secret).toHaveValue("one-time-secret")
    expect(
      screen.getByRole("button", { name: "Copy New service token" })
    ).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Create token" })).toBeDisabled()
    fireEvent.click(screen.getByRole("button", { name: "I saved my token" }))
    expect(dismiss).toHaveBeenCalledOnce()
    rerender(<ServiceTokensView {...tokenProps} secret={null} />)
    expect(
      screen.queryByRole("textbox", { name: "New service token" })
    ).not.toBeInTheDocument()
  })
  it("shows the workspace ID beside a new token, each with its own copy button", () => {
    render(<ServiceTokensView {...tokenProps} secret="one-time-secret" />)
    expect(screen.getByLabelText("Workspace ID")).toHaveValue(
      tokenProps.workspaceId
    )
    expect(
      screen.getByRole("button", { name: "Copy Workspace ID" })
    ).toBeInTheDocument()
    expect(
      screen.getByText("API requests need this ID as well as the token.")
    ).toBeInTheDocument()
  })
  it("shows no workspace ID until there is a token to use it with", () => {
    render(<ServiceTokensView {...tokenProps} />)
    expect(screen.queryByLabelText("Workspace ID")).toBeNull()
  })
  it("keeps token controls unavailable to non-admins", () => {
    render(<ServiceTokensView {...tokenProps} canManage={false} />)
    expect(
      screen.queryByRole("button", { name: "Create token" })
    ).not.toBeInTheDocument()
    expect(
      screen.getByText("An admin can manage service tokens.")
    ).toBeInTheDocument()
  })
})
