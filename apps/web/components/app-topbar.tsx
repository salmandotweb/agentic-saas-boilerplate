"use client"

import { Button } from "@acme/ui/components/button"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@acme/ui/components/tooltip"
import {
  MenuIcon,
  PanelLeftCloseIcon,
  PanelLeftOpenIcon,
  SearchIcon,
} from "lucide-react"
import type { ReactNode } from "react"

import { usePaletteShortcut } from "@/hooks/use-palette-shortcut"

import { ThemeToggle } from "./theme-toggle"

/**
 * The app shell's top bar: the sidebar's control and the location on the
 * left, search and the global actions on the right (scope 08). One sticky
 * row with no navigation of its own: the sidebar holds the sections, a page
 * holds its own tabs, and the switcher is the location.
 *
 * The first control is the sidebar's: from 768 up it collapses the sidebar
 * to its icons and opens it again; below 768, where the sidebar is hidden,
 * it opens the sidebar as a `Sheet`, user chip and sign-out included.
 *
 * The row lays itself out by its own width, not the window's (a container
 * query), because the sidebar beside it is 240px open and 56px collapsed.
 * The switcher always shows, up to 240px, its names truncating; search is
 * an icon on a narrow row and the full field, with its shortcut, once there
 * is room, widening on a wide one.
 *
 * The primary action is the one highlight control on the screen — `New project`,
 * for a Member who may create one — and the last thing on the row.
 */
export function AppTopbar({
  switcher,
  railCollapsed = false,
  onRailToggle,
  onOpenNavigation,
  onSearch,
  onToggleTheme,
  primaryAction,
}: {
  /** The Workspace switcher, fed by the session. */
  switcher: ReactNode
  /** Whether the sidebar shows its icons alone (768 and up). */
  railCollapsed?: boolean
  /** Collapses or opens the sidebar (768 and up). */
  onRailToggle?: () => void
  /** Opens the sidebar as a sheet (below 768). */
  onOpenNavigation?: () => void
  /** Opens the command palette. */
  onSearch: () => void
  onToggleTheme: () => void
  /** The screen’s one highlighted action; nothing for a role without it. */
  primaryAction?: ReactNode
}) {
  const shortcut = usePaletteShortcut()
  const railLabel = railCollapsed ? "Expand sidebar" : "Collapse sidebar"

  return (
    <header className="@container flex h-14 shrink-0 items-center gap-2 border-b border-border bg-background px-4">
      {onOpenNavigation ? (
        <Button
          variant="ghost"
          size="icon-sm"
          className="-ml-1 md:hidden"
          aria-label="Open navigation"
          onClick={onOpenNavigation}
        >
          <MenuIcon aria-hidden />
        </Button>
      ) : null}
      {onRailToggle ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                size="icon-sm"
                className="-ml-1 hidden md:inline-flex"
                aria-label={railLabel}
                onClick={onRailToggle}
              />
            }
          >
            {railCollapsed ? (
              <PanelLeftOpenIcon aria-hidden />
            ) : (
              <PanelLeftCloseIcon aria-hidden />
            )}
          </TooltipTrigger>
          <TooltipContent side="bottom">{railLabel}</TooltipContent>
        </Tooltip>
      ) : null}

      <div data-slot="topbar-location" className="flex max-w-60 min-w-0 flex-1">
        {switcher}
      </div>

      <div className="ml-auto flex shrink-0 items-center gap-1">
        <Button
          variant="outline"
          size="sm"
          className="mr-1 hidden w-56 justify-start text-muted-foreground @min-[38rem]:inline-flex @min-[64rem]:w-72"
          onClick={onSearch}
        >
          <SearchIcon aria-hidden data-icon="inline-start" />
          <span className="flex-1 text-left">Search…</span>
          <kbd className="type-label text-muted-foreground">{shortcut}</kbd>
        </Button>

        <Button
          variant="ghost"
          size="icon-sm"
          className="@min-[38rem]:hidden"
          aria-label="Search"
          onClick={onSearch}
        >
          <SearchIcon aria-hidden />
        </Button>

        <ThemeToggle onToggle={onToggleTheme} />
        {primaryAction}
      </div>
    </header>
  )
}
