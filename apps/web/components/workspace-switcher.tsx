"use client"

import type { MemberRole, Plan } from "@acme/shared"
import { Badge } from "@acme/ui/components/badge"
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
import { cn } from "@acme/ui/lib/utils"
import {
  CheckIcon,
  ChevronsUpDownIcon,
  LoaderCircleIcon,
  PlusIcon,
  SettingsIcon,
} from "lucide-react"
import Link from "next/link"

import { humanizeState } from "@/components/formatters"
import { APP_ROUTES } from "@/lib/routes"

export type WorkspaceOption = {
  id: string
  name: string
  /** The Workspace's display identity (ADR-006); never part of a link. */
  slug: string
  role: MemberRole
  plan: Plan
}

/**
 * The Workspace switcher: the top bar's location (ADR-006). Every Workspace
 * in the session envelope with its slug, the caller's role and its plan,
 * then "Create workspace" and the active Workspace's settings. A choice is
 * written to `user_preferences` by the caller, so the next sign-in returns
 * to it; "Create workspace" asks the caller to open its dialog (scope 02).
 *
 * While a choice is being saved and the next page loads (`pending`), the
 * trigger already names where the reader is going — the caller passes the
 * chosen id as the active one — muted, with a spinner for the chevron.
 */
export function WorkspaceSwitcher({
  workspaces,
  activeWorkspaceId,
  pending = false,
  onSelectWorkspace,
  onCreateWorkspace,
}: {
  workspaces: readonly WorkspaceOption[]
  activeWorkspaceId: string | null
  pending?: boolean
  onSelectWorkspace: (workspaceId: string) => void
  /** "Create workspace": the caller opens the dialog that creates one. */
  onCreateWorkspace: () => void
}) {
  const workspace = workspaces.find((item) => item.id === activeWorkspaceId)

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="sm" />}
          aria-label="Switch workspace"
          aria-busy={pending}
          data-pending={pending || undefined}
          className="max-w-full min-w-0 shrink"
        >
          <span
            className={cn(
              "min-w-0 truncate font-medium",
              pending && "text-muted-foreground"
            )}
          >
            {workspace?.name ?? "No workspace"}
          </span>
          {pending ? (
            <LoaderCircleIcon
              aria-hidden
              data-slot="switcher-spinner"
              className="animate-spin text-muted-foreground motion-reduce:animate-none"
            />
          ) : (
            <ChevronsUpDownIcon aria-hidden className="text-muted-foreground" />
          )}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-72">
          <DropdownMenuGroup>
            <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
            {workspaces.map((item) => (
              <DropdownMenuItem
                key={item.id}
                disabled={pending}
                onClick={() => {
                  if (item.id !== activeWorkspaceId) onSelectWorkspace(item.id)
                }}
              >
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{item.name}</span>
                  <span className="flex min-w-0 items-baseline gap-2 text-muted-foreground">
                    <span
                      data-slot="workspace-slug"
                      className="truncate font-mono text-xs"
                    >
                      {item.slug}
                    </span>
                    <span className="shrink-0 type-label">
                      {humanizeState(item.role)}
                    </span>
                  </span>
                </span>
                <Badge variant="mono">{humanizeState(item.plan)}</Badge>
                <CheckIcon
                  aria-hidden
                  className={cn(
                    "text-primary",
                    item.id !== activeWorkspaceId && "invisible"
                  )}
                />
                {item.id === activeWorkspaceId ? (
                  <span className="sr-only">(current)</span>
                ) : null}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem disabled={pending} onClick={onCreateWorkspace}>
              <PlusIcon aria-hidden />
              Create workspace
            </DropdownMenuItem>
          </DropdownMenuGroup>

          {workspace ? (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem render={<Link href={APP_ROUTES.settings} />}>
                <SettingsIcon aria-hidden />
                Workspace settings
              </DropdownMenuItem>
            </>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
      {/* Said as the choice is made: the menu has closed by then. */}
      <span role="status" className="sr-only">
        {pending ? "Switching…" : ""}
      </span>
    </>
  )
}
