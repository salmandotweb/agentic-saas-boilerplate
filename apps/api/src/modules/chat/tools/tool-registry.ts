import { Inject, Injectable, Logger } from "@nestjs/common"
import { z } from "zod"

import { apiConfig } from "../../../common/api.config.js"
import { TenantScopes } from "../../../common/tenant/tenant-scopes.js"
import type { MemberRole } from "../../../database/schema/enums.js"
import type { ToolDefinition } from "../../ai/core/providers/ai-provider.js"
import { can } from "../../workspaces/core/roles.js"
import { WorkspacesRepository } from "../../workspaces/workspaces.repository.js"
import type { ToolCallResult } from "../core/reply-run.js"
import { CHAT_TOOLS, type ChatTool, type ChatToolContext } from "./chat-tool.js"

/**
 * The least role that reads a conversation, and so a tool's results
 * (`conversation:read`): no tool may need more than it holds.
 */
const READER_FLOOR: MemberRole = "viewer"

/** What the reader is told a call to a tool this deployment does not have is. */
const UNKNOWN_TOOL_TITLE = "Tried a tool"

/**
 * The tools a reply's model may call, and the one way one is run (scope 11):
 *
 * 1. an unknown name, or arguments its schema refuses, is a failed result
 *    the model is told about — it never reaches a tool;
 * 2. the call runs inside a short tenant scope of the reply's Workspace, so
 *    row-level security holds every read to that Workspace;
 * 3. in that scope the Member the reply answers is read again: one who has
 *    left, or whose role no longer holds the tool's permission, gets a
 *    refusal, not data;
 * 4. a tool that throws is a failed result and a logged fault — never the
 *    reply's failure, and never a message the model or the reader sees.
 *
 * A tool's result is stored in its conversation, and every Member who can
 * read the conversation — a `viewer` included — reads it there. So the
 * registry is not built with a tool whose permission a `viewer` does not
 * hold: what a tool finds must be something its least reader may see.
 *
 * Nothing here logs a call's arguments or its output: both are content.
 */
@Injectable()
export class ChatToolRegistry {
  private readonly logger = new Logger(ChatToolRegistry.name)
  private readonly tools: ReadonlyMap<string, ChatTool>
  readonly definitions: readonly ToolDefinition[]

  constructor(
    @Inject(CHAT_TOOLS) tools: readonly ChatTool[],
    private readonly scopes: TenantScopes,
    private readonly workspaces: WorkspacesRepository
  ) {
    const byName = new Map<string, ChatTool>()
    for (const tool of tools) {
      if (!/^[a-z0-9_]+$/.test(tool.name)) {
        throw new Error(`Invalid chat tool name: ${tool.name}`)
      }
      if (byName.has(tool.name)) {
        throw new Error(`Duplicate chat tool: ${tool.name}`)
      }
      if (!can(READER_FLOOR, tool.permission)) {
        throw new Error(
          `Chat tool ${tool.name} needs ${tool.permission}, which a ${READER_FLOOR} does not hold: everyone who can read a conversation sees a tool's results`
        )
      }
      byName.set(tool.name, tool)
    }
    this.tools = byName
    this.definitions = tools.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: jsonSchemaOf(tool.input),
    }))
  }

  /** What the reader is told a call is. */
  titleOf(name: string): string {
    return this.tools.get(name)?.title ?? UNKNOWN_TOOL_TITLE
  }

  /** Runs one call for the Member a reply answers. Never throws. */
  async run(
    name: string,
    input: unknown,
    context: ChatToolContext
  ): Promise<ToolCallResult> {
    const tool = this.tools.get(name)
    if (!tool) {
      return {
        ok: false,
        error: `There is no tool named ${name}.`,
        summary: "This tool isn't available.",
      }
    }
    const parsed = tool.input.safeParse(input ?? {})
    if (!parsed.success) {
      return {
        ok: false,
        error: `Invalid arguments:\n${z.prettifyError(parsed.error)}`,
        summary: "The model asked for this in a way the tool couldn't read.",
      }
    }
    try {
      return await this.scopes.run(
        {
          workspaceId: context.workspaceId,
          statementTimeoutMs: apiConfig.statementTimeouts.list,
        },
        async (): Promise<ToolCallResult> => {
          const membership = await this.workspaces.findMembership(
            context.workspaceId,
            context.userId
          )
          if (!membership || !can(membership.role, tool.permission)) {
            return {
              ok: false,
              error:
                "The member this reply is for is not allowed to use this tool.",
              summary: "Not allowed for the member who asked.",
            }
          }
          const result = await tool.run(parsed.data, context)
          return { ok: true, output: result.output, summary: result.summary }
        }
      )
    } catch (error) {
      this.logger.error(
        { workspace_id: context.workspaceId, tool: name, err: error },
        "a chat tool failed"
      )
      return {
        ok: false,
        error: "The tool failed. Do not retry it; answer without it.",
        summary: "This step failed.",
      }
    }
  }
}

/** A tool's arguments as the JSON Schema a provider is sent. */
function jsonSchemaOf(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _dialect, ...rest } = z.toJSONSchema(schema, {
    io: "input",
  }) as Record<string, unknown>
  return rest
}
