import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"

import { sessionFixture, verifiedSessionFixture } from "../fixtures"

const api = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  api,
}))

const { VerifyEmailNotice, VerifyEmailNoticeView } =
  await import("./verify-email-notice")

describe("VerifyEmailNotice", () => {
  function renderNotice(user: typeof sessionFixture.user) {
    return render(
      <QueryClientProvider client={new QueryClient()}>
        <VerifyEmailNotice user={user} />
      </QueryClientProvider>
    )
  }

  it("shows while the address is unconfirmed, and Resend queues one link", async () => {
    api.mockResolvedValue(undefined)
    renderNotice(sessionFixture.user)

    fireEvent.click(screen.getByRole("button", { name: "Resend link" }))

    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("New link sent.")
    )
    expect(api).toHaveBeenCalledOnce()
    expect(api).toHaveBeenCalledWith("/auth/verify/resend", { method: "POST" })
  })

  it("is gone once the address is verified", () => {
    const { container } = renderNotice(verifiedSessionFixture.user)

    expect(
      screen.queryByRole("region", { name: "Email verification" })
    ).not.toBeInTheDocument()
    expect(container).toBeEmptyDOMElement()
  })
})

describe("VerifyEmailNoticeView", () => {
  it("names the address to confirm and why it matters, in one plain sentence", () => {
    render(
      <VerifyEmailNoticeView
        email="ada@example.com"
        resend={{ status: "idle" }}
        onResend={vi.fn()}
      />
    )

    const notice = screen.getByRole("region", { name: "Email verification" })
    // What it blocks, in the reader's words.
    expect(notice).toHaveTextContent(
      "Confirm ada@example.com to invite teammates."
    )
  })

  it("resends the link", () => {
    const onResend = vi.fn()
    render(
      <VerifyEmailNoticeView
        email="ada@example.com"
        resend={{ status: "idle" }}
        onResend={onResend}
      />
    )

    fireEvent.click(screen.getByRole("button", { name: "Resend link" }))
    expect(onResend).toHaveBeenCalledOnce()
  })

  it("holds the action while sending, then announces the mail once", () => {
    const { rerender } = render(
      <VerifyEmailNoticeView
        email="ada@example.com"
        resend={{ status: "sending" }}
        onResend={vi.fn()}
      />
    )
    expect(screen.getByRole("button", { name: "Sending…" })).toBeDisabled()

    rerender(
      <VerifyEmailNoticeView
        email="ada@example.com"
        resend={{ status: "sent" }}
        onResend={vi.fn()}
      />
    )
    expect(screen.getByRole("status")).toHaveTextContent("New link sent.")
    expect(screen.queryByRole("button")).not.toBeInTheDocument()
  })

  it("says why a resend failed", () => {
    render(
      <VerifyEmailNoticeView
        email="ada@example.com"
        resend={{
          status: "failed",
          detail: "Something went wrong on our side.",
        }}
        onResend={vi.fn()}
      />
    )

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Something went wrong on our side."
    )
    expect(screen.getByRole("button", { name: "Resend link" })).toBeEnabled()
  })
})
