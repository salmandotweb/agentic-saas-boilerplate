import { render, screen } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { __camel__Fixtures } from "../fixtures"
import { __Pascal__List } from "./__kebab__-list"

const [first] = __camel__Fixtures

describe("__Pascal__List", () => {
  it("lists the Workspace's __humans__ from the API, with when each began", () => {
    render(<__Pascal__List __camels__={__camel__Fixtures} />)

    for (const __camel__ of __camel__Fixtures) {
      expect(
        screen.getByRole("heading", { name: __camel__.name })
      ).toBeInTheDocument()
    }
    expect(screen.getByText("21 Sept")).toBeInTheDocument()
    expect(screen.getByText("22 Sept")).toBeInTheDocument()
  })

  it("opens each __human__ by its id alone", () => {
    render(<__Pascal__List __camels__={[first!]} />)

    expect(screen.getByRole("link", { name: first!.name })).toHaveAttribute(
      "href",
      `/__kebabs__/${first!.id}`
    )
  })

  it("says what to do with none: create the first, where the reader may", () => {
    render(
      <__Pascal__List
        __camels__={[]}
        createAction={<button type="button">New __human__</button>}
      />
    )

    expect(screen.getByText("No __humans__ yet")).toBeInTheDocument()
    expect(
      screen.getByText("Create the first __human__ for this workspace.")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "New __human__" })
    ).toBeInTheDocument()
  })

  it("names who can create one to a reader who cannot", () => {
    render(<__Pascal__List __camels__={[]} />)

    expect(
      screen.getByText("Ask a member, an admin or the owner to create one.")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button")).toBeNull()
  })
})
