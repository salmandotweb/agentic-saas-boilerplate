"use client"

import { Brand } from "@acme/ui/components/brand"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@acme/ui/components/tooltip"
import { cn } from "@acme/ui/lib/utils"
import Link from "next/link"
import { usePathname } from "next/navigation"
import type { ReactNode } from "react"

import { APP_ROUTES } from "@/lib/routes"

import {
  APP_NAV,
  APP_NAV_PINNED,
  type AppNavItem,
  isNavItemActive,
} from "./app-nav"

/**
 * The app shell's left rail (scope 08). Prop-driven: `ShellSidebar` in
 * `app-shell.tsx` feeds it the session's user chip and whether it is
 * collapsed. A client component only because the active item comes from the
 * pathname.
 *
 * Collapsed, it keeps one column of icons, each named by a tooltip and to a
 * screen reader. Below 768 the same rail, open, is the top bar's `Sheet`.
 */
export function AppSidebar({
  userMenu,
  collapsed = false,
  onNavigate,
  className,
}: {
  /** The user chip, which opens the account menu. */
  userMenu: ReactNode
  /** Icons only, as `user_preferences.sidebar_collapsed` says. */
  collapsed?: boolean
  /** A link in the rail was followed: the mobile sheet closes. */
  onNavigate?: () => void
  className?: string
}) {
  const pathname = usePathname()

  return (
    <aside
      aria-label="Primary"
      data-collapsed={collapsed || undefined}
      className={cn(
        "flex shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground",
        collapsed ? "w-14" : "w-60",
        className
      )}
    >
      <div
        className={cn(
          "flex h-14 items-center",
          collapsed ? "justify-center" : "px-4"
        )}
      >
        <Link
          href={APP_ROUTES.dashboard}
          onClick={onNavigate}
          className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <Brand variant={collapsed ? "mark" : "full"} />
        </Link>
      </div>

      <nav
        className={cn(
          "flex-1 overflow-y-auto py-2",
          collapsed ? "px-1.5" : "px-2"
        )}
      >
        <ul className="flex flex-col gap-0.5">
          {APP_NAV.map((item) => (
            <li key={item.href}>
              <SidebarItem
                item={item}
                active={isNavItemActive(pathname, item.href)}
                collapsed={collapsed}
                onNavigate={onNavigate}
              />
            </li>
          ))}
        </ul>
      </nav>

      <div className={cn("pb-2", collapsed ? "px-1.5" : "px-2")}>
        <ul className="flex flex-col gap-0.5">
          {APP_NAV_PINNED.map((item) => (
            <li key={item.href}>
              <SidebarItem
                item={item}
                active={isNavItemActive(pathname, item.href)}
                collapsed={collapsed}
                onNavigate={onNavigate}
              />
            </li>
          ))}
        </ul>
      </div>

      <div
        className={cn(
          "border-t border-sidebar-border",
          collapsed ? "flex justify-center p-2" : "p-3"
        )}
      >
        {userMenu}
      </div>
    </aside>
  )
}

/**
 * One rail item. Collapsed, the icon alone, named by a tooltip and for a
 * screen reader.
 */
function SidebarItem({
  item,
  active,
  collapsed = false,
  onNavigate,
}: {
  item: AppNavItem
  active: boolean
  collapsed?: boolean
  onNavigate?: () => void
}) {
  if (collapsed) {
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={cn(
                "relative mx-auto grid size-9 place-items-center rounded-lg transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
                active
                  ? "bg-sidebar-accent text-sidebar-primary"
                  : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
              )}
            />
          }
        >
          <item.icon aria-hidden className="size-4" />
          <span className="sr-only">{item.label}</span>
        </TooltipTrigger>
        <TooltipContent side="right">{item.label}</TooltipContent>
      </Tooltip>
    )
  }

  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-sm transition-colors outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring",
        active
          ? "bg-sidebar-accent font-medium text-sidebar-primary"
          : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-foreground"
      )}
    >
      <item.icon aria-hidden className="size-4" />
      <span className="flex-1 truncate">{item.label}</span>
    </Link>
  )
}
