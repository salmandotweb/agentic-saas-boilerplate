import type { MemberRole, Plan } from "@acme/shared"
import { ID_PREFIXES, isId } from "@acme/shared/types/ids"

import { humanizeState } from "@/components/formatters"
import { type RoleAction, roleAllows } from "@/lib/roles"
import {
  ACCOUNT_ROUTES,
  APP_ROUTES,
  conversationPath,
  INVITE_MEMBERS_ROUTE,
  isAppPath,
  projectPath,
  ROUTE_TABLE,
  SETTINGS_ROUTES,
} from "@/lib/routes"

import { GO_CHORDS } from "./shortcuts"

/**
 * The command palette's index (scope 08, Command palette): what `⌘K` can
 * reach, built on the client from what the shell holds — the session
 * envelope, the route table, the actions list and the active Workspace's
 * Projects — so typing in it sends no request. Pure: the container runs
 * what is picked.
 */

/** What picking a command does. */
export type PaletteRun =
  | { type: "go"; href: string }
  | { type: "switch-workspace"; workspaceId: string }
  | { type: "new-project" }
  | { type: "toggle-theme" }
  | { type: "shortcuts" }
  | { type: "sign-out" }

/** The groups, in the order the palette lists them. */
export const PALETTE_KINDS = [
  "open",
  "page",
  "project",
  "workspace",
  "action",
] as const

export type PaletteKind = (typeof PALETTE_KINDS)[number]

export const PALETTE_GROUP_LABEL: Readonly<Record<PaletteKind, string>> = {
  open: "Open",
  page: "Go to",
  project: "Projects",
  workspace: "Workspaces",
  action: "Actions",
}

export type PaletteCommand = {
  /** Stable across sessions, so a recent pick can be found again. */
  id: string
  kind: PaletteKind
  label: string
  /** A second line: the Workspace a Project is in, a role and a plan. */
  detail?: string
  /** Other words it answers to; the label comes first. */
  keywords?: readonly string[]
  /** The keys that do the same, shown on the right of the row. */
  keys?: readonly string[]
  run: PaletteRun
}

/** How many recent picks the palette remembers, and shows first. */
export const PALETTE_RECENT_LIMIT = 5

/** The longest query the palette takes; a full id is 31 characters. */
export const PALETTE_QUERY_MAX = 160

/**
 * The label each page of the palette's "Go to" group carries. Every `(app)`
 * route of the table without a path parameter is a page of the palette, so
 * it needs its label the day it is added: `palette-commands.test.ts` fails
 * on one that has none here.
 */
export const PAGE_LABELS: Readonly<
  Record<string, { label: string; keywords?: readonly string[] }>
> = {
  [APP_ROUTES.dashboard]: {
    label: "Dashboard",
    keywords: ["home", "getting started", "onboarding"],
  },
  [APP_ROUTES.projects]: { label: "Projects", keywords: ["archived"] },
  [APP_ROUTES.ai]: {
    label: "AI",
    keywords: ["generate", "assistant", "model", "prompt"],
  },
  [APP_ROUTES.chat]: {
    label: "Chat",
    keywords: ["conversation", "messages", "ask", "assistant"],
  },
  [SETTINGS_ROUTES.general]: {
    label: "Workspace settings",
    keywords: ["rename", "slug", "transfer", "delete workspace"],
  },
  [SETTINGS_ROUTES.members]: {
    label: "Members",
    keywords: ["team", "invitations", "roles", "seats"],
  },
  [SETTINGS_ROUTES.billing]: {
    label: "Billing",
    keywords: ["plan", "upgrade", "subscription", "invoices"],
  },
  [SETTINGS_ROUTES.auditLog]: {
    label: "Audit log",
    keywords: ["activity", "history", "events", "who did what"],
  },
  [SETTINGS_ROUTES.serviceTokens]: {
    label: "Service tokens",
    keywords: ["api keys", "tokens", "automation", "scripts"],
  },
  [ACCOUNT_ROUTES.profile]: {
    label: "Account",
    keywords: ["profile", "name", "avatar", "time zone", "theme"],
  },
  [ACCOUNT_ROUTES.security]: {
    label: "Security",
    keywords: ["password", "sessions", "sign out everywhere", "delete account"],
  },
}

/**
 * Every `(app)` route of the table that has no path parameter, in the
 * table's order: the palette's pages.
 */
export function palettePaths(): string[] {
  return ROUTE_TABLE.filter((path) => isAppPath(path) && !path.includes(":"))
}

type ActionSpec = {
  id: string
  label: string
  keywords: readonly string[]
  keys?: readonly string[]
  /** The least role it is offered to (`ROLE_FLOOR`); none is everyone. */
  floor?: RoleAction
  run: PaletteRun
}

/**
 * The actions list. "New project", "Generate with AI" and "Invite a member"
 * are offered to the roles their pages offer them to (`ROLE_FLOOR`); the
 * API refuses anyone else either way.
 */
const ACTIONS: readonly ActionSpec[] = [
  {
    id: "action:new-project",
    label: "New project",
    keywords: ["create project", "add project"],
    floor: "editProjects",
    run: { type: "new-project" },
  },
  {
    id: "action:generate",
    label: "Generate with AI",
    keywords: ["ai", "prompt", "ask", "write", "model"],
    floor: "generateWithAi",
    run: { type: "go", href: APP_ROUTES.ai },
  },
  {
    id: "action:invite",
    label: "Invite a member",
    keywords: ["invite", "teammate", "add member", "email"],
    floor: "manageMembers",
    run: { type: "go", href: INVITE_MEMBERS_ROUTE },
  },
  {
    id: "action:toggle-theme",
    label: "Toggle theme",
    keywords: ["dark", "light", "appearance"],
    keys: ["D"],
    run: { type: "toggle-theme" },
  },
  {
    id: "action:shortcuts",
    label: "Keyboard shortcuts",
    keywords: ["keys", "hotkeys", "help"],
    keys: ["?"],
    run: { type: "shortcuts" },
  },
  {
    id: "action:sign-out",
    label: "Sign out",
    keywords: ["log out", "leave"],
    run: { type: "sign-out" },
  },
]

export type PaletteSource = {
  /** Every Workspace in the envelope, with the caller's role in each. */
  workspaces: readonly {
    id: string
    name: string
    role: MemberRole
    plan: Plan
  }[]
  /** The active Workspace; null for a User with none. */
  workspace: { id: string; name: string; role: MemberRole } | null
  /** The active Workspace's live Projects, as loaded; null until then. */
  projects: readonly { id: string; name: string }[] | null
}

/** Everything the palette can reach for this caller. */
export function paletteCommands(source: PaletteSource): PaletteCommand[] {
  const chords = new Map(
    GO_CHORDS.map((chord) => [chord.href, ["G", chord.key.toUpperCase()]])
  )

  const pages: PaletteCommand[] = palettePaths().map((path) => ({
    id: `page:${path}`,
    kind: "page",
    label: PAGE_LABELS[path]?.label ?? path,
    keywords: PAGE_LABELS[path]?.keywords,
    keys: chords.get(path),
    run: { type: "go", href: path },
  }))

  const projects: PaletteCommand[] = (source.projects ?? []).map((project) => ({
    id: `project:${project.id}`,
    kind: "project",
    label: project.name,
    detail: source.workspace?.name,
    run: { type: "go", href: projectPath(project.id) },
  }))

  const workspaces: PaletteCommand[] = source.workspaces
    .filter((workspace) => workspace.id !== source.workspace?.id)
    .map((workspace) => ({
      id: `workspace:${workspace.id}`,
      kind: "workspace",
      label: `Switch to ${workspace.name}`,
      detail: `${humanizeState(workspace.role)} · ${humanizeState(workspace.plan)}`,
      keywords: [workspace.name, "workspace", "switch"],
      run: { type: "switch-workspace", workspaceId: workspace.id },
    }))

  const role = source.workspace?.role ?? null
  const actions: PaletteCommand[] = ACTIONS.filter(
    (action) =>
      !action.floor || (role !== null && roleAllows(role, action.floor))
  ).map(({ id, label, keywords, keys, run }) => ({
    id,
    kind: "action",
    label,
    keywords,
    keys,
    run,
  }))

  return [...pages, ...projects, ...workspaces, ...actions]
}

/**
 * An id pasted whole opens its page, read by its prefix (scope 08): a
 * `proj_` id a Project's overview, a `conv_` id a conversation's transcript.
 * The page asks the API, so a foreign or unknown one is the 404 in the
 * shell. A new item with a page of its own adds its row here.
 */
const ID_ROUTES = [
  { prefix: ID_PREFIXES.project, noun: "project", path: projectPath },
  {
    prefix: ID_PREFIXES.conversation,
    noun: "conversation",
    path: conversationPath,
  },
] as const

export function pastedIdCommand(query: string): PaletteCommand | null {
  const id = query.trim()
  for (const { prefix, noun, path } of ID_ROUTES) {
    if (!isId(id, prefix)) continue
    return {
      id: `open:${id}`,
      kind: "open",
      label: `Open the ${noun} ${id}`,
      run: { type: "go", href: path(id) },
    }
  }
  return null
}

/** A stretch of a label to emphasise: `[start, end)`. */
export type MatchRange = readonly [start: number, end: number]

export type PaletteMatch = { score: number; ranges: readonly MatchRange[] }

/**
 * How well `text` answers `query`, case-insensitively: the whole query at the
 * start (4), at a word's start (3) or anywhere (2), else its letters in order
 * (1) — with the stretches that matched, so the row can emphasise them.
 */
export function matchText(text: string, query: string): PaletteMatch | null {
  const needle = query.trim().toLowerCase()
  if (!needle) return { score: 1, ranges: [] }
  const haystack = text.toLowerCase()

  const at = haystack.indexOf(needle)
  if (at >= 0) {
    const wordStart =
      at === 0 ? 4 : /[\s\-_'’·]/.test(haystack[at - 1]!) ? 3 : 2
    return { score: wordStart, ranges: [[at, at + needle.length]] }
  }

  const ranges: [number, number][] = []
  let from = 0
  for (const char of needle) {
    if (/\s/.test(char)) continue
    const found = haystack.indexOf(char, from)
    if (found < 0) return null
    const last = ranges.at(-1)
    if (last && last[1] === found) last[1] = found + 1
    else ranges.push([found, found + 1])
    from = found + 1
  }
  return { score: 1, ranges }
}

/**
 * A command against a query: by its label first, with the ranges to
 * emphasise, then its other words and its second line, which rank lower and
 * emphasise nothing in the label.
 */
export function matchCommand(
  command: PaletteCommand,
  query: string
): PaletteMatch | null {
  const label = matchText(command.label, query)
  if (label) return label
  const others = [...(command.keywords ?? []), command.detail ?? ""]
    .map((word) => matchText(word, query))
    .filter((match): match is PaletteMatch => match !== null)
  if (others.length === 0) return null
  return {
    score: Math.max(...others.map((match) => match.score)) * 0.5,
    ranges: [],
  }
}

/**
 * The recent picks the browser kept, as commands this caller can still
 * reach: an id that names nothing now — a Project archived since, a
 * Workspace left — is dropped, and so is anything that is not an id.
 */
export function recentCommands(
  commands: readonly PaletteCommand[],
  stored: unknown
): PaletteCommand[] {
  if (!Array.isArray(stored)) return []
  const byId = new Map(commands.map((command) => [command.id, command]))
  const recent: PaletteCommand[] = []
  for (const id of stored) {
    if (typeof id !== "string") continue
    const command = byId.get(id)
    if (command && !recent.includes(command)) recent.push(command)
    if (recent.length === PALETTE_RECENT_LIMIT) break
  }
  return recent
}

/** The recent ids after `picked`: it first, then the rest, capped. */
export function withRecent(
  recentIds: readonly string[],
  picked: string
): string[] {
  return [picked, ...recentIds.filter((id) => id !== picked)].slice(
    0,
    PALETTE_RECENT_LIMIT
  )
}

export type PaletteGroup = {
  kind: PaletteKind | "recent"
  label: string
  rows: { command: PaletteCommand; ranges: readonly MatchRange[] }[]
}

/**
 * What the palette lists for a query. Empty: the recent picks first, then
 * every command by kind. Otherwise a pasted id's page first, then the
 * matches by kind, the best first within each.
 */
export function paletteGroups(
  commands: readonly PaletteCommand[],
  recent: readonly PaletteCommand[],
  query: string
): PaletteGroup[] {
  const trimmed = query.trim()
  if (!trimmed) {
    const recentIds = new Set(recent.map((command) => command.id))
    const groups: PaletteGroup[] = [
      {
        kind: "recent",
        label: "Recent",
        rows: recent.map((command) => ({ command, ranges: [] })),
      },
      ...PALETTE_KINDS.map((kind) => ({
        kind,
        label: PALETTE_GROUP_LABEL[kind],
        rows: commands
          .filter(
            (command) => command.kind === kind && !recentIds.has(command.id)
          )
          .map((command) => ({ command, ranges: [] })),
      })),
    ]
    return groups.filter((group) => group.rows.length > 0)
  }

  const pasted = pastedIdCommand(trimmed)
  const matched = commands.flatMap((command, order) => {
    const match = matchCommand(command, trimmed)
    return match ? [{ command, order, ...match }] : []
  })
  const groups: PaletteGroup[] = PALETTE_KINDS.map((kind) => ({
    kind,
    label: PALETTE_GROUP_LABEL[kind],
    rows:
      kind === "open"
        ? pasted
          ? [{ command: pasted, ranges: [] }]
          : []
        : matched
            .filter((row) => row.command.kind === kind)
            .sort((a, b) => b.score - a.score || a.order - b.order)
            .map(({ command, ranges }) => ({ command, ranges })),
  }))
  return groups.filter((group) => group.rows.length > 0)
}
