import { render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { projectRecordFixtures } from "../fixtures"

import { ProjectOverview } from "./project-overview"

/**
 * A Project's overview (scope 03): its record under Details, then whatever
 * the product puts on it, passed as `children`, and nothing more.
 */

const [, active, archived] = projectRecordFixtures

describe("ProjectOverview", () => {
  it("shows the Project's record under Details", () => {
    render(<ProjectOverview project={active!} />)

    const details = screen.getByRole("region", { name: "Details" })
    expect(
      within(details)
        .getAllByRole("term")
        .map((term) => term.textContent)
    ).toEqual(["Slug", "State", "Created", "Last changed"])
    expect(within(details).getByText("checkout-v2")).toBeInTheDocument()
    expect(within(details).getByText("Active")).toBeInTheDocument()
    expect(
      [...details.querySelectorAll("time")].map((time) => time.dateTime)
    ).toEqual([active!.created_at, active!.updated_at])
  })

  it("says an archived Project is archived", () => {
    render(<ProjectOverview project={archived!} />)

    expect(
      within(screen.getByRole("region", { name: "Details" })).getByText(
        "Archived"
      )
    ).toBeInTheDocument()
  })

  it("puts what the product adds below the record, and shows the record alone without it", () => {
    const { unmount } = render(<ProjectOverview project={active!} />)
    expect(screen.getAllByRole("region")).toHaveLength(1)
    unmount()

    render(
      <ProjectOverview project={active!}>
        <section aria-label="Milestones" />
      </ProjectOverview>
    )
    expect(
      screen
        .getAllByRole("region")
        .map((region) => region.getAttribute("aria-label"))
    ).toEqual(["Details", "Milestones"])
  })
})
