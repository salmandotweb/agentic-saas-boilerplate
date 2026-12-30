import {
  FolderKanbanIcon,
  LayoutDashboardIcon,
  MessagesSquareIcon,
  SettingsIcon,
  BrainCircuitIcon,
  type LucideIcon,
} from "lucide-react"

import { APP_ROUTES, type AppRoute } from "@/lib/routes"

export type AppNavItem = {
  href: AppRoute
  label: string
  icon: LucideIcon
}

/**
 * A label and an icon for each authenticated surface. The paths themselves
 * come from `lib/routes`, which the proxy and the query client also read; this
 * module never invents one. Add your product's sections here.
 */
export const APP_NAV: readonly AppNavItem[] = [
  {
    href: APP_ROUTES.dashboard,
    label: "Dashboard",
    icon: LayoutDashboardIcon,
  },
  { href: APP_ROUTES.projects, label: "Projects", icon: FolderKanbanIcon },
  { href: APP_ROUTES.ai, label: "AI", icon: BrainCircuitIcon },
  { href: APP_ROUTES.chat, label: "Chat", icon: MessagesSquareIcon },
]

/** Pinned to the bottom of the sidebar, away from the working set. */
export const APP_NAV_PINNED: readonly AppNavItem[] = [
  { href: APP_ROUTES.settings, label: "Settings", icon: SettingsIcon },
]

/** A nav item is active for its own route and anything nested under it. */
export function isNavItemActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`)
}
