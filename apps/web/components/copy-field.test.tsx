import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { CopyField, CopyFieldView } from "./copy-field"

/**
 * A value to take somewhere else: a read-only field and a Copy button that
 * says "Copied" once the value is on the clipboard, and says so when the
 * browser refuses.
 */

const VALUE = "ws_01j9xk3m4np6q7r8s9t0v1w2x3"

function stubClipboard(writeText: (text: string) => Promise<void>) {
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } })
}

describe("CopyFieldView", () => {
  it("shows the value read-only, named by its label, with a button to copy it", () => {
    const onCopy = vi.fn()
    render(<CopyFieldView label="Workspace ID" value={VALUE} onCopy={onCopy} />)

    const field = screen.getByRole("textbox", { name: "Workspace ID" })
    expect(field).toHaveValue(VALUE)
    expect(field).toHaveAttribute("readonly")

    fireEvent.click(screen.getByRole("button", { name: "Copy Workspace ID" }))
    expect(onCopy).toHaveBeenCalledOnce()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("says Copied on the button, and to a screen reader", () => {
    render(
      <CopyFieldView
        label="Workspace ID"
        value={VALUE}
        status="copied"
        onCopy={vi.fn()}
      />
    )

    expect(
      screen.getByRole("button", { name: "Copied Workspace ID" })
    ).toBeInTheDocument()
    expect(screen.getByText("Workspace ID copied")).toHaveAttribute(
      "aria-live",
      "polite"
    )
  })

  it("says so when the browser blocked the copy, and what to do instead", () => {
    render(
      <CopyFieldView
        label="Workspace ID"
        value={VALUE}
        status="failed"
        onCopy={vi.fn()}
      />
    )

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your browser blocked the copy. Select the text and copy it yourself."
    )
    expect(
      screen.getByRole("button", { name: "Copy Workspace ID" })
    ).toBeInTheDocument()
  })

  it("leaves the naming to a visible label when it is given the field's id", () => {
    render(
      <>
        <label htmlFor="token">New service token</label>
        <CopyFieldView
          id="token"
          label="New service token"
          value="secret"
          onCopy={vi.fn()}
        />
      </>
    )

    const field = screen.getByLabelText("New service token")
    expect(field).toHaveValue("secret")
    expect(field).not.toHaveAttribute("aria-label")
  })
})

describe("CopyField", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it("puts the value on the clipboard and says Copied for two seconds", async () => {
    const writeText = vi.fn(async () => undefined)
    stubClipboard(writeText)
    render(<CopyField label="Workspace ID" value={VALUE} />)

    fireEvent.click(screen.getByRole("button", { name: "Copy Workspace ID" }))
    await act(async () => {})

    expect(writeText).toHaveBeenCalledWith(VALUE)
    expect(
      screen.getByRole("button", { name: "Copied Workspace ID" })
    ).toBeInTheDocument()

    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(
      screen.getByRole("button", { name: "Copy Workspace ID" })
    ).toBeInTheDocument()
  })

  it("says the copy was blocked when the browser refuses the clipboard", async () => {
    stubClipboard(async () => {
      throw new Error("NotAllowedError")
    })
    render(<CopyField label="Workspace ID" value={VALUE} />)

    fireEvent.click(screen.getByRole("button", { name: "Copy Workspace ID" }))
    await act(async () => {})

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your browser blocked the copy."
    )
  })

  it("says the same on a page with no clipboard at all", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: undefined })
    render(<CopyField label="Workspace ID" value={VALUE} />)

    fireEvent.click(screen.getByRole("button", { name: "Copy Workspace ID" }))
    await act(async () => {})

    expect(screen.getByRole("alert")).toBeInTheDocument()
  })
})
