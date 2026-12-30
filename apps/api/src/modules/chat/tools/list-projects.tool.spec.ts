import type { ProjectRow } from "../../../database/schema/index.js"
import type { ProjectsRepository } from "../../projects/projects.repository.js"
import { can } from "../../workspaces/core/roles.js"
import {
  listProjectsInputSchema,
  ListProjectsTool,
} from "./list-projects.tool.js"

const WORKSPACE = "01990000-0000-7000-8000-000000000050"
const USER = "01990000-0000-7000-8000-000000000051"
const context = { workspaceId: WORKSPACE, userId: USER }

function aProject(
  index: number,
  overrides: Partial<ProjectRow> = {}
): ProjectRow {
  return {
    id: `01990000-0000-7000-8000-0000000001${String(index).padStart(2, "0")}`,
    workspaceId: WORKSPACE,
    name: `Project ${index}`,
    slug: `project-${index}`,
    description: null,
    createdBy: USER,
    archivedAt: null,
    createdAt: new Date("2026-09-28T10:00:00.000Z"),
    updatedAt: new Date("2026-09-28T10:00:00.000Z"),
    ...overrides,
  } as ProjectRow
}

function setup(rows: ProjectRow[]) {
  const projects = {
    searchInWorkspace: vi.fn(
      async (_workspaceId: string, filter: { take: number }) =>
        rows.slice(0, filter.take)
    ),
  }
  return {
    tool: new ListProjectsTool(projects as unknown as ProjectsRepository),
    projects,
  }
}

describe("listProjectsInputSchema", () => {
  it("defaults to the active projects, twenty at most", () => {
    expect(listProjectsInputSchema.parse({})).toEqual({
      state: "active",
      limit: 20,
    })
  })

  it("takes part of a name, a state and a limit, and nothing else", () => {
    expect(
      listProjectsInputSchema.parse({
        query: "  apollo ",
        state: "archived",
        limit: 5,
      })
    ).toEqual({ query: "apollo", state: "archived", limit: 5 })
    for (const input of [
      { limit: 0 },
      { limit: 51 },
      { limit: 2.5 },
      { state: "deleted" },
      { query: "x".repeat(101) },
      { workspace_id: "ws_another" },
    ]) {
      expect(listProjectsInputSchema.safeParse(input).success).toBe(false)
    }
  })
})

describe("ListProjectsTool", () => {
  it("is a read every member may make, and no more", () => {
    const { tool } = setup([])
    expect(tool.name).toBe("list_projects")
    expect(tool.permission).toBe("project:read")
    expect(can("viewer", tool.permission)).toBe(true)
  })

  it("reads the reply's workspace and hands the model its projects with wire ids", async () => {
    const { tool, projects } = setup([
      aProject(1, { name: "Apollo", description: "Moon landing." }),
      aProject(2, {
        name: "Borealis",
        archivedAt: new Date("2026-10-01T00:00:00.000Z"),
      }),
    ])

    const result = await tool.run(
      { query: "o", state: "all", limit: 20 },
      context
    )

    // The Workspace comes from the reply's context, never from the model.
    expect(projects.searchInWorkspace).toHaveBeenCalledWith(WORKSPACE, {
      query: "o",
      state: "all",
      take: 21,
    })
    expect(result).toEqual({
      output: {
        projects: [
          {
            id: expect.stringMatching(/^proj_/),
            name: "Apollo",
            slug: "project-1",
            description: "Moon landing.",
            state: "active",
            created_at: "2026-09-28T10:00:00.000Z",
          },
          {
            id: expect.stringMatching(/^proj_/),
            name: "Borealis",
            slug: "project-2",
            description: null,
            state: "archived",
            created_at: "2026-09-28T10:00:00.000Z",
          },
        ],
        has_more: false,
      },
      summary: "Found 2 projects matching “o”",
    })
    // Nothing of who made a Project, and no raw UUID, reaches the model.
    expect(JSON.stringify(result.output)).not.toContain(USER)
    expect(JSON.stringify(result.output)).not.toContain(WORKSPACE)
  })

  it("says when there are more than it was asked for", async () => {
    const { tool } = setup([aProject(1), aProject(2), aProject(3)])

    const result = await tool.run({ state: "active", limit: 2 }, context)

    expect(result.output).toMatchObject({ has_more: true })
    expect((result.output as { projects: unknown[] }).projects).toHaveLength(2)
    expect(result.summary).toBe("Found the first 2 projects")
  })

  it.each([
    [0, undefined, "Found no projects"],
    [0, "zeta", "Found no projects matching “zeta”"],
    [1, undefined, "Found 1 project"],
  ])(
    "summarises %i found (query %s) as “%s”",
    async (count, query, summary) => {
      const { tool } = setup(
        Array.from({ length: count }, (_, index) => aProject(index + 1))
      )

      const result = await tool.run(
        { query, state: "active", limit: 20 },
        context
      )

      expect(result.summary).toBe(summary)
    }
  )
})
