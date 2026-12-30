import { Injectable } from "@nestjs/common"
import { ID_PREFIXES } from "@acme/shared/types/ids"
import { z } from "zod"

import { wireId } from "../../../common/http/wire-id.js"
import { ProjectsRepository } from "../../projects/projects.repository.js"
import type { Permission } from "../../workspaces/core/roles.js"
import type { ChatTool, ChatToolContext, ChatToolResult } from "./chat-tool.js"

/** The most Projects one call hands the model. */
const MAX_PROJECTS = 50

export const listProjectsInputSchema = z.strictObject({
  query: z
    .string()
    .trim()
    .max(100)
    .optional()
    .describe("Part of a project's name to look for. Omit to list all."),
  state: z
    .enum(["active", "archived", "all"])
    .default("active")
    .describe("Which projects: active ones (the default), archived, or all."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(MAX_PROJECTS)
    .default(20)
    .describe("The most projects to return."),
})

export type ListProjectsInput = z.infer<typeof listProjectsInputSchema>

/**
 * The example tool (scope 11): the Workspace's Projects, by name and state,
 * for the model to answer questions about the team's work. It reads through
 * `ProjectsRepository` inside the scope `ChatToolRegistry` opened, so it
 * sees the reply's Workspace and no other, and it runs only for a Member who
 * holds `project:read`.
 */
@Injectable()
export class ListProjectsTool implements ChatTool<ListProjectsInput> {
  readonly name = "list_projects"
  readonly title = "Looked up projects"
  readonly description =
    "Lists the projects of the member's workspace, newest first, optionally filtered by part of the name and by state. Use it when the member asks about their projects."
  readonly input = listProjectsInputSchema
  readonly permission: Permission = "project:read"

  constructor(private readonly projects: ProjectsRepository) {}

  async run(
    input: ListProjectsInput,
    context: ChatToolContext
  ): Promise<ChatToolResult> {
    // One more than asked for says whether there are more.
    const rows = await this.projects.searchInWorkspace(context.workspaceId, {
      query: input.query,
      state: input.state,
      take: input.limit + 1,
    })
    const shown = rows.slice(0, input.limit)
    const more = rows.length > shown.length
    return {
      output: {
        projects: shown.map((project) => ({
          id: wireId(ID_PREFIXES.project, project.id),
          name: project.name,
          slug: project.slug,
          description: project.description,
          state: project.archivedAt ? "archived" : "active",
          created_at: project.createdAt.toISOString(),
        })),
        has_more: more,
      },
      summary: summaryOf(shown.length, more, input.query),
    }
  }
}

function summaryOf(count: number, more: boolean, query: string | undefined) {
  const matching = query ? ` matching “${query}”` : ""
  if (count === 0) return `Found no projects${matching}`
  const noun = count === 1 ? "project" : "projects"
  return `Found ${more ? "the first " : ""}${count} ${noun}${matching}`
}
