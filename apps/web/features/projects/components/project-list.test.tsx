import type { Project } from "@acme/shared"
import { render, screen, within } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { ProjectList } from "./project-list"

const firstProject: Project = {
  id: "proj_01j9xk3m4np6q7r8s9t0v1w2x3",
  workspace_id: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
  name: "First project",
  slug: "first-project",
  description: null,
  state: "active",
  created_by: "usr_01j9xk3m4np6q7r8s9t0v1w2x3",
  archived_at: null,
  created_at: "2026-09-21T08:00:00.000Z",
  updated_at: "2026-09-21T08:00:00.000Z",
}

describe("ProjectList", () => {
  it("lists the Workspace's Projects from the API, with when each began", () => {
    render(
      <ProjectList
        view="active"
        projects={[
          firstProject,
          {
            ...firstProject,
            id: "proj_01j9xk3m4np6q7r8s9t0v1w2x4",
            name: "Checkout v2",
            description: "Fewer abandoned checkouts.",
          },
        ]}
      />
    )

    expect(
      screen.getByRole("heading", { name: "First project" })
    ).toBeInTheDocument()
    expect(screen.getByText("Fewer abandoned checkouts.")).toBeInTheDocument()
    expect(screen.getAllByText("21 Sept")).toHaveLength(2)
  })

  it("opens each Project's overview by its id", () => {
    render(<ProjectList view="active" projects={[firstProject]} />)

    expect(screen.getByRole("link", { name: /First project/ })).toHaveAttribute(
      "href",
      `/projects/${firstProject.id}`
    )
  })

  it("says when an archived Project was archived, with no badge the view already says", () => {
    render(
      <ProjectList
        view="archived"
        projects={[
          {
            ...firstProject,
            state: "archived",
            archived_at: "2026-09-22T10:00:00.000Z",
          },
        ]}
      />
    )

    const card = screen.getByRole("listitem")
    expect(
      within(card).getByRole("link", { name: "First project" })
    ).toBeInTheDocument()
    expect(
      within(card).queryByText("Archived", { selector: "span" })
    ).toBeNull()
    expect(within(card).getByText(/^Archived/)).toHaveTextContent(
      "Archived 22 Sept"
    )
  })

  it("offers a new project and the archived ones when no active Project remains", () => {
    render(
      <ProjectList
        view="active"
        projects={[]}
        createAction={<button type="button">New project</button>}
      />
    )

    expect(screen.getByText("No active projects")).toBeInTheDocument()
    expect(
      screen.getByText("Create a project to give your team a place to work.")
    ).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "New project" })
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "See archived projects" })
    ).toHaveAttribute("href", "/projects?state=archived")
  })

  it("tells a viewer, who cannot create one, who can", () => {
    render(<ProjectList view="active" projects={[]} />)

    expect(
      screen.getByText("Ask a member, an admin or the owner to create one.")
    ).toBeInTheDocument()
    expect(screen.queryByText(/^Create a project/)).not.toBeInTheDocument()
  })

  it("points back to the active Projects from an empty archive", () => {
    render(<ProjectList view="archived" projects={[]} />)

    expect(screen.getByText("No archived projects")).toBeInTheDocument()
    expect(
      screen.getByText(
        "Archived projects stay here, read-only, until an admin restores them."
      )
    ).toBeInTheDocument()
    expect(
      screen.getByRole("link", { name: "Back to active projects" })
    ).toHaveAttribute("href", "/projects")
  })
})
