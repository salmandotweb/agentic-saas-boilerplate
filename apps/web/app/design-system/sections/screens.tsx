"use client"

import { INVITATION_STATE } from "@acme/shared/constants/derived-state"
import type { OAuthProviderAvailability } from "@acme/shared/schemas"
import { Button } from "@acme/ui/components/button"
import { MetricCard, MetricCardGrid } from "@acme/ui/components/metric-card"
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@acme/ui/components/tabs"
import { PlusIcon, UserPlusIcon } from "lucide-react"
import { useState } from "react"

import { AppSidebar } from "@/components/app-sidebar"
import { AppTopbar } from "@/components/app-topbar"
import { CommandPaletteView } from "@/components/command-palette-view"
import {
  DangerConfirm,
  DangerZone,
  DangerZoneRow,
} from "@/components/danger-zone"
import { humanizeState } from "@/components/formatters"
import { ShortcutReference } from "@/components/keyboard-shortcuts"
import { RouteTabs } from "@/components/route-tabs"
import { UserMenu } from "@/components/user-menu"
import { WorkspaceSwitcher } from "@/components/workspace-switcher"
import { profileValues } from "@/features/account/account-form"
import { AccountDangerZone } from "@/features/account/components/account-danger-zone"
import { PasswordForm } from "@/features/account/components/password-form"
import { PreferencesForm } from "@/features/account/components/preferences-form"
import { ProfileForm } from "@/features/account/components/profile-form"
import { SessionsList } from "@/features/account/components/sessions-list"
import {
  accountSessionFixtures,
  currentSessionFixture,
  otherSessionFixtures,
} from "@/features/account/fixtures"
import { AuditLogView } from "@/features/audit-log/components/audit-log-view"
import { AuthRouteError } from "@/features/auth/components/auth-route-error"
import { InviteLandingView } from "@/features/auth/components/invite-landing-view"
import { NewPasswordForm } from "@/features/auth/components/new-password-form"
import { OAuthButtonsView } from "@/features/auth/components/oauth-buttons"
import { RequestResetForm } from "@/features/auth/components/request-reset-form"
import { SignInForm } from "@/features/auth/components/sign-in-form"
import { SignUpForm } from "@/features/auth/components/sign-up-form"
import { VerifyEmailNoticeView } from "@/features/auth/components/verify-email-notice"
import { VerifyEmailView } from "@/features/auth/components/verify-email-view"
import {
  ADA_WORKSPACE_ID,
  invitationPreviewFixture,
  sessionFixture,
} from "@/features/auth/fixtures"
import { SESSION_ENDED_NOTICE } from "@/features/auth/search-params"
import { LEGAL_PAGES, legalLink } from "@/features/legal/content"
import { OnboardingCardView } from "@/features/dashboard/components/onboarding-card-view"
import { PlanHint } from "@/features/dashboard/components/plan-hint"
import { RecentProjects } from "@/features/dashboard/components/recent-projects"
import { InviteDialog } from "@/features/members/components/invite-dialog"
import { MembersView } from "@/features/members/components/members-view"
import {
  invitationFixtures,
  memberFixtures,
  ownerFixture,
} from "@/features/members/fixtures"
import { NewProjectDialog } from "@/features/projects/components/new-project-dialog"
import {
  PROJECT_CONSEQUENCES,
  ProjectDangerZone,
  RestoreProjectConfirm,
} from "@/features/projects/components/project-danger-zone"
import { ArchivedNotice } from "@/features/projects/components/project-header"
import { ProjectList } from "@/features/projects/components/project-list"
import { ProjectOverview } from "@/features/projects/components/project-overview"
import { readOnlyReason } from "@/features/projects/components/project-settings"
import { ProjectSettingsForm } from "@/features/projects/components/project-settings-form"
import { projectRecordFixtures } from "@/features/projects/fixtures"
import { projectValues } from "@/features/projects/project-form"
import { NewWorkspaceDialog } from "@/features/settings/components/new-workspace-dialog"
import { WorkspaceDangerZone } from "@/features/settings/components/workspace-danger-zone"
import { WorkspaceGeneralForm } from "@/features/settings/components/workspace-general-form"
import {
  ACCOUNT_ROUTES,
  projectSettingsPath,
  SETTINGS_ROUTES,
} from "@/lib/routes"

import {
  GalleryRow,
  GallerySection,
  Specimen,
  SpecimenGrid,
} from "../gallery-kit"
import {
  auditEventSamples,
  auditLogActions,
  landed,
  membersActions,
  noop,
  paletteRecentSample,
  paletteSample,
  panelFailure,
  projectLimit,
  refused,
  routeFailure,
  seatLimit,
  sessionsActions,
  switcherWorkspaces,
  workspaceTransfer,
} from "../samples"

const ADA = sessionFixture.user
const [ADA_WORKSPACE] = sessionFixture.workspaces

/** The chip in the rail's foot, as the session feeds it. */
function userMenu(variant: "chip" | "compact" = "chip") {
  return (
    <UserMenu
      variant={variant}
      user={{
        name: ADA.name,
        email: ADA.email,
        avatarUrl: null,
        role: ADA_WORKSPACE?.role ?? null,
      }}
      onSignOut={noop}
    />
  )
}

/**
 * The top bar's one brand action, as `NewProject` draws it there for a
 * Member who may create one; the real one opens its dialog through React
 * Query, which the gallery does not run.
 */
function NewProjectAction() {
  return (
    <Button size="sm" variant="highlight">
      <PlusIcon data-icon="inline-start" aria-hidden />
      New project
    </Button>
  )
}

export function ShellSection() {
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [creatingWorkspace, setCreatingWorkspace] = useState(false)
  const [workspaceDialog, setWorkspaceDialog] = useState<
    "field" | "creating" | null
  >(null)

  return (
    <GallerySection
      id="shell"
      title="The sidebar, the top bar, the palette and the verify notice"
      description="The shell's own pieces, fed as the session feeds them. The sidebar lists the product's sections with Settings pinned below; collapsed, it keeps their icons, each named by a tooltip, and below 768 the top bar's menu opens it as a sheet. The top bar's New project is the screen's one brand-coloured action."
    >
      <div className="grid gap-4 sm:grid-cols-[16rem_auto] sm:justify-start">
        <Specimen
          title="Expanded"
          note="The sections, Settings pinned, the account chip"
          className="p-0"
        >
          <div className="flex h-[30rem] overflow-hidden">
            <AppSidebar userMenu={userMenu()} className="w-full" />
          </div>
        </Specimen>
        <Specimen
          title="Collapsed"
          note="sidebar_collapsed: icons, named by a tooltip"
          className="w-fit p-0"
        >
          <div className="flex h-[30rem] overflow-hidden">
            <AppSidebar userMenu={userMenu("compact")} collapsed />
          </div>
        </Specimen>
      </div>
      <div className="flex flex-col gap-3">
        <span className="type-label text-muted-foreground">
          Top bar: the sidebar&apos;s control, the switcher, search, the theme
          and the one brand action
        </span>
        <div className="overflow-hidden rounded-lg border border-border">
          <AppTopbar
            switcher={
              <WorkspaceSwitcher
                workspaces={switcherWorkspaces}
                activeWorkspaceId={ADA_WORKSPACE?.id ?? null}
                onSelectWorkspace={noop}
                onCreateWorkspace={noop}
              />
            }
            onRailToggle={noop}
            onOpenNavigation={noop}
            onSearch={() => setPaletteOpen(true)}
            onToggleTheme={noop}
            primaryAction={<NewProjectAction />}
          />
        </div>
      </div>
      <SpecimenGrid>
        <Specimen
          title="Command palette"
          note="⌘K: recent picks first, then pages, Projects, Workspaces and actions; a pasted proj_ id opens"
        >
          <Button variant="outline" onClick={() => setPaletteOpen(true)}>
            Open the shell&apos;s palette
          </Button>
          <CommandPaletteView
            open={paletteOpen}
            onOpenChange={(open) => {
              setPaletteOpen(open)
              setQuery("")
            }}
            query={query}
            onQueryChange={setQuery}
            commands={paletteSample}
            recent={paletteRecentSample}
            onSelect={() => setPaletteOpen(false)}
          />
        </Specimen>
        <Specimen
          title="Keyboard shortcuts"
          note="? opens it as a sheet: the g chords, ⌘K, D"
          className="p-0"
        >
          <ShortcutReference />
        </Specimen>
      </SpecimenGrid>
      <GalleryRow label="Switcher: ready, and switching">
        <WorkspaceSwitcher
          workspaces={switcherWorkspaces}
          activeWorkspaceId={ADA_WORKSPACE?.id ?? null}
          onSelectWorkspace={noop}
          onCreateWorkspace={() => setCreatingWorkspace(true)}
        />
        <WorkspaceSwitcher
          workspaces={switcherWorkspaces}
          activeWorkspaceId={ADA_WORKSPACE?.id ?? null}
          pending
          onSelectWorkspace={noop}
          onCreateWorkspace={noop}
        />
      </GalleryRow>
      <GalleryRow label="Create workspace: refused above the fields, a field's own under it, and creating">
        <Button variant="outline" onClick={() => setCreatingWorkspace(true)}>
          <PlusIcon aria-hidden data-icon="inline-start" />
          Create workspace
        </Button>
        <NewWorkspaceDialog
          open={creatingWorkspace}
          onOpenChange={setCreatingWorkspace}
          status="idle"
          serverErrors={{}}
          failure="You already own 10 workspaces. Delete one, or transfer it to another member, before creating another."
          onSubmit={noop}
        />
        <Button variant="outline" onClick={() => setWorkspaceDialog("field")}>
          Slug taken
        </Button>
        <NewWorkspaceDialog
          open={workspaceDialog === "field"}
          onOpenChange={(open) => setWorkspaceDialog(open ? "field" : null)}
          status="idle"
          serverErrors={{ slug: "That slug is taken. Try ada-2." }}
          failure={null}
          onSubmit={noop}
        />
        <Button
          variant="outline"
          onClick={() => setWorkspaceDialog("creating")}
        >
          Creating
        </Button>
        <NewWorkspaceDialog
          open={workspaceDialog === "creating"}
          onOpenChange={(open) => setWorkspaceDialog(open ? "creating" : null)}
          status="creating"
          serverErrors={{}}
          failure={null}
          onSubmit={noop}
        />
      </GalleryRow>
      <GalleryRow label="Account menu: the chip, and the collapsed rail's avatar">
        {userMenu()}
        {userMenu("compact")}
      </GalleryRow>
      <div className="flex flex-col gap-3">
        <span className="type-label text-muted-foreground">
          Verify notice: idle, sending, sent, failed
        </span>
        <div className="overflow-hidden rounded-lg border border-border">
          <VerifyEmailNoticeView
            email={ADA.email}
            resend={{ status: "idle" }}
            onResend={noop}
          />
          <VerifyEmailNoticeView
            email={ADA.email}
            resend={{ status: "sending" }}
            onResend={noop}
          />
          <VerifyEmailNoticeView
            email={ADA.email}
            resend={{ status: "sent" }}
            onResend={noop}
          />
          <VerifyEmailNoticeView
            email={ADA.email}
            resend={{
              status: "failed",
              detail: "The link could not be sent. Try again in a minute.",
            }}
            onResend={noop}
          />
        </div>
      </div>
    </GallerySection>
  )
}

const NOTHING_DONE = {
  name_workspace: false,
  invite_teammate: false,
  create_project: false,
} as const

export function DashboardSection() {
  const active = projectRecordFixtures.filter((row) => row.state === "active")

  return (
    <GallerySection
      id="dashboard"
      title="The dashboard: getting started, the overview and recent projects"
      description="Where sign-in lands. The onboarding card holds three steps derived from the workspace — name it, invite someone, create a project — each ticking in place, and the card is gone once all three hold or it is dismissed. A step the role cannot take says whom to ask. Its loading and per-panel failures are under Loading and Errors."
    >
      <SpecimenGrid>
        <Specimen
          title="A new owner"
          note="Nothing done; the next step is the one filled CTA"
        >
          <OnboardingCardView
            workspaceName="Ada's workspace"
            steps={NOTHING_DONE}
            canRename
            canInvite
            canCreateProject
            onRename={noop}
            onInvite={noop}
            onCreateProject={noop}
            onDismiss={noop}
          />
        </Specimen>
        <Specimen
          title="Renaming on the card"
          note="Rename opens the name field in its row; Save is the filled CTA, and a refusal sits under the field"
        >
          <OnboardingCardView
            workspaceName="Ada's workspace"
            steps={NOTHING_DONE}
            canRename
            canInvite
            canCreateProject
            onRename={noop}
            defaultRenameOpen
            renameFailure="We could not reach Acme. Check your connection and try again."
            onInvite={noop}
            onCreateProject={noop}
            onDismiss={noop}
          />
        </Specimen>
        <Specimen
          title="Two of three"
          note="Renamed and invited, each ticked in place"
        >
          <OnboardingCardView
            workspaceName="Analytical Engines"
            steps={{
              ...NOTHING_DONE,
              name_workspace: true,
              invite_teammate: true,
            }}
            canRename
            canInvite
            canCreateProject
            onRename={noop}
            onInvite={noop}
            onCreateProject={noop}
            onDismiss={noop}
          />
        </Specimen>
        <Specimen
          title="A viewer"
          note="The same three steps; each says whom to ask"
        >
          <OnboardingCardView
            workspaceName="Ada's workspace"
            steps={{ ...NOTHING_DONE, invite_teammate: true }}
            canRename={false}
            canInvite={false}
            canCreateProject={false}
            onRename={noop}
            onInvite={noop}
            onCreateProject={noop}
            onDismiss={noop}
          />
        </Specimen>
        <Specimen
          title="Dismiss did not save"
          note="Said below the steps; the button stays"
        >
          <OnboardingCardView
            workspaceName="Analytical Engines"
            steps={{
              ...NOTHING_DONE,
              name_workspace: true,
              invite_teammate: true,
            }}
            canRename
            canInvite
            canCreateProject
            onRename={noop}
            onInvite={noop}
            onCreateProject={noop}
            onDismiss={noop}
            dismissFailure="We could not reach Acme. Check your connection and try again."
          />
        </Specimen>
      </SpecimenGrid>
      <Specimen
        title="The overview"
        note="/dashboard: members, active projects and the plan, each against what the plan allows"
      >
        <MetricCardGrid>
          <MetricCard label="Members" value="2" hint="3 seats on this plan" />
          <MetricCard
            label="Active projects"
            value={String(active.length)}
            hint="3 active projects on this plan"
          />
          <MetricCard
            label="Plan"
            value={humanizeState(ADA_WORKSPACE?.plan ?? "free")}
            hint={<PlanHint role={ADA_WORKSPACE?.role ?? "owner"} />}
          />
        </MetricCardGrid>
      </Specimen>
      <Specimen
        title="Recent projects"
        note="/dashboard: the newest active projects, each a link to its overview"
      >
        <RecentProjects
          projects={active}
          workspace={{
            id: ADA_WORKSPACE?.id ?? "",
            role: "owner",
            projectLimit: 3,
          }}
        />
      </Specimen>
    </GallerySection>
  )
}

export function ProjectsSection() {
  const [creating, setCreating] = useState(false)
  const [projectDialog, setProjectDialog] = useState<
    "full" | "refused" | "creating" | null
  >(null)
  const active = projectRecordFixtures.filter((row) => row.state === "active")
  const archived = projectRecordFixtures.filter(
    (row) => row.state === "archived"
  )
  const [project] = active
  const [archivedProject] = archived

  return (
    <GallerySection
      id="projects"
      title="Projects"
      description="The template's example resource. The list's cards open a project's overview; the archived ones have their own view. New project is ink on the page and, past the Free limit, shows the limit inline in its dialog. Settings are read-only below member and on an archived project."
    >
      <Specimen title="Active" note="/projects">
        <ProjectList
          view="active"
          projects={active}
          createAction={
            <Button size="sm">
              <PlusIcon aria-hidden data-icon="inline-start" />
              New project
            </Button>
          }
        />
      </Specimen>
      <Specimen title="Archived" note="/projects?state=archived">
        <ProjectList view="archived" projects={archived} />
      </Specimen>
      {project ? (
        <Specimen
          title="Overview"
          note="/projects/:projectId: the project's details"
        >
          <ProjectOverview project={project} />
        </Specimen>
      ) : null}
      <GalleryRow label="New project dialog: past the plan's limit, full before typing, refused, creating">
        <Button onClick={() => setCreating(true)}>
          <PlusIcon aria-hidden data-icon="inline-start" />
          New project
        </Button>
        <NewProjectDialog
          open={creating}
          onOpenChange={setCreating}
          status="idle"
          serverErrors={{}}
          failure={null}
          planLimit={projectLimit}
          onSubmit={noop}
        />
        <Button variant="outline" onClick={() => setProjectDialog("full")}>
          Full, a member
        </Button>
        <NewProjectDialog
          open={projectDialog === "full"}
          onOpenChange={(open) => setProjectDialog(open ? "full" : null)}
          status="idle"
          serverErrors={{}}
          failure={null}
          planLimit={null}
          allowance={{ used: 3, limit: 3 }}
          canArchive={false}
          onSubmit={noop}
        />
        <Button variant="outline" onClick={() => setProjectDialog("refused")}>
          Refused
        </Button>
        <NewProjectDialog
          open={projectDialog === "refused"}
          onOpenChange={(open) => setProjectDialog(open ? "refused" : null)}
          status="idle"
          serverErrors={{ slug: "That slug is taken. Try checkout-v3." }}
          failure="We could not reach Acme. Check your connection and try again."
          planLimit={null}
          onSubmit={noop}
        />
        <Button variant="outline" onClick={() => setProjectDialog("creating")}>
          Creating
        </Button>
        <NewProjectDialog
          open={projectDialog === "creating"}
          onOpenChange={(open) => setProjectDialog(open ? "creating" : null)}
          status="creating"
          serverErrors={{}}
          failure={null}
          planLimit={null}
          onSubmit={noop}
        />
      </GalleryRow>
      <SpecimenGrid>
        {project ? (
          <Specimen
            title="Settings, member and above"
            note={projectSettingsPath(project.id)}
          >
            <ProjectSettingsForm
              saved={projectValues(project)}
              editable
              readOnlyReason=""
              status="idle"
              serverErrors={{}}
              failure={null}
              notice="Saved."
              onSubmit={noop}
            />
          </Specimen>
        ) : null}
        {project ? (
          <Specimen
            title="Settings, saving"
            note="The save held while it lands"
          >
            <ProjectSettingsForm
              saved={projectValues(project)}
              editable
              readOnlyReason=""
              status="saving"
              serverErrors={{}}
              failure={null}
              notice={null}
              onSubmit={noop}
            />
          </Specimen>
        ) : null}
        {project ? (
          <Specimen
            title="Settings, save refused"
            note="A field's refusal under it; one about no field above the form"
          >
            <ProjectSettingsForm
              saved={projectValues(project)}
              editable
              readOnlyReason=""
              status="idle"
              serverErrors={{ slug: "That slug is taken. Try checkout-v3." }}
              failure="We could not reach Acme. Check your connection and try again."
              notice={null}
              onSubmit={noop}
            />
          </Specimen>
        ) : null}
        {archivedProject ? (
          <Specimen
            title="Settings, archived"
            note="Read-only, with the reason"
          >
            <ProjectSettingsForm
              saved={projectValues(archivedProject)}
              editable={false}
              readOnlyReason={readOnlyReason("admin", true)}
              status="idle"
              serverErrors={{}}
              failure={null}
              notice={null}
              onSubmit={noop}
            />
          </Specimen>
        ) : null}
      </SpecimenGrid>
      <SpecimenGrid>
        <Specimen
          title="Archived, admin and above"
          note="On every tab of the project: restore beside the line, refused in its dialog"
        >
          <ArchivedNotice
            restore={
              <RestoreProjectConfirm
                name={archivedProject?.name ?? "Legacy billing"}
                write={{
                  pending: false,
                  failure:
                    "We could not reach Acme. Check your connection and try again.",
                  planLimit: null,
                }}
                onRestore={refused}
                onDismiss={noop}
              />
            }
          />
        </Specimen>
        <Specimen
          title="Archived, admin on the settings tab"
          note="The danger zone below restores it, so the line points there"
        >
          <ArchivedNotice restore="below" />
        </Specimen>
        <Specimen
          title="Archived, below admin"
          note="Who to ask, in place of the restore"
        >
          <ArchivedNotice restore={null} />
        </Specimen>
      </SpecimenGrid>
    </GallerySection>
  )
}

export function MembersSection() {
  const [inviting, setInviting] = useState(false)
  const expired = invitationFixtures.find((row) => row.state === "expired")

  return (
    <GallerySection
      id="members"
      title="Members and invitations"
      description="The Members table with the role changed inline, removal behind the member's name, and for admin and above the open invitations with resend and revoke. Your own row offers Leave, behind the workspace's name; the owner's offers nothing, and on their own the way to the transfer. The seat counter reads the envelope's limits."
    >
      <Specimen
        title="The owner's view"
        note="A refused role change on its row; a resend refused for seats, another refused outright; Remove and Revoke refused in their dialogs; to leave, transfer first"
      >
        <MembersView
          workspaceName="Ada's workspace"
          meId={ownerFixture.user_id}
          canManage
          members={memberFixtures}
          invitations={invitationFixtures}
          seatLimit={3}
          actions={membersActions({
            onInvite: () => setInviting(true),
            removeFailure: "Sam Reyes has already left this workspace.",
            revokeFailure: "That invitation was already accepted.",
            errors: {
              [memberFixtures[1]?.user_id ?? ""]:
                "Only an owner can make someone an admin.",
              [invitationFixtures[0]?.id ?? ""]:
                "That invitation was already accepted.",
            },
            planLimits: expired ? { [expired.id]: seatLimit } : {},
          })}
        />
      </Specimen>
      <Specimen
        title="A member's view"
        note="No invitations and no row actions but Leave on their own row, refused in its dialog"
      >
        <MembersView
          workspaceName="Acme"
          meId={memberFixtures[1]?.user_id ?? ""}
          canManage={false}
          members={memberFixtures}
          invitations={null}
          seatLimit={null}
          actions={membersActions({
            leaveFailure:
              "We could not reach Acme. Check your connection and try again.",
          })}
        />
      </Specimen>
      <GalleryRow label="Invite dialog at the seat limit, with results for lee@, kim@, joe@, ray@ and sam@example.com">
        <Button onClick={() => setInviting(true)}>
          <UserPlusIcon aria-hidden data-icon="inline-start" />
          Invite people
        </Button>
        <InviteDialog
          open={inviting}
          onOpenChange={setInviting}
          seats={{ used: 3, limit: 3 }}
          sending={false}
          results={{
            "lee@example.com": { status: "sent" },
            "kim@example.com": {
              status: "refused",
              message:
                "This workspace's plan allows 3 seats, and every one is taken.",
              planLimit: seatLimit,
            },
            "joe@example.com": {
              status: "refused",
              message:
                "This workspace's plan allows 3 seats, and every one is taken.",
              planLimit: seatLimit,
            },
            "ray@example.com": {
              status: "refused",
              message: "That person is already a member.",
              planLimit: null,
            },
            "sam@example.com": { status: "sending" },
          }}
          onSend={noop}
        />
      </GalleryRow>
    </GallerySection>
  )
}

export function SettingsSection() {
  const [project] = projectRecordFixtures
  const archived = projectRecordFixtures.find((row) => row.state === "archived")

  return (
    <GallerySection
      id="settings"
      title="Settings sections and danger zones"
      description="A settings page is RouteTabs, then SettingsSection cards of labelled rows with a footer for the save, and the danger zone last. A destructive action states its consequence on its row and again in DangerConfirm, is never one click, and asks for the name typed when it cannot be undone."
    >
      <RouteTabs
        label="Settings"
        tabs={[
          { href: SETTINGS_ROUTES.general, label: "General" },
          { href: SETTINGS_ROUTES.members, label: "Members" },
          { href: SETTINGS_ROUTES.billing, label: "Billing" },
          { href: SETTINGS_ROUTES.auditLog, label: "Audit log" },
          { href: SETTINGS_ROUTES.serviceTokens, label: "Service tokens" },
        ]}
        currentHref={SETTINGS_ROUTES.general}
      />
      <SpecimenGrid>
        <Specimen
          title="General, admin and above"
          note="Name and slug, saving only what changed"
        >
          <WorkspaceGeneralForm
            workspaceId={ADA_WORKSPACE_ID}
            saved={{ name: "Ada's workspace", slug: "ada" }}
            editable
            status="idle"
            serverErrors={{ slug: "That slug is taken. Try ada-2." }}
            failure={null}
            notice={null}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="General, below admin"
          note="Plain values and who can change them"
        >
          <WorkspaceGeneralForm
            workspaceId={ADA_WORKSPACE_ID}
            saved={{ name: "Acme", slug: "acme" }}
            editable={false}
            status="idle"
            serverErrors={{}}
            failure={null}
            notice={null}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen title="General, saving" note="The save held while it lands">
          <WorkspaceGeneralForm
            workspaceId={ADA_WORKSPACE_ID}
            saved={{ name: "Ada's workspace", slug: "ada" }}
            editable
            status="saving"
            serverErrors={{}}
            failure={null}
            notice={null}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="General, refused"
          note="A refusal about no one field, above the form"
        >
          <WorkspaceGeneralForm
            workspaceId={ADA_WORKSPACE_ID}
            saved={{ name: "Ada's workspace", slug: "ada" }}
            editable
            status="idle"
            serverErrors={{}}
            failure="We could not reach Acme. Check your connection and try again."
            notice={null}
            onSubmit={noop}
          />
        </Specimen>
      </SpecimenGrid>
      <SpecimenGrid>
        <Specimen
          title="Workspace, the owner"
          note="Transfer picks the new owner from the other members; both rows behind the typed name"
        >
          <WorkspaceDangerZone
            workspaceName="Ada's workspace"
            transfer={workspaceTransfer()}
            canDelete
            deleting={false}
            failure={null}
            onDelete={landed}
          />
        </Specimen>
        <Specimen
          title="Workspace, refused"
          note="Each dialog keeps the API's sentence: open Transfer or Delete"
        >
          <WorkspaceDangerZone
            workspaceName="Ada's workspace"
            transfer={workspaceTransfer({
              failure: "Sam Reyes is no longer a member of this workspace.",
            })}
            canDelete
            deleting={false}
            failure="We could not reach Acme. Check your connection and try again."
            onDelete={refused}
          />
        </Specimen>
        <Specimen
          title="Workspace, anyone else"
          note="Shown, disabled, with who can"
        >
          <WorkspaceDangerZone
            workspaceName="Acme"
            transfer={workspaceTransfer({ allowed: false, candidates: [] })}
            canDelete={false}
            deleting={false}
            failure={null}
            onDelete={landed}
          />
        </Specimen>
        <Specimen
          title="Workspace, a solo owner"
          note="Nobody to hand it to yet: the way to the Members page"
        >
          <WorkspaceDangerZone
            workspaceName="Ada's workspace"
            transfer={workspaceTransfer({ candidates: [] })}
            canDelete
            deleting={false}
            failure={null}
            onDelete={landed}
          />
        </Specimen>
        <Specimen
          title="Workspace, just handed over"
          note="The former owner, now an admin, told who owns it"
        >
          <WorkspaceDangerZone
            workspaceName="Ada's workspace"
            transfer={workspaceTransfer({
              allowed: false,
              candidates: [],
              transferredTo: "Sam Reyes",
            })}
            canDelete={false}
            deleting={false}
            failure={null}
            onDelete={landed}
          />
        </Specimen>
        <Specimen
          title="Active project"
          note="Archive first; delete behind the typed name"
        >
          <ProjectDangerZone
            name={project?.name ?? "First project"}
            archived={false}
            archive={{ pending: false, failure: null }}
            remove={{ pending: false, failure: null }}
            onArchive={landed}
            onRestore={landed}
            onDelete={landed}
            onDismiss={noop}
          />
        </Specimen>
        <Specimen
          title="Archived project"
          note="Restore past the plan's limit: the notice in the dialog; Delete refused in its own"
        >
          <ProjectDangerZone
            name={archived?.name ?? "Legacy billing"}
            archived
            archive={{
              pending: false,
              failure: "This workspace's plan allows 3 active projects.",
              planLimit: projectLimit,
            }}
            remove={{
              pending: false,
              failure:
                "We could not reach Acme. Check your connection and try again.",
            }}
            onArchive={landed}
            onRestore={refused}
            onDelete={landed}
            onDismiss={noop}
          />
        </Specimen>
      </SpecimenGrid>
      <Specimen
        title="A refused confirmation"
        note="DangerConfirm keeps the dialog open with the API's sentence"
      >
        <DangerZone description="Open it, type the name and confirm: the refusal stays in the dialog.">
          <DangerZoneRow
            title="Delete this project"
            consequence={PROJECT_CONSEQUENCES.delete}
            action={
              <DangerConfirm
                trigger="Delete project…"
                title="Delete Checkout v2?"
                consequence={PROJECT_CONSEQUENCES.delete}
                typedName="Checkout v2"
                confirmLabel="Delete project"
                pendingLabel="Deleting…"
                pending={false}
                failure="Only admins and the owner can do this. You're a member."
                onConfirm={refused}
              />
            }
          />
        </DangerZone>
      </Specimen>
    </GallerySection>
  )
}

export function AuditLogSection() {
  return (
    <GallerySection
      id="audit-log"
      title="The audit log"
      description="Who did what in the workspace, newest first, each row a sentence beside the person, token or system that did it. Filters by event, by who and by days; older events load below the last. Its empty, loading and failed states are under States."
    >
      <Specimen
        title="The log"
        note="/settings/audit-log, for an admin: more to load below"
      >
        <AuditLogView
          rows={auditEventSamples}
          members={memberFixtures}
          filters={{}}
          status="ready"
          hasMore
          {...auditLogActions}
        />
      </Specimen>
      <SpecimenGrid>
        <Specimen
          title="Older events loading"
          note="The rows shown stand while the next page lands"
        >
          <AuditLogView
            rows={auditEventSamples.slice(0, 2)}
            members={memberFixtures}
            filters={{ actor: "user" }}
            status="ready"
            hasMore
            loadingMore
            {...auditLogActions}
          />
        </Specimen>
        <Specimen
          title="Older events did not load"
          note="Said above the button, which becomes Try again"
        >
          <AuditLogView
            rows={auditEventSamples.slice(0, 2)}
            members={memberFixtures}
            filters={{}}
            status="ready"
            hasMore
            moreFailure="We could not reach Acme. Check your connection and try again."
            {...auditLogActions}
          />
        </Specimen>
        <Specimen
          title="A link's filters that no longer work"
          note="None applied, and the form says so"
        >
          <AuditLogView
            rows={auditEventSamples.slice(0, 2)}
            members={memberFixtures}
            filters={{}}
            status="ready"
            invalidFilters
            {...auditLogActions}
          />
        </Specimen>
      </SpecimenGrid>
    </GallerySection>
  )
}

/**
 * What the sign-up and sign-in pages hand their cards once both legal pages
 * are published, and a provider for sign-in to show a button for: the card
 * names the pages only where going on can make an account (scope 01).
 */
const LEGAL_LINKS = LEGAL_PAGES.map(legalLink)
const OAUTH_PROVIDERS: OAuthProviderAvailability[] = [
  { provider: "github", available: true, url: "#auth" },
  { provider: "google", available: true, url: "#auth" },
]

/**
 * Each auth card takes focus on its heading when it mounts, as the auth
 * pages want; so the gallery mounts one at a time, behind a tab, and never
 * on load.
 */
export function AuthSection() {
  return (
    <GallerySection
      id="auth"
      title="Auth pages"
      description="One centred card each, with one ink action. A refusal about no one field sits above the form; a field's own sits under it. A link that no longer works says which way it stopped and who to ask, never an error page."
    >
      <Tabs defaultValue="about">
        <TabsList className="flex-wrap">
          <TabsTrigger value="about">About</TabsTrigger>
          <TabsTrigger value="pending">Sending</TabsTrigger>
          <TabsTrigger value="sign-in">Sign in, refused</TabsTrigger>
          <TabsTrigger value="sign-in-left">Sign in, after leaving</TabsTrigger>
          <TabsTrigger value="sign-in-fields">
            Sign in, field errors
          </TabsTrigger>
          <TabsTrigger value="sign-up">Sign up, field errors</TabsTrigger>
          <TabsTrigger value="sign-up-refused">Sign up, refused</TabsTrigger>
          <TabsTrigger value="legal">Legal pages published</TabsTrigger>
          <TabsTrigger value="invite">Invitation</TabsTrigger>
          <TabsTrigger value="invite-refused">Invitation, refused</TabsTrigger>
          <TabsTrigger value="invite-closed">Invitation, closed</TabsTrigger>
          <TabsTrigger value="verify-checking">Verify checking</TabsTrigger>
          <TabsTrigger value="verify-done">Verify confirmed</TabsTrigger>
          <TabsTrigger value="verify">Verify link expired</TabsTrigger>
          <TabsTrigger value="verify-resend">Verify resend</TabsTrigger>
          <TabsTrigger value="verify-resend-failed">
            Verify resend failed
          </TabsTrigger>
          <TabsTrigger value="verify-failed">Verify failed</TabsTrigger>
          <TabsTrigger value="verify-signed-out">
            Verify, signed out
          </TabsTrigger>
          <TabsTrigger value="reset">Reset link dead</TabsTrigger>
          <TabsTrigger value="reset-refused">Reset refused</TabsTrigger>
          <TabsTrigger value="reset-sent">Reset sent</TabsTrigger>
          <TabsTrigger value="new-password">New password refused</TabsTrigger>
          <TabsTrigger value="error">Could not load</TabsTrigger>
        </TabsList>
        <div className="mx-auto w-full max-w-md py-6">
          <TabsContent value="about">
            <p className="type-body text-muted-foreground">
              Choose a state. The cards mount one at a time because each takes
              focus on its heading, as the pages do when their state changes.
            </p>
          </TabsContent>
          <TabsContent value="pending" className="flex flex-col gap-6">
            <SignInForm
              status="submitting"
              serverErrors={{}}
              failure={null}
              signUpHref="#auth"
              resetHref="#auth"
              onSubmit={noop}
            />
            <SignUpForm
              status="submitting"
              serverErrors={{}}
              failure={null}
              signInHref="#auth"
              onSubmit={noop}
            />
            <RequestResetForm
              status="sending"
              emailError={null}
              failure={null}
              signInHref="#auth"
              onSubmit={noop}
            />
            <NewPasswordForm
              status="saving"
              passwordError={null}
              failure={null}
              onSubmit={noop}
            />
          </TabsContent>
          <TabsContent value="sign-in-left" className="flex flex-col gap-6">
            <SignInForm
              status="idle"
              notice="Your account was deleted."
              serverErrors={{}}
              failure={null}
              signUpHref="#auth"
              resetHref="#auth"
              onSubmit={noop}
            />
            <SignInForm
              status="idle"
              notice="You were signed out on every browser."
              serverErrors={{}}
              failure={null}
              signUpHref="#auth"
              resetHref="#auth"
              onSubmit={noop}
            />
            <SignInForm
              status="idle"
              notice={SESSION_ENDED_NOTICE}
              serverErrors={{}}
              failure={null}
              signUpHref="#auth"
              resetHref="#auth"
              onSubmit={noop}
            />
          </TabsContent>
          <TabsContent value="sign-in-fields">
            <SignInForm
              status="idle"
              serverErrors={{ email: "Enter a valid email address." }}
              failure={null}
              signUpHref="#auth"
              resetHref="#auth"
              onSubmit={noop}
            />
          </TabsContent>
          <TabsContent value="sign-up-refused">
            <SignUpForm
              status="idle"
              serverErrors={{}}
              failure="Too many sign-ups from this network. Try again in 12 minutes."
              signInHref="#auth"
              onSubmit={noop}
            />
          </TabsContent>
          <TabsContent value="invite-refused">
            <InviteLandingView
              preview={invitationPreviewFixture}
              account={{ kind: "ready", email: ADA.email }}
              failure="We could not reach Acme. Check your connection and try again."
              homeHref="#auth"
              onAccept={noop}
            />
          </TabsContent>
          <TabsContent value="verify-done" className="flex flex-col gap-6">
            <VerifyEmailView
              link={{ status: "verified", continueHref: "#auth" }}
              resend={{ status: "idle" }}
              onResend={noop}
              onRetry={noop}
            />
            <VerifyEmailView
              link={{ status: "already_verified", continueHref: "#auth" }}
              resend={{ status: "idle" }}
              onResend={noop}
              onRetry={noop}
            />
            <VerifyEmailView
              link={{ status: "no_token" }}
              resend={{ status: "idle" }}
              onResend={noop}
              onRetry={noop}
            />
          </TabsContent>
          <TabsContent value="verify-resend" className="flex flex-col gap-6">
            <VerifyEmailView
              link={{ status: "expired" }}
              resend={{ status: "sending" }}
              onResend={noop}
              onRetry={noop}
            />
            <VerifyEmailView
              link={{ status: "expired" }}
              resend={{ status: "sent" }}
              onResend={noop}
              onRetry={noop}
            />
            <VerifyEmailView
              link={{ status: "no_token" }}
              resend={{ status: "sent" }}
              reader={{ kind: "signed_in", email: ADA.email }}
              onResend={noop}
              onRetry={noop}
            />
            <VerifyEmailView
              link={{ status: "no_token" }}
              resend={{ status: "signed_out", signInHref: "#auth" }}
              onResend={noop}
              onRetry={noop}
            />
          </TabsContent>
          <TabsContent value="reset-sent">
            <RequestResetForm
              status="sent"
              sentTo={ADA.email}
              emailError={null}
              failure={null}
              signInHref="#auth"
              onSubmit={noop}
              onStartOver={noop}
            />
          </TabsContent>
          <TabsContent value="legal" className="flex flex-col gap-6">
            <SignUpForm
              status="idle"
              serverErrors={{}}
              failure={null}
              signInHref="#auth"
              legalLinks={LEGAL_LINKS}
              onSubmit={noop}
            />
            <SignInForm
              status="idle"
              serverErrors={{}}
              failure={null}
              signUpHref="#auth"
              resetHref="#auth"
              providers={<OAuthButtonsView providers={OAUTH_PROVIDERS} />}
              legalLinks={LEGAL_LINKS}
              onSubmit={noop}
            />
          </TabsContent>
          <TabsContent value="sign-in">
            <SignInForm
              status="idle"
              serverErrors={{}}
              failure="That email and password do not match an account."
              signUpHref="#auth"
              resetHref="#auth"
              onSubmit={noop}
            />
          </TabsContent>
          <TabsContent value="sign-up">
            <SignUpForm
              status="idle"
              serverErrors={{
                password: "Use at least 12 characters, or a longer passphrase.",
                email: "An account already uses that email address.",
              }}
              failure={null}
              emailInUse
              signInHref="#auth"
              resetHref="#auth"
              onSubmit={noop}
            />
          </TabsContent>
          <TabsContent value="invite" className="flex flex-col gap-6">
            <InviteLandingView
              preview={invitationPreviewFixture}
              account={{
                kind: "signed_out",
                signInHref: "#auth",
                signUpHref: "#auth",
              }}
              homeHref="#auth"
            />
            <InviteLandingView
              preview={invitationPreviewFixture}
              account={{ kind: "wrong_account", email: "sam@example.com" }}
              homeHref="#auth"
              onSwitchAccount={noop}
            />
            {/* Where "Create an account" on the card above leads. */}
            <SignUpForm
              status="idle"
              invited
              serverErrors={{}}
              failure={null}
              signInHref="#auth"
              onSubmit={noop}
            />
          </TabsContent>
          <TabsContent value="invite-closed" className="flex flex-col gap-6">
            {INVITATION_STATE.filter((state) => state !== "pending").map(
              (state) => (
                <InviteLandingView
                  key={state}
                  preview={{ ...invitationPreviewFixture, state }}
                  account={{ kind: "ready", email: ADA.email }}
                  homeHref="#auth"
                />
              )
            )}
            <InviteLandingView
              preview={null}
              account={{ kind: "ready", email: ADA.email }}
              homeHref="#auth"
            />
          </TabsContent>
          <TabsContent value="verify-checking">
            <VerifyEmailView
              link={{ status: "checking" }}
              resend={{ status: "idle" }}
              onResend={noop}
              onRetry={noop}
            />
          </TabsContent>
          <TabsContent value="verify" className="flex flex-col gap-6">
            <VerifyEmailView
              link={{ status: "expired" }}
              resend={{ status: "idle" }}
              reader={{ kind: "signed_in", email: ADA.email }}
              onResend={noop}
              onRetry={noop}
            />
            <VerifyEmailView
              link={{ status: "no_token" }}
              resend={{ status: "idle" }}
              reader={{ kind: "signed_in", email: ADA.email }}
              onResend={noop}
              onRetry={noop}
            />
          </TabsContent>
          <TabsContent
            value="verify-signed-out"
            className="flex flex-col gap-6"
          >
            <VerifyEmailView
              link={{ status: "expired" }}
              resend={{ status: "idle" }}
              reader={{ kind: "signed_out", signInHref: "#auth" }}
              onResend={noop}
              onRetry={noop}
            />
            <VerifyEmailView
              link={{ status: "no_token" }}
              resend={{ status: "idle" }}
              reader={{ kind: "signed_out", signInHref: "#auth" }}
              onResend={noop}
              onRetry={noop}
            />
          </TabsContent>
          <TabsContent value="verify-resend-failed">
            <VerifyEmailView
              link={{ status: "expired" }}
              resend={{
                status: "failed",
                detail: "The link could not be sent. Try again in a minute.",
              }}
              reader={{ kind: "signed_in", email: ADA.email }}
              onResend={noop}
              onRetry={noop}
            />
          </TabsContent>
          <TabsContent value="verify-failed">
            <VerifyEmailView
              link={{
                status: "failed",
                detail: "Acme could not check the link just now.",
                reference: "req_01j9xk3m4np6q7r8s9t0v1w2x3",
              }}
              resend={{ status: "idle" }}
              onResend={noop}
              onRetry={noop}
            />
          </TabsContent>
          <TabsContent value="reset">
            <RequestResetForm
              status="idle"
              expired
              emailError="Enter the email address you signed up with."
              failure={null}
              signInHref="#auth"
              onSubmit={noop}
            />
          </TabsContent>
          <TabsContent value="reset-refused">
            <RequestResetForm
              status="idle"
              emailError={null}
              failure="Too many attempts. Try again in 12 minutes."
              signInHref="#auth"
              onSubmit={noop}
            />
          </TabsContent>
          <TabsContent value="new-password">
            <NewPasswordForm
              status="idle"
              passwordError="Use at least 12 characters, or a longer passphrase."
              failure="This reset link has already been used. Ask for a new one."
              onSubmit={noop}
            />
          </TabsContent>
          <TabsContent value="error">
            <AuthRouteError error={routeFailure} retry={noop} />
          </TabsContent>
        </div>
      </Tabs>
    </GallerySection>
  )
}

export function AccountSection() {
  const profile = profileValues({ name: ADA.name, avatar_url: null })
  const owned = sessionFixture.workspaces
    .filter((workspace) => workspace.role === "owner")
    .map(({ id, name }) => ({ id, name }))

  return (
    <GallerySection
      id="account"
      title="The account's pages"
      description="/account and /account/security: RouteTabs over SettingsSection cards, each saving only what changed, then the sessions — this browser first and marked, each other one signed out from its row — and the danger zone last. Deleting the account asks for its address typed out, and says why it cannot yet while the account owns a workspace."
    >
      <RouteTabs
        label="Account"
        tabs={[
          { href: ACCOUNT_ROUTES.profile, label: "Profile" },
          { href: ACCOUNT_ROUTES.security, label: "Security" },
        ]}
        currentHref={ACCOUNT_ROUTES.security}
      />
      <SpecimenGrid>
        <Specimen title="Profile" note="Name and avatar; the address shown">
          <ProfileForm
            saved={profile}
            email={ADA.email}
            status="idle"
            serverErrors={{ avatar_url: "Use an https:// image address." }}
            failure={null}
            notice={null}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen title="Preferences" note="Time zone and theme, saved">
          <PreferencesForm
            saved={{ timezone: "Europe/London", theme: "system" }}
            timeZones={["Asia/Tokyo", "Europe/London", "UTC"]}
            status="idle"
            failure={null}
            notice="Saved."
            onSubmit={noop}
          />
        </Specimen>
        <Specimen title="Profile, saving" note="The save held while it lands">
          <ProfileForm
            saved={profile}
            email={ADA.email}
            status="saving"
            serverErrors={{}}
            failure={null}
            notice={null}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="Profile, refused"
          note="A refusal about no one field, above the form"
        >
          <ProfileForm
            saved={profile}
            email={ADA.email}
            status="idle"
            serverErrors={{}}
            failure="We could not reach Acme. Check your connection and try again."
            notice={null}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="Preferences, saving"
          note="The save held while it lands"
        >
          <PreferencesForm
            saved={{ timezone: "Europe/London", theme: "system" }}
            timeZones={["Asia/Tokyo", "Europe/London", "UTC"]}
            status="saving"
            failure={null}
            notice={null}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen title="Preferences, refused" note="Above the form">
          <PreferencesForm
            saved={{ timezone: "Europe/London", theme: "system" }}
            timeZones={["Asia/Tokyo", "Europe/London", "UTC"]}
            status="idle"
            failure="We could not reach Acme. Check your connection and try again."
            notice={null}
            onSubmit={noop}
          />
        </Specimen>
      </SpecimenGrid>
      <SpecimenGrid>
        <Specimen title="Password" note="A change that landed">
          <PasswordForm
            status="idle"
            serverErrors={{}}
            failure={null}
            notice="Password changed. Other browsers are signed out."
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="Password, refused"
          note="The field's refusal under it; a lockout above the form"
        >
          <PasswordForm
            status="idle"
            serverErrors={{
              current_password: "That is not your current password.",
            }}
            failure="Too many attempts. Try again in 12 minutes."
            notice={null}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="Password, saving"
          note="The change held while it lands"
        >
          <PasswordForm
            status="saving"
            serverErrors={{}}
            failure={null}
            notice={null}
            onSubmit={noop}
          />
        </Specimen>
      </SpecimenGrid>
      <Specimen
        title="Sessions"
        note="This browser first; a row's refusal kept on it; Sign out everywhere refused in its dialog"
      >
        <SessionsList
          state={{ status: "ready", sessions: accountSessionFixtures }}
          timeZone="Europe/London"
          passwordHref="#account"
          actions={sessionsActions({
            errors: {
              [otherSessionFixtures[1]!.id]: "No session with that id.",
            },
            everywhereFailure:
              "We could not reach Acme. Check your connection and try again.",
          })}
        />
      </Specimen>
      <SpecimenGrid>
        <Specimen
          title="Sessions, only this browser"
          note="The other browsers' empty state"
        >
          <SessionsList
            state={{ status: "ready", sessions: [currentSessionFixture] }}
            timeZone={null}
            passwordHref="#account"
            actions={sessionsActions()}
          />
        </Specimen>
        <Specimen
          title="Sessions, loading and failed"
          note="Rows at their size; the failure in the list's place"
        >
          <div className="flex flex-col gap-6">
            <SessionsList
              state={{ status: "loading" }}
              timeZone={null}
              passwordHref="#account"
              actions={sessionsActions()}
            />
            <SessionsList
              state={{
                status: "failed",
                failure: panelFailure,
                retrying: false,
              }}
              timeZone={null}
              passwordHref="#account"
              actions={sessionsActions()}
            />
          </div>
        </Specimen>
      </SpecimenGrid>
      <SpecimenGrid>
        <Specimen title="Delete the account" note="Behind the address typed">
          <AccountDangerZone
            email={ADA.email}
            ownedWorkspaces={[]}
            deleting={false}
            failure={null}
            onDelete={landed}
          />
        </Specimen>
        <Specimen
          title="Delete, refused"
          note="The API's sentence kept in the dialog"
        >
          <AccountDangerZone
            email={ADA.email}
            ownedWorkspaces={[]}
            deleting={false}
            failure="We could not reach Acme. Check your connection and try again."
            onDelete={refused}
          />
        </Specimen>
        <Specimen
          title="Delete, while an owner"
          note="Disabled, listing each workspace with the way to its settings"
        >
          <AccountDangerZone
            email={ADA.email}
            ownedWorkspaces={owned}
            activeWorkspaceId={ADA_WORKSPACE?.id ?? null}
            onOpenWorkspace={noop}
            deleting={false}
            failure={null}
            onDelete={landed}
          />
        </Specimen>
      </SpecimenGrid>
    </GallerySection>
  )
}
