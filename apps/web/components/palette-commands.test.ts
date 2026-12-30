import type { MemberRole } from "@acme/shared"
import { describe, expect, it } from "vitest"

import {
  ACCOUNT_ROUTES,
  APP_ROUTES,
  INVITE_MEMBERS_ROUTE,
  isAppPath,
  ROUTE_TABLE,
  SETTINGS_ROUTES,
} from "@/lib/routes"

import {
  matchText,
  PAGE_LABELS,
  PALETTE_RECENT_LIMIT,
  type PaletteSource,
  paletteCommands,
  paletteGroups,
  palettePaths,
  pastedIdCommand,
  recentCommands,
  withRecent,
} from "./palette-commands"

const ID = "01j9xk3m4np6q7r8s9t0v1w2x3"
const WS = `ws_${ID}`

function source(
  role: MemberRole | null,
  overrides: Partial<PaletteSource> = {}
): PaletteSource {
  return {
    workspaces: [
      { id: WS, name: "Ada's workspace", role: role ?? "owner", plan: "free" },
      {
        id: "ws_01j9xk3m4np6q7r8s9t0v1w2x4",
        name: "Acme",
        role: "viewer",
        plan: "pro",
      },
    ],
    workspace: role ? { id: WS, name: "Ada's workspace", role } : null,
    projects: [{ id: `proj_${ID}`, name: "Checkout revamp" }],
    ...overrides,
  }
}

function actionsOf(role: MemberRole | null): string[] {
  return paletteCommands(source(role))
    .filter((command) => command.kind === "action")
    .map((command) => command.label)
}

describe("the palette's pages (scope 08, Command palette)", () => {
  it("reaches every (app) route without a path parameter, each with its label", () => {
    const expected = ROUTE_TABLE.filter(
      (path) => isAppPath(path) && !path.includes(":")
    )
    expect(expected).toEqual([
      APP_ROUTES.dashboard,
      APP_ROUTES.projects,
      APP_ROUTES.ai,
      APP_ROUTES.chat,
      SETTINGS_ROUTES.general,
      SETTINGS_ROUTES.members,
      SETTINGS_ROUTES.billing,
      SETTINGS_ROUTES.auditLog,
      SETTINGS_ROUTES.serviceTokens,
      ACCOUNT_ROUTES.profile,
      ACCOUNT_ROUTES.security,
    ])
    expect(palettePaths()).toEqual(expected)

    const pages = paletteCommands(source("viewer")).filter(
      (command) => command.kind === "page"
    )
    expect(pages.map((page) => page.run)).toEqual(
      expected.map((href) => ({ type: "go", href }))
    )
    for (const path of expected) {
      expect(PAGE_LABELS[path]?.label, path).toBeTruthy()
    }
  })

  it("shows the g chord of each section that has one", () => {
    const pages = paletteCommands(source("owner")).filter(
      (command) => command.kind === "page"
    )
    const keysOf = (label: string) =>
      pages.find((page) => page.label === label)?.keys
    expect(keysOf("Dashboard")).toEqual(["G", "D"])
    expect(keysOf("Projects")).toEqual(["G", "P"])
    expect(keysOf("AI")).toEqual(["G", "A"])
    expect(keysOf("Chat")).toEqual(["G", "C"])
    expect(keysOf("Workspace settings")).toEqual(["G", "S"])
    expect(keysOf("Members")).toBeUndefined()
  })
})

describe("the palette's actions", () => {
  it("offers each action to the roles that may take it, and no other", () => {
    const everyone = ["Toggle theme", "Keyboard shortcuts", "Sign out"]
    expect(actionsOf("owner")).toEqual([
      "New project",
      "Generate with AI",
      "Invite a member",
      ...everyone,
    ])
    expect(actionsOf("admin")).toEqual([
      "New project",
      "Generate with AI",
      "Invite a member",
      ...everyone,
    ])
    expect(actionsOf("member")).toEqual([
      "New project",
      "Generate with AI",
      ...everyone,
    ])
    expect(actionsOf("viewer")).toEqual(everyone)
    // A User in no Workspace can still turn the theme and leave.
    expect(actionsOf(null)).toEqual(everyone)
  })

  it("opens the invite dialog on the Members page, and the rest in place", () => {
    const byLabel = new Map(
      paletteCommands(source("owner")).map((command) => [
        command.label,
        command,
      ])
    )
    expect(byLabel.get("Invite a member")?.run).toEqual({
      type: "go",
      href: INVITE_MEMBERS_ROUTE,
    })
    expect(byLabel.get("New project")?.run).toEqual({ type: "new-project" })
    expect(byLabel.get("Toggle theme")?.keys).toEqual(["D"])
  })

  it("lists the Workspace's Projects and the other Workspaces", () => {
    const commands = paletteCommands(source("owner"))
    expect(commands.find((c) => c.kind === "project")).toMatchObject({
      label: "Checkout revamp",
      detail: "Ada's workspace",
      run: { type: "go", href: `/projects/proj_${ID}` },
    })
    const workspaces = commands.filter((c) => c.kind === "workspace")
    expect(workspaces).toHaveLength(1)
    expect(workspaces[0]).toMatchObject({
      label: "Switch to Acme",
      detail: "Viewer · Pro",
      run: { type: "switch-workspace" },
    })
  })

  it("lists no Projects before they are loaded", () => {
    const commands = paletteCommands(source("owner", { projects: null }))
    expect(commands.some((c) => c.kind === "project")).toBe(false)
  })
})

describe("a pasted id", () => {
  it("opens a Project by its proj_ id", () => {
    expect(pastedIdCommand(`  proj_${ID} `)?.run).toEqual({
      type: "go",
      href: `/projects/proj_${ID}`,
    })
  })

  it("opens a conversation by its conv_ id", () => {
    expect(pastedIdCommand(`conv_${ID}`)).toMatchObject({
      label: `Open the conversation conv_${ID}`,
      run: { type: "go", href: `/chat/conv_${ID}` },
    })
  })

  it("opens nothing for an id with no page, or no id at all", () => {
    expect(pastedIdCommand(`ws_${ID}`)).toBeNull()
    expect(pastedIdCommand("proj_nope")).toBeNull()
    expect(pastedIdCommand("checkout")).toBeNull()
  })

  it("comes first, above anything else that matches", () => {
    const [first] = paletteGroups(
      paletteCommands(source("owner")),
      [],
      `proj_${ID}`
    )
    expect(first?.kind).toBe("open")
    expect(first?.rows[0]?.command.label).toBe(`Open the project proj_${ID}`)
  })
})

describe("matching", () => {
  it("ranks the start, then a word's start, then anywhere, then letters in order", () => {
    expect(matchText("Members", "mem")).toEqual({
      score: 4,
      ranges: [[0, 3]],
    })
    expect(matchText("Workspace settings", "set")).toEqual({
      score: 3,
      ranges: [[10, 13]],
    })
    expect(matchText("Dashboard", "board")?.score).toBe(2)
    expect(matchText("Workspace settings", "wss")).toEqual({
      score: 1,
      ranges: [
        [0, 1],
        [4, 5],
        [10, 11],
      ],
    })
    expect(matchText("Members", "xyz")).toBeNull()
  })

  it("groups matches by kind, the best first, with the label's match to emphasise", () => {
    const groups = paletteGroups(paletteCommands(source("owner")), [], "check")
    expect(groups.map((group) => group.label)).toEqual(["Projects"])
    expect(groups[0]?.rows[0]?.ranges).toEqual([[0, 5]])
  })

  it("finds a page by another word it answers to", () => {
    const groups = paletteGroups(
      paletteCommands(source("owner")),
      [],
      "password"
    )
    expect(groups[0]?.rows.map((row) => row.command.label)).toEqual([
      "Security",
    ])
  })
})

describe("recent picks", () => {
  it("come first while the field is empty, and are not listed twice", () => {
    const commands = paletteCommands(source("owner"))
    const recent = recentCommands(commands, [
      `project:proj_${ID}`,
      "page:/settings/billing",
    ])
    const groups = paletteGroups(commands, recent, "")
    expect(groups[0]?.label).toBe("Recent")
    expect(groups[0]?.rows.map((row) => row.command.label)).toEqual([
      "Checkout revamp",
      "Billing",
    ])
    const labels = groups
      .slice(1)
      .flatMap((group) => group.rows.map((row) => row.command.label))
    expect(labels).not.toContain("Billing")
    expect(labels).not.toContain("Checkout revamp")
  })

  it("drop what this caller can no longer reach, and anything that is not an id", () => {
    const commands = paletteCommands(source("viewer"))
    expect(
      recentCommands(commands, [
        "action:invite",
        "project:proj_gone",
        7,
        "page:/dashboard",
      ]).map((command) => command.label)
    ).toEqual(["Dashboard"])
    expect(recentCommands(commands, "not a list")).toEqual([])
  })

  it("keep the last pick first, once, and only so many", () => {
    const ids = Array.from({ length: PALETTE_RECENT_LIMIT }, (_, i) => `x${i}`)
    const next = withRecent(ids, "x3")
    expect(next[0]).toBe("x3")
    expect(next.filter((id) => id === "x3")).toHaveLength(1)
    expect(withRecent(ids, "new")).toHaveLength(PALETTE_RECENT_LIMIT)
  })
})
