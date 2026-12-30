import type { z } from "zod"

import type { Permission } from "../../workspaces/core/roles.js"

/** Who a tool runs for: the reply's Workspace, and the Member it answers. */
export interface ChatToolContext {
  workspaceId: string
  userId: string
}

/** What a tool found: `output` goes to the model, `summary` to the reader. */
export interface ChatToolResult {
  /** JSON the model reads. Ids on it are wire ids; no secret, no email address. */
  output: unknown
  /** One short sentence for the page, e.g. "Found 3 projects". */
  summary: string
}

/**
 * A tool a reply's model may call (scope 11). Read-only by rule: a tool that
 * writes needs a confirmation step chat does not have.
 *
 * To add one: write a file beside `list-projects.tool.ts`, give it a strict
 * Zod `input`, name the `permission` its reads need, and add it to
 * `CHAT_TOOL_CLASSES` in `chat-worker.module.ts`. `ChatToolRegistry` runs it
 * inside the Workspace's tenant scope, after re-reading the Member's role,
 * so `run` reads through repositories as a request would and can reach no
 * other Workspace's rows.
 *
 * The `permission` must be one a `viewer` holds (`project:read`,
 * `workspace:read`, `conversation:read`): a tool's results are stored in the
 * conversation, where every Member who can read it sees them, so a tool
 * that read the audit log would show it to viewers. `ChatToolRegistry`
 * refuses to start with a tool that needs more — the worker does not boot —
 * so this is found when the tool is added, not when a viewer opens the page.
 */
export interface ChatTool<Input = unknown> {
  /** What the model calls it: `[a-z0-9_]+`, unique. */
  readonly name: string
  /** What the reader is told a call is, in the past tense: "Looked up projects". */
  readonly title: string
  /** What the model is told it does, and when to use it. */
  readonly description: string
  /** The call's arguments; sent to the model as JSON Schema. */
  readonly input: z.ZodType<Input>
  /**
   * The permission the Member the reply answers must hold for it to run.
   * Never one above the `viewer` floor: see above.
   */
  readonly permission: Permission
  run(input: Input, context: ChatToolContext): Promise<ChatToolResult>
}

/** The injection token for the list of tools a deployment's chat offers. */
export const CHAT_TOOLS = Symbol("CHAT_TOOLS")
