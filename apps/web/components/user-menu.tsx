"use client"

import type { MemberRole } from "@acme/shared"
import { Avatar, AvatarFallback, AvatarImage } from "@acme/ui/components/avatar"
import { Button } from "@acme/ui/components/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@acme/ui/components/dropdown-menu"
import {
  BookOpenIcon,
  ChevronsUpDownIcon,
  LifeBuoyIcon,
  LogOutIcon,
  UserRoundIcon,
} from "lucide-react"
import Link from "next/link"

import { humanizeState } from "@/components/formatters"
import { ACCOUNT_ROUTES, MARKETING_ROUTES } from "@/lib/routes"
import { initials } from "@/lib/utils"

import { supportHref } from "./support-link"

export type UserMenuUser = {
  name: string
  email: string
  avatarUrl: string | null
  /** The role in the active Workspace; absent for a User with none. */
  role: MemberRole | null
}

/**
 * The account menu (scope 08). `chip` is the rail's user chip: initials,
 * name and role in the active Workspace. `compact` is the avatar alone, for
 * the rail collapsed to its icons (`user_preferences.sidebar_collapsed`).
 * Below 768 the rail is the top bar's `Sheet`, chip and all. It opens the
 * account's own pages (`/account`), the two ways to get help — the docs, and
 * an email to support — and signs out last: this browser's session only
 * (scope 01); every session at once is `/account/security`'s.
 */
export function UserMenu({
  user,
  variant = "chip",
  signingOut = false,
  onSignOut,
}: {
  user: UserMenuUser
  variant?: "chip" | "compact"
  signingOut?: boolean
  onSignOut: () => void
}) {
  const avatar = (
    <Avatar size={variant === "compact" ? "sm" : "default"}>
      {user.avatarUrl ? <AvatarImage src={user.avatarUrl} alt="" /> : null}
      <AvatarFallback>{initials(user.name)}</AvatarFallback>
    </Avatar>
  )

  return (
    <DropdownMenu>
      {variant === "compact" ? (
        <DropdownMenuTrigger
          aria-label="Account menu"
          render={<Button variant="ghost" size="icon-sm" />}
        >
          {avatar}
        </DropdownMenuTrigger>
      ) : (
        <DropdownMenuTrigger
          aria-label="Account menu"
          className="flex w-full items-center gap-3 rounded-lg p-1.5 text-left transition-colors outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-sidebar-ring aria-expanded:bg-sidebar-accent"
        >
          {avatar}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">
              {user.name}
            </span>
            <span className="block truncate type-label text-muted-foreground">
              {user.role ? humanizeState(user.role) : "No workspace"}
            </span>
          </span>
          <ChevronsUpDownIcon
            aria-hidden
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        </DropdownMenuTrigger>
      )}
      <DropdownMenuContent
        side={variant === "compact" ? "right" : "top"}
        align={variant === "compact" ? "end" : "start"}
        className="w-56"
      >
        <DropdownMenuGroup>
          <DropdownMenuLabel className="flex flex-col gap-0.5">
            <span className="truncate text-sm font-medium text-foreground">
              {user.name}
            </span>
            <span className="truncate font-mono text-2xs text-muted-foreground">
              {user.email}
            </span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link href={ACCOUNT_ROUTES.profile} />}>
          <UserRoundIcon aria-hidden />
          Account
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link href={MARKETING_ROUTES.docs} />}>
          <BookOpenIcon aria-hidden />
          Help
        </DropdownMenuItem>
        <DropdownMenuItem render={<a href={supportHref()} />}>
          <LifeBuoyIcon aria-hidden />
          Contact support
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onSignOut} disabled={signingOut}>
          <LogOutIcon aria-hidden />
          {signingOut ? "Signing out…" : "Sign out"}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
