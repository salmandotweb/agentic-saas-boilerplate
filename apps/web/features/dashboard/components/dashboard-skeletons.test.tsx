import { render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import {
  OverviewPanelSkeleton,
  RecentProjectsSkeleton,
} from "./dashboard-skeletons"

describe("the dashboard's panel skeletons", () => {
  it("draw the overview as a busy region of three tiles", () => {
    const { container } = render(<OverviewPanelSkeleton />)
    const status = screen.getByRole("status")
    expect(status).toHaveTextContent("Loading the overview")
    expect(status.closest("[aria-busy]")).toHaveAttribute("aria-busy", "true")
    expect(container.querySelectorAll('[data-slot="card"]')).toHaveLength(3)
  })

  it("draw recent projects under their label, one row a project", () => {
    render(<RecentProjectsSkeleton />)
    const region = screen.getByRole("region", { name: "Recent projects" })
    expect(region).toHaveAttribute("aria-busy", "true")
    expect(within(region).getByRole("status")).toHaveTextContent(
      "Loading recent projects"
    )
    expect(within(region).getAllByRole("listitem")).toHaveLength(3)
  })
})
