import { fireEvent, render, screen, within } from "@testing-library/react"
import { Suspense, use, useState } from "react"
import { describe, expect, it, vi } from "vitest"

import { ApiError } from "@/lib/api"
import { carryRefusal } from "@/lib/failure"

import { PanelError } from "./panel-error"
import { RouteError } from "./route-error"

/**
 * Scope 08's "Skeletons, error boundaries, 404, 403" row, as the reader meets
 * it: a failing route or panel quotes a reference — the API's request id,
 * else Next's digest — and retries; a `403` names the role it needs and who
 * can grant it, and is not retried.
 */

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}))

const viewerRefused = new ApiError(
  403,
  "forbidden",
  "Only admins and the owner can do this. You're a viewer.",
  "req_403"
)

describe("RouteError", () => {
  it("quotes the digest of a failure a Server Component threw", () => {
    const retry = vi.fn()
    render(
      <RouteError
        error={Object.assign(new Error("fetch failed"), { digest: "123" })}
        retry={retry}
        what="Projects"
      />
    )

    const alert = screen.getByRole("alert")
    expect(
      within(alert).getByRole("heading", { name: "Projects did not load" })
    ).toBeInTheDocument()
    expect(alert).toHaveTextContent(
      "Nothing was changed. Try again, or send support the reference below."
    )
    expect(within(alert).getByText("Reference 123")).toBeInTheDocument()
    // "support" is the way to reach it, with the reference as the subject.
    expect(
      within(alert).getByRole("link", { name: "support" })
    ).toHaveAttribute(
      "href",
      "mailto:support@acme.test?subject=Reference%20123"
    )
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }))
    expect(retry).toHaveBeenCalledOnce()
  })

  it("says it is trying again until the route has been read again", async () => {
    // The route's read again, as Next runs it: a transition that waits on
    // the segment, which here never answers.
    const pending = new Promise<never>(() => {})
    function Segment({ attempt }: { attempt: number }) {
      if (attempt > 0) use(pending)
      return null
    }
    function Route() {
      const [attempt, setAttempt] = useState(0)
      return (
        <>
          <RouteError
            error={Object.assign(new Error("fetch failed"), { digest: "1" })}
            retry={() => setAttempt((n) => n + 1)}
          />
          <Suspense fallback={null}>
            <Segment attempt={attempt} />
          </Suspense>
        </>
      )
    }
    render(<Route />)

    fireEvent.click(screen.getByRole("button", { name: "Try again" }))

    const retrying = await screen.findByRole("button", {
      name: "Trying again…",
    })
    expect(retrying).toBeDisabled()
    expect(screen.getByRole("alert")).toHaveAttribute("aria-busy", "true")
  })

  it("calls itself a page when it is not told what failed, in plain words", () => {
    render(
      <RouteError
        error={new ApiError(500, "internal", "Something broke.", null)}
        retry={vi.fn()}
      />
    )

    const alert = screen.getByRole("alert")
    expect(
      within(alert).getByRole("heading", {
        level: 1,
        name: "This page did not load",
      })
    ).toBeInTheDocument()
    // No reference to point at, so it does not point at one.
    expect(alert).toHaveTextContent(
      "Nothing was changed. Try again, or contact support if it keeps failing."
    )
    expect(alert).not.toHaveTextContent("Reference")
    expect(
      within(alert).getByRole("link", { name: "support" })
    ).toHaveAttribute("href", "mailto:support@acme.test")
    // Every screen shows this: no internal words.
    expect(alert.textContent).not.toMatch(/tenant|row-level|exception|read/i)
  })

  it("quotes the API's request id for an ApiError the browser caught", () => {
    render(
      <RouteError
        error={new ApiError(500, "internal", "Something broke.", "req_500")}
        retry={vi.fn()}
      />
    )
    expect(screen.getByText("Reference req_500")).toBeInTheDocument()
  })

  it("names the role a 403 needs and who can grant it, with no retry", () => {
    render(
      <RouteError error={viewerRefused} retry={vi.fn()} what="The members" />
    )

    const alert = screen.getByRole("alert")
    expect(
      within(alert).getByRole("heading", {
        name: "No access to this page",
      })
    ).toBeInTheDocument()
    expect(
      within(alert).getByText(
        "Only admins and the owner can do this. You're a viewer."
      )
    ).toBeInTheDocument()
    expect(
      within(alert).getByRole("link", { name: "Ask an admin or the owner" })
    ).toHaveAttribute("href", "/settings/members")
    expect(within(alert).getByText("Reference req_403")).toBeInTheDocument()
    expect(within(alert).queryByRole("button", { name: "Try again" })).toBe(
      null
    )
  })

  it("names the role a 403 needs when a Server Component's read met it", () => {
    // What `withSession` stamps, as Next hands it over: a bare Error whose
    // digest is all that is left of the ApiError.
    const { digest } = carryRefusal(
      new ApiError(
        403,
        "forbidden",
        "Only admins and the owner can do this. You're a viewer.",
        "req_403"
      )
    )
    render(
      <RouteError
        error={Object.assign(new Error("stripped in production"), { digest })}
        retry={vi.fn()}
        what="The members"
      />
    )

    const alert = screen.getByRole("alert")
    expect(
      within(alert).getByRole("heading", {
        name: "No access to this page",
      })
    ).toBeInTheDocument()
    expect(
      within(alert).getByText(
        "Only admins and the owner can do this. You're a viewer."
      )
    ).toBeInTheDocument()
    expect(within(alert).getByText("Reference req_403")).toBeInTheDocument()
    expect(within(alert).queryByRole("button", { name: "Try again" })).toBe(
      null
    )
  })
})

describe("PanelError", () => {
  it("keeps a failure to its panel and tries that panel again", () => {
    const retry = vi.fn()
    render(
      <PanelError
        what="Projects"
        failure={{ reference: "req_9", refusal: null }}
        onRetry={retry}
      />
    )

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("Projects did not load")
    expect(alert).toHaveTextContent("The rest of the page still works.")
    expect(within(alert).getByText("Reference req_9")).toBeInTheDocument()
    fireEvent.click(within(alert).getByRole("button", { name: "Try again" }))
    expect(retry).toHaveBeenCalledOnce()
  })

  it("is busy while it tries again", () => {
    render(
      <PanelError
        what="Getting started"
        failure={{ reference: null, refusal: null }}
        retrying
        onRetry={vi.fn()}
      />
    )

    const alert = screen.getByRole("alert")
    expect(alert).toHaveAttribute("aria-busy", "true")
    expect(
      within(alert).getByRole("button", { name: "Trying again…" })
    ).toBeDisabled()
    expect(alert).not.toHaveTextContent("Reference")
  })

  it("names the role a refused panel needs, and offers no retry", () => {
    render(
      <PanelError
        what="Invitations"
        failure={{
          reference: "req_403",
          refusal: "Only admins and the owner can do this. You're a viewer.",
        }}
        onRetry={vi.fn()}
      />
    )

    const alert = screen.getByRole("alert")
    expect(alert).toHaveTextContent("No access to this section")
    expect(alert).toHaveTextContent(
      "Only admins and the owner can do this. You're a viewer."
    )
    expect(within(alert).queryByRole("button")).toBe(null)
    expect(
      within(alert).getByRole("link", { name: "Ask an admin or the owner" })
    ).toBeInTheDocument()
  })
})
