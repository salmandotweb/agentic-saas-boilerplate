"use client"

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@acme/ui/components/sheet"
import { useIsMobile } from "@acme/ui/hooks/use-mobile"
import { usePathname, useRouter } from "next/navigation"
import { type ReactNode, useState } from "react"

import { useSignOut } from "@/features/auth/hooks/use-sign-in"
import { NewProject } from "@/features/projects/components/new-project"
import { CreateWorkspaceDialog } from "@/features/settings/components/new-workspace"
import {
  useSaveRail,
  useSession,
  useSwitchWorkspace,
  useToggleTheme,
} from "@/hooks/use-session"
import { toastFailure } from "@/lib/query-client"
import { roleAllows } from "@/lib/roles"

import { AppSidebar } from "./app-sidebar"
import { AppTopbar } from "./app-topbar"
import { useShellCommands } from "./command-palette"
import { UserMenu } from "./user-menu"
import { WorkspaceSwitcher } from "./workspace-switcher"

/**
 * The shell's containers: the only components in the frame that read the
 * session. Everything they render is a prop-driven view, and none of it
 * comes from a fixture — the account menu and the switcher from the
 * `GET /auth/me` envelope.
 */

/**
 * The account menu, with sign-out. The sidebar carries it as the user chip,
 * and as the avatar alone (`compact`) while the sidebar is collapsed; below
 * 768 it is in the sidebar's sheet. A failed sign-out is a toast, because
 * the menu has closed by then.
 */
export function ShellUserMenu({ variant }: { variant?: "chip" | "compact" }) {
  const { user, workspace } = useSession()
  const signOut = useSignOut()

  return (
    <UserMenu
      variant={variant}
      user={{
        name: user.name,
        email: user.email,
        avatarUrl: user.avatar_url,
        role: workspace?.role ?? null,
      }}
      signingOut={signOut.isPending || signOut.isSuccess}
      onSignOut={() =>
        signOut.mutate(undefined, {
          onError: (error) =>
            toastFailure("Sign-out failed. You are still signed in.", error),
        })
      }
    />
  )
}

export function ShellSidebar({
  collapsed = false,
  onNavigate,
  className,
}: {
  collapsed?: boolean
  onNavigate?: () => void
  className?: string
}) {
  return (
    <AppSidebar
      className={className}
      collapsed={collapsed}
      onNavigate={onNavigate}
      userMenu={<ShellUserMenu variant={collapsed ? "compact" : "chip"} />}
    />
  )
}

/**
 * The switcher over the envelope, and "Create workspace"'s dialog: a new
 * Workspace is switched to at once, landing on its `/dashboard`. Should that
 * switch fail, the route is still read again, so the new Workspace is listed
 * to switch to by hand. While a switch lands, the switcher already names the
 * Workspace chosen; a failed one names the old one again.
 */
function ShellSwitcher() {
  const { workspaces, workspace } = useSession()
  const switchWorkspace = useSwitchWorkspace()
  const router = useRouter()
  const [creating, setCreating] = useState(false)

  // Where a switch in flight is going: a Workspace the envelope lists (one
  // just created is not in it until the route is read again).
  const landingWorkspace = switchWorkspace.isPending
    ? workspaces.find(({ id }) => id === switchWorkspace.variables)
    : undefined

  return (
    <>
      <WorkspaceSwitcher
        workspaces={workspaces.map(({ id, name, slug, role, plan }) => ({
          id,
          name,
          slug,
          role,
          plan,
        }))}
        activeWorkspaceId={landingWorkspace?.id ?? workspace?.id ?? null}
        pending={switchWorkspace.isPending}
        onSelectWorkspace={(id) => switchWorkspace.mutate(id)}
        onCreateWorkspace={() => setCreating(true)}
      />
      <CreateWorkspaceDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(id) =>
          switchWorkspace.mutate(id, { onError: () => router.refresh() })
        }
      />
    </>
  )
}

/** The top bar's one highlighted action, to a Member who may take it. */
function ShellPrimaryAction() {
  const { workspace } = useSession()
  if (!workspace || !roleAllows(workspace.role, "editProjects")) return null
  return (
    <NewProject
      workspaceId={workspace.id}
      variant="highlight"
      projectLimit={workspace.limits.projects}
      role={workspace.role}
    />
  )
}

/**
 * The frame every `(app)` page sits in (scope 08): the sidebar, the top bar,
 * a notice above the page, and the page's `<main>` at the shell's width and
 * padding — pages never add their own. It holds the sidebar's state —
 * collapsed from `user_preferences.sidebar_collapsed`, so the first paint is
 * already right and a reload or another browser opens it the same way, and
 * written back on each toggle — and, below 768, the sidebar's `Sheet`, which
 * a followed link or a new route closes.
 */
export function ShellFrame({
  notice,
  children,
}: {
  /** What sits between the top bar and the page: the verify notice. */
  notice?: ReactNode
  children: ReactNode
}) {
  const { preferences } = useSession()
  const pathname = usePathname()
  const saveRail = useSaveRail()
  const toggleTheme = useToggleTheme()
  const commands = useShellCommands()
  // Below 768 only: widened past it, the desktop sidebar is back and the
  // sheet has nothing to add.
  const narrow = useIsMobile()
  const [collapsed, setCollapsed] = useState(preferences.sidebar_collapsed)
  const [navigationOpen, setNavigationOpen] = useState(false)
  // A new route closes the sheet, whatever took the reader there — the
  // account menu's links open from a popup outside the sidebar.
  const [openedOn, setOpenedOn] = useState(pathname)
  if (openedOn !== pathname) {
    setOpenedOn(pathname)
    setNavigationOpen(false)
  }

  return (
    <div className="flex h-svh overflow-hidden bg-background">
      <a
        href="#main"
        className="sr-only z-50 rounded-lg bg-background p-3 text-primary focus:not-sr-only focus:fixed focus:top-2 focus:left-2"
      >
        Skip to content
      </a>

      <ShellSidebar collapsed={collapsed} className="hidden md:flex" />

      <Sheet open={navigationOpen && narrow} onOpenChange={setNavigationOpen}>
        <SheetContent side="left" className="gap-0 p-0 data-[side=left]:w-72">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SheetDescription className="sr-only">
            Sections, settings and your account.
          </SheetDescription>
          <ShellSidebar
            className="h-full w-full border-r-0"
            onNavigate={() => setNavigationOpen(false)}
          />
        </SheetContent>
      </Sheet>

      <div className="flex min-w-0 flex-1 flex-col">
        <AppTopbar
          primaryAction={<ShellPrimaryAction />}
          switcher={<ShellSwitcher />}
          railCollapsed={collapsed}
          onRailToggle={() => {
            setCollapsed(!collapsed)
            saveRail(!collapsed)
          }}
          onOpenNavigation={() => setNavigationOpen(true)}
          onSearch={() => commands?.openPalette()}
          onToggleTheme={toggleTheme}
        />
        {notice}
        <main id="main" className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-[1600px] px-4 py-8 sm:px-6 md:py-10">
            {children}
          </div>
        </main>
      </div>
    </div>
  )
}
