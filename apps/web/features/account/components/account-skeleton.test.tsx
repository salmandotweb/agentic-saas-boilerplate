import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { AccountPageSkeleton } from "./account-skeleton"

/**
 * The account's route skeletons: the cards each page then draws, so nothing
 * moves when it arrives, announced once as loading.
 */
describe("AccountPageSkeleton", () => {
  function cards(container: HTMLElement): Element[] {
    return [...(container.firstElementChild?.children ?? [])].filter(
      (child) => child.getAttribute("role") !== "status"
    )
  }

  it("draws /account's Profile and Preferences cards", () => {
    const { container } = render(<AccountPageSkeleton page="profile" />)

    expect(screen.getByRole("status")).toHaveTextContent("Loading")
    expect(container.firstElementChild).toHaveAttribute("aria-busy", "true")
    expect(cards(container)).toHaveLength(2)
  })

  it("draws /account/security's Password and Sessions cards, then the danger zone", () => {
    const { container } = render(<AccountPageSkeleton page="security" />)

    expect(screen.getAllByRole("status")).toHaveLength(1)
    const drawn = cards(container)
    expect(drawn).toHaveLength(3)
    expect(drawn.at(-1)).toHaveClass("border-destructive/40")
  })
})
