"use client"

import { Button } from "@acme/ui/components/button"
import { hasShortcutOverlay, isTypingTarget } from "@acme/ui/lib/keyboard"
import { useQuery } from "@tanstack/react-query"
import { SearchIcon } from "lucide-react"
import { useRouter } from "next/navigation"
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react"

import { useSignOut } from "@/features/auth/hooks/use-sign-in"
import { CreateProjectDialog } from "@/features/projects/components/new-project"
import { projectsOptions } from "@/features/projects/hooks/use-projects"
import { usePaletteShortcut } from "@/hooks/use-palette-shortcut"
import {
  useSession,
  useSwitchWorkspace,
  useToggleTheme,
} from "@/hooks/use-session"
import { toastFailure } from "@/lib/query-client"

import { CommandPaletteView } from "./command-palette-view"
import { ShortcutSheet, useShellShortcuts } from "./keyboard-shortcuts"
import {
  type PaletteCommand,
  paletteCommands,
  recentCommands,
  withRecent,
} from "./palette-commands"

type ShellCommandsContext = {
  /** Opens the `⌘K` palette: the top bar's search and the in-shell 404. */
  openPalette: () => void
  /** Opens the shortcut sheet, as `?` does. */
  openShortcuts: () => void
}

const ShellCommandsContext = createContext<ShellCommandsContext | null>(null)

/** The shell's palette and shortcut sheet; null outside the `(app)` layout. */
export function useShellCommands(): ShellCommandsContext | null {
  return useContext(ShellCommandsContext)
}

/**
 * The browser key the palette keeps its recent picks under: per User and per
 * Workspace, because a Project belongs to one. A per-viewer convenience
 * only — unreadable storage just means no recent picks.
 */
export function paletteStorageKey(userId: string, workspaceId: string | null) {
  return `acme:palette:v1:${userId}:${workspaceId ?? "none"}`
}

function readRecent(key: string): string[] {
  try {
    const raw = localStorage.getItem(key)
    const parsed: unknown = raw && raw.length <= 4_000 ? JSON.parse(raw) : []
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : []
  } catch {
    return []
  }
}

function writeRecent(key: string, ids: readonly string[]) {
  try {
    localStorage.setItem(key, JSON.stringify(ids))
  } catch {
    // Recent picks are a convenience; the pick itself still happens.
  }
}

/**
 * The shell's commands (scope 08): the `⌘K` palette, the `g` chords, `?` and
 * `D`, and the dialogs an action opens. Mounted once by the `(app)` layout
 * around the shell, under `SessionProvider`, so the top bar's search and the
 * in-shell 404 open the same palette.
 *
 * The palette reads the envelope for its pages, Workspaces and actions, and
 * the active Workspace's Projects through the query the Projects page uses —
 * fetched when the palette opens unless the cache already holds them — so
 * typing in it never sends a request. Picking a command is what may write:
 * a switch, a new Project, sign-out.
 */
export function ShellCommands({ children }: { children: ReactNode }) {
  const { user, workspaces, workspace } = useSession()
  const router = useRouter()
  const switchWorkspace = useSwitchWorkspace()
  const signOut = useSignOut()
  const toggleTheme = useToggleTheme()

  const [paletteOpen, setPaletteOpen] = useState(false)
  const [shortcutsOpen, setShortcutsOpen] = useState(false)
  const [creatingProject, setCreatingProject] = useState(false)
  const [query, setQuery] = useState("")
  const [recentIds, setRecentIds] = useState<string[]>([])
  const storageKey = paletteStorageKey(user.id, workspace?.id ?? null)

  const projects = useQuery({
    ...projectsOptions(workspace?.id ?? ""),
    enabled: paletteOpen && workspace !== null,
  })

  const commands: PaletteCommand[] = paletteCommands({
    workspaces,
    workspace,
    projects: projects.data ?? null,
  })
  const recent = recentCommands(commands, recentIds)

  function changePalette(open: boolean) {
    if (open) setRecentIds(readRecent(storageKey))
    setQuery("")
    setPaletteOpen(open)
  }

  // `⌘K` / `Ctrl+K`, which also closes it again; it waits, like every
  // shortcut, while the reader types, composes or has another overlay open.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.isComposing) return
      if (event.keyCode === 229 || event.altKey || event.shiftKey) return
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "k")
        return
      if (
        !paletteOpen &&
        (isTypingTarget(event.target) || hasShortcutOverlay())
      )
        return
      event.preventDefault()
      changePalette(!paletteOpen)
    }
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  })

  useShellShortcuts({
    onGo: (href) => router.push(href),
    onToggleTheme: toggleTheme,
    onShortcuts: () => setShortcutsOpen(true),
  })

  function select(command: PaletteCommand) {
    const next = withRecent(recentIds, command.id)
    setRecentIds(next)
    writeRecent(storageKey, next)
    changePalette(false)

    const { run } = command
    switch (run.type) {
      case "go":
        router.push(run.href)
        return
      case "switch-workspace":
        switchWorkspace.mutate(run.workspaceId)
        return
      case "new-project":
        setCreatingProject(true)
        return
      case "toggle-theme":
        toggleTheme()
        return
      case "shortcuts":
        setShortcutsOpen(true)
        return
      case "sign-out":
        signOut.mutate(undefined, {
          onError: (error) =>
            toastFailure("Sign-out failed. You are still signed in.", error),
        })
        return
    }
  }

  const context = useMemo<ShellCommandsContext>(
    () => ({
      openPalette: () => {
        setRecentIds(readRecent(storageKey))
        setQuery("")
        setPaletteOpen(true)
      },
      openShortcuts: () => setShortcutsOpen(true),
    }),
    [storageKey]
  )

  return (
    <ShellCommandsContext.Provider value={context}>
      {children}
      <CommandPaletteView
        open={paletteOpen}
        onOpenChange={changePalette}
        query={query}
        onQueryChange={setQuery}
        commands={commands}
        recent={recent}
        onSelect={select}
      />
      <ShortcutSheet open={shortcutsOpen} onOpenChange={setShortcutsOpen} />
      {workspace && creatingProject ? (
        // Mounted only while open, so a closed one keeps no outcome; it goes
        // as the new Project's overview opens.
        <CreateProjectDialog
          workspaceId={workspace.id}
          projectLimit={workspace.limits.projects}
          role={workspace.role}
          open
          onOpenChange={setCreatingProject}
          onCreated={() => setCreatingProject(false)}
        />
      ) : null}
    </ShellCommandsContext.Provider>
  )
}

/**
 * "Search" and the palette's shortcut as a button, for a page inside the
 * shell that sends the reader on — the in-shell 404 (scope 08: a 404 keeps
 * the shell and offers the palette). The shortcut is this platform's: ⌘K on
 * a Mac, Ctrl K elsewhere. It opens the shell's palette; the gallery, which
 * has none, shows it inert.
 */
export function OpenPaletteButton({ label = "Search" }: { label?: string }) {
  const commands = useShellCommands()
  const shortcut = usePaletteShortcut()
  return (
    <Button variant="outline" size="sm" onClick={commands?.openPalette}>
      <SearchIcon aria-hidden data-icon="inline-start" />
      {label}
      <kbd className="ml-1 type-label text-muted-foreground">{shortcut}</kbd>
    </Button>
  )
}
