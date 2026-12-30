import { Logger } from "@nestjs/common"
import { z } from "zod"

import { TenantScopes } from "../../../common/tenant/tenant-scopes.js"
import { TenantStorage } from "../../../common/tenant/tenant.storage.js"
import type { MemberRole } from "../../../database/schema/enums.js"
import {
  ROLE_PERMISSIONS,
  type Permission,
} from "../../workspaces/core/roles.js"
import type { WorkspacesRepository } from "../../workspaces/workspaces.repository.js"
import type { ChatTool, ChatToolContext } from "./chat-tool.js"
import { ChatToolRegistry } from "./tool-registry.js"

/**
 * `ChatToolRegistry` over its boundaries: the tools are plain objects, the
 * membership read is mocked, and the tenant scope is opened on a stub
 * transaction as `TenantScopes`' own spec does, so a tool is seen running
 * inside its Workspace's scope and nowhere else.
 */

const WORKSPACE = "01990000-0000-7000-8000-000000000040"
const USER = "01990000-0000-7000-8000-000000000041"
const context: ChatToolContext = { workspaceId: WORKSPACE, userId: USER }

function aTool(
  overrides: Partial<ChatTool<{ query?: string; limit: number }>> = {}
) {
  const ranIn: (string | undefined)[] = []
  const tool: ChatTool<{ query?: string; limit: number }> = {
    name: "list_projects",
    title: "Looked up projects",
    description: "Lists the workspace's projects.",
    input: z.strictObject({
      query: z.string().optional().describe("Part of a name."),
      limit: z.number().int().min(1).max(50).default(20),
    }),
    permission: "project:read",
    run: vi.fn(async (input) => {
      ranIn.push(TenantStorage.current()?.workspaceId)
      return { output: { asked: input }, summary: "Found 2 projects" }
    }),
    ...overrides,
  }
  return { tool, ranIn }
}

function setup(
  tools: readonly ChatTool[],
  membership: { role: MemberRole } | null = { role: "member" }
) {
  const workspaces = {
    findMembership: vi.fn(async () => membership),
  }
  const scopes = new TenantScopes({
    transaction: async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ execute: vi.fn() }),
  } as never)
  const registry = new ChatToolRegistry(
    tools,
    scopes,
    workspaces as unknown as WorkspacesRepository
  )
  return { registry, workspaces }
}

let errors: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  errors = vi
    .spyOn(Logger.prototype, "error")
    .mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe("ChatToolRegistry", () => {
  it("offers each tool to the model with its arguments as JSON Schema", () => {
    const { tool } = aTool()
    const { registry } = setup([tool as ChatTool])

    expect(registry.definitions).toEqual([
      {
        name: "list_projects",
        description: "Lists the workspace's projects.",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "Part of a name." },
            limit: { type: "integer", minimum: 1, maximum: 50, default: 20 },
          },
          additionalProperties: false,
        },
      },
    ])
    expect(registry.titleOf("list_projects")).toBe("Looked up projects")
    expect(registry.titleOf("something_else")).toBe("Tried a tool")
  })

  it("refuses to be built with a name the providers would not take, or the same name twice", () => {
    expect(() =>
      setup([aTool({ name: "List Projects" }).tool as ChatTool])
    ).toThrow("Invalid chat tool name: List Projects")
    expect(() =>
      setup([aTool().tool as ChatTool, aTool().tool as ChatTool])
    ).toThrow("Duplicate chat tool: list_projects")
  })

  it("refuses to be built with a tool whose permission a viewer does not hold", () => {
    // A tool's results are stored where every reader of the conversation
    // sees them, and a viewer is one: `audit:read` here would show the audit
    // log to viewers.
    const viewer = new Set<Permission>(ROLE_PERMISSIONS.viewer)
    const above = ROLE_PERMISSIONS.owner.filter(
      (permission) => !viewer.has(permission)
    )
    expect(above).toContain("audit:read")
    expect(above).toContain("conversation:write")

    for (const permission of above) {
      expect(() =>
        setup([aTool({ name: "read_more", permission }).tool as ChatTool])
      ).toThrow(
        `Chat tool read_more needs ${permission}, which a viewer does not hold: everyone who can read a conversation sees a tool's results`
      )
    }
    // One such tool among allowed ones is enough to refuse them all.
    expect(() =>
      setup([
        aTool().tool as ChatTool,
        aTool({ name: "read_audit_log", permission: "audit:read" })
          .tool as ChatTool,
      ])
    ).toThrow(/^Chat tool read_audit_log needs audit:read/)
    for (const permission of ROLE_PERMISSIONS.viewer) {
      expect(() =>
        setup([aTool({ permission }).tool as ChatTool])
      ).not.toThrow()
    }
  })

  it("runs a tool inside its workspace's scope, for the member, with the arguments its schema parsed", async () => {
    const { tool, ranIn } = aTool()
    const { registry, workspaces } = setup([tool as ChatTool])

    const result = await registry.run(
      "list_projects",
      { query: "apollo" },
      context
    )

    expect(result).toEqual({
      ok: true,
      // The default the schema fills in reaches the tool.
      output: { asked: { query: "apollo", limit: 20 } },
      summary: "Found 2 projects",
    })
    expect(workspaces.findMembership).toHaveBeenCalledWith(WORKSPACE, USER)
    expect(tool.run).toHaveBeenCalledWith(
      { query: "apollo", limit: 20 },
      context
    )
    expect(ranIn).toEqual([WORKSPACE])
    // The scope is closed once the call is done.
    expect(TenantStorage.current()).toBeUndefined()
  })

  it("takes a call with no arguments as an empty object", async () => {
    const { tool } = aTool()
    const { registry } = setup([tool as ChatTool])

    for (const input of [undefined, null]) {
      expect(await registry.run("list_projects", input, context)).toMatchObject(
        {
          ok: true,
        }
      )
    }
  })

  it("answers an unknown tool with a failed result, and opens no scope", async () => {
    const { tool } = aTool()
    const { registry, workspaces } = setup([tool as ChatTool])

    expect(await registry.run("delete_everything", {}, context)).toEqual({
      ok: false,
      error: "There is no tool named delete_everything.",
      summary: "This tool isn't available.",
    })
    expect(workspaces.findMembership).not.toHaveBeenCalled()
    expect(tool.run).not.toHaveBeenCalled()
  })

  it("answers arguments the schema refuses with what was wrong, and never reaches the tool", async () => {
    const { tool } = aTool()
    const { registry, workspaces } = setup([tool as ChatTool])

    for (const input of [
      { limit: 500 },
      { query: 7 },
      { workspace_id: "another" },
      "all of them",
    ]) {
      const result = await registry.run("list_projects", input, context)
      expect(result).toMatchObject({
        ok: false,
        summary: "The model asked for this in a way the tool couldn't read.",
      })
      expect(result.ok === false && result.error).toMatch(/^Invalid arguments:/)
    }
    expect(workspaces.findMembership).not.toHaveBeenCalled()
    expect(tool.run).not.toHaveBeenCalled()
  })

  it("refuses when the member the reply answers is no longer in the workspace", async () => {
    const { tool } = aTool()
    const { registry } = setup([tool as ChatTool], null)

    expect(await registry.run("list_projects", {}, context)).toEqual({
      ok: false,
      error: "The member this reply is for is not allowed to use this tool.",
      summary: "Not allowed for the member who asked.",
    })
    expect(tool.run).not.toHaveBeenCalled()
  })

  it.each(["viewer", "member", "admin", "owner"] as const)(
    "runs a tool at the viewer floor for a %s",
    async (role) => {
      for (const permission of ROLE_PERMISSIONS.viewer) {
        const { tool } = aTool({ permission })
        const { registry } = setup([tool as ChatTool], { role })

        const result = await registry.run("list_projects", {}, context)

        expect(result.ok).toBe(true)
        expect(tool.run).toHaveBeenCalledTimes(1)
      }
    }
  )

  it("still checks the member's role when the tool runs, whatever the registry was built with", async () => {
    // The floor makes this unreachable while every role holds what a viewer
    // does. The check at run time stays for a role table that changes, and is
    // held here by a tool whose permission moves after the registry is built.
    const { tool } = aTool()
    const { registry } = setup([tool as ChatTool], { role: "member" })
    ;(tool as { permission: Permission }).permission = "member:invite"

    expect(await registry.run("list_projects", {}, context)).toEqual({
      ok: false,
      error: "The member this reply is for is not allowed to use this tool.",
      summary: "Not allowed for the member who asked.",
    })
    expect(tool.run).not.toHaveBeenCalled()
  })

  it("turns a tool that throws into a failed result, logs the fault, and shows no one its message", async () => {
    const { tool } = aTool({
      run: vi.fn(async () => {
        throw new Error("relation projects does not exist")
      }),
    })
    const { registry } = setup([tool as ChatTool])

    const result = await registry.run("list_projects", {}, context)

    expect(result).toEqual({
      ok: false,
      error: "The tool failed. Do not retry it; answer without it.",
      summary: "This step failed.",
    })
    expect(JSON.stringify(result)).not.toContain("relation")
    expect(errors).toHaveBeenCalledWith(
      expect.objectContaining({
        workspace_id: WORKSPACE,
        tool: "list_projects",
      }),
      "a chat tool failed"
    )
    // Neither the call's arguments nor its output is logged.
    expect(Object.keys(errors.mock.calls[0]![0] as object).sort()).toEqual([
      "err",
      "tool",
      "workspace_id",
    ])
  })
})
