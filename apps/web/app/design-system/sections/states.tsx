"use client"

import { Button, buttonVariants } from "@acme/ui/components/button"
import { EmptyState } from "@acme/ui/components/empty-state"
import { LockIcon, PlusIcon, ReceiptTextIcon } from "lucide-react"

import AppLoading from "@/app/(app)/loading"
import AppNotFound from "@/app/(app)/not-found"
import RootLoading from "@/app/loading"
import { NoWorkspaceView } from "@/components/no-workspace"
import { PageSkeleton } from "@/components/page-skeleton"
import { PanelError } from "@/components/panel-error"
import { PlanFeatureNotice } from "@/components/plan-feature-notice"
import { PlanLimitNotice } from "@/components/plan-limit-notice"
import { RoleRefusal } from "@/components/role-refusal"
import { RootError } from "@/components/root-error"
import { RootNotFound } from "@/components/root-not-found"
import { MarketingNotFound } from "@/components/marketing-not-found"
import { RouteError } from "@/components/route-error"
import { FieldMessage } from "@/components/settings-section"
import { AccountPageSkeleton } from "@/features/account/components/account-skeleton"
import { SessionsList } from "@/features/account/components/sessions-list"
import { currentSessionFixture } from "@/features/account/fixtures"
import { AuditLogView } from "@/features/audit-log/components/audit-log-view"
import { AuthCardSkeleton } from "@/features/auth/components/auth-card-skeleton"
import {
  OverviewPanelSkeleton,
  RecentProjectsSkeleton,
} from "@/features/dashboard/components/dashboard-skeletons"
import { FormFailure } from "@/features/auth/components/auth-form"
import { ADA_WORKSPACE_ID } from "@/features/auth/fixtures"
import { RecentProjects } from "@/features/dashboard/components/recent-projects"
import { MembersView } from "@/features/members/components/members-view"
import { memberFixtures, ownerFixture } from "@/features/members/fixtures"
import { ProjectList } from "@/features/projects/components/project-list"
import { whoMay } from "@/lib/roles"

import { GallerySection, Specimen, SpecimenGrid } from "../gallery-kit"
import {
  auditLogActions,
  membersActions,
  noop,
  panelFailure,
  projectLimit,
  roleRefused,
  routeFailure,
  seatLimit,
  sessionsActions,
} from "../samples"

export function EmptySection() {
  return (
    <GallerySection
      id="empty"
      title="Every empty state the app can reach"
      description="EmptyState on the dot grid in a dashed border: an icon tile, one sentence on what belongs here, the action that creates it in ink and at most one text link. Never the brand, never just 'No data'. Each specimen is the product's own component with nothing to show."
    >
      <Specimen
        title="EmptyState"
        note="The primitive, with its action and a link to the guide"
      >
        <EmptyState
          icon={<ReceiptTextIcon aria-hidden />}
          title="No invoices yet"
          description="Your first invoice appears here after your first paid month."
          action={
            <>
              <Button size="sm">See plans</Button>
              <a
                href="#roles"
                className={buttonVariants({ variant: "link", size: "sm" })}
              >
                How billing works
              </a>
            </>
          }
        />
      </Specimen>
      <SpecimenGrid>
        <Specimen title="Projects, none active" note="/projects">
          <ProjectList
            view="active"
            projects={[]}
            createAction={
              <Button size="sm">
                <PlusIcon aria-hidden data-icon="inline-start" />
                New project
              </Button>
            }
          />
        </Specimen>
        <Specimen
          title="Projects, none archived"
          note="/projects?state=archived"
        >
          <ProjectList view="archived" projects={[]} />
        </Specimen>
        <Specimen
          title="Recent projects, none yet"
          note="/dashboard, for a viewer: who can create one"
        >
          <RecentProjects
            projects={[]}
            workspace={{
              id: ADA_WORKSPACE_ID,
              role: "viewer",
              projectLimit: null,
            }}
          />
        </Specimen>
        <Specimen
          title="No workspace"
          note="Any Workspace page, for a User in none: create one, or open an invitation"
        >
          <NoWorkspaceView onCreate={noop} />
        </Specimen>
        <Specimen title="Audit log, nothing yet" note="/settings/audit-log">
          <AuditLogView
            rows={[]}
            members={memberFixtures}
            filters={{}}
            status="empty"
            {...auditLogActions}
          />
        </Specimen>
        <Specimen
          title="Audit log, nothing matches"
          note="/settings/audit-log with filters: clear them"
        >
          <AuditLogView
            rows={[]}
            members={memberFixtures}
            filters={{ event: "project.created" }}
            status="empty"
            {...auditLogActions}
          />
        </Specimen>
        <Specimen
          title="Audit log, below admin"
          note="/settings/audit-log's own, for a member: who can read it"
        >
          <EmptyState
            icon={<LockIcon />}
            title="The audit log is for admins"
            description={`${whoMay("readAuditLog", { sentenceStart: true })} can read it.`}
          />
        </Specimen>
        <Specimen
          title="A feature the plan leaves out"
          note="The audit log on Free, for the owner: see plans"
        >
          <PlanFeatureNotice feature="audit_log" role="owner" />
        </Specimen>
        <Specimen
          title="A feature the plan leaves out"
          note="Service tokens on Free, for anyone else: who can upgrade"
        >
          <PlanFeatureNotice feature="service_tokens" role="admin" />
        </Specimen>
      </SpecimenGrid>
      <Specimen
        title="Members, a solo owner"
        note="/settings/members: what a teammate adds, and the invite; no empty invitations list beside it, so the invite is offered once"
      >
        <MembersView
          workspaceName="Ada's workspace"
          meId={ownerFixture.user_id}
          canManage
          members={[ownerFixture]}
          invitations={[]}
          seatLimit={3}
          actions={membersActions()}
        />
      </Specimen>
      <Specimen
        title="Sessions, only this browser"
        note="/account/security: this browser always lists; the other browsers can be none, and the way on is the password"
      >
        <SessionsList
          state={{ status: "ready", sessions: [currentSessionFixture] }}
          timeZone={null}
          passwordHref="#account"
          actions={sessionsActions()}
        />
      </Specimen>
      <Specimen
        title="Invitations, none open"
        note="/settings/members with a team: an empty invitations list is left out, and the toolbar's Invite people is the one way to invite"
      >
        <MembersView
          workspaceName="Acme"
          meId={ownerFixture.user_id}
          canManage
          members={memberFixtures}
          invitations={[]}
          seatLimit={null}
          actions={membersActions()}
        />
      </Specimen>
    </GallerySection>
  )
}

export function LoadingSection() {
  return (
    <GallerySection
      id="loading"
      title="Skeletons at the final layout's size"
      description="A route's loading.tsx draws the block structure the page will render, so nothing jumps when the data lands and a full page never shows a spinner. Each region is aria-busy with a polite 'Loading' status."
    >
      <SpecimenGrid>
        <Specimen
          title="header"
          note="/dashboard's loading.tsx: its panels draw their own"
        >
          <PageSkeleton />
        </Specimen>
        <Specimen
          title="Dashboard, the overview"
          note="/dashboard's three figures while they read"
        >
          <OverviewPanelSkeleton />
        </Specimen>
        <Specimen
          title="Dashboard, recent projects"
          note="/dashboard's newest projects while they read"
        >
          <RecentProjectsSkeleton />
        </Specimen>
        <Specimen
          title="cards, compact, with tabs"
          note="/projects: Active and Archived, at a project card's height"
        >
          <PageSkeleton body="cards" tabs compact />
        </Specimen>
        <Specimen
          title="overview, with tabs"
          note="/projects/:projectId: the project's details"
        >
          <PageSkeleton body="overview" tabs />
        </Specimen>
        <Specimen
          title="form, with tabs"
          note="/projects/:projectId/settings: the settings card and the danger zone"
        >
          <PageSkeleton body="form" tabs />
        </Specimen>
        <Specimen
          title="settings"
          note="/settings under its layout's header: General, role and plan, the danger zone"
        >
          <PageSkeleton body="settings" header={false} />
        </Specimen>
        <Specimen
          title="table"
          note="/settings/members and /settings/audit-log, under the layout's header"
        >
          <PageSkeleton body="table" header={false} />
        </Specimen>
        <Specimen
          title="form"
          note="/settings/service-tokens, under the layout's header"
        >
          <PageSkeleton body="form" header={false} />
        </Specimen>
        <Specimen
          title="Audit log, loading"
          note="The log's rows, below its filters"
        >
          <AuditLogView
            rows={[]}
            members={memberFixtures}
            filters={{}}
            status="loading"
            {...auditLogActions}
          />
        </Specimen>
        <Specimen
          title="Account, profile"
          note="/account: the Profile and Preferences cards"
        >
          <AccountPageSkeleton page="profile" />
        </Specimen>
        <Specimen
          title="Account, security"
          note="/account/security: Password, the sessions, the danger zone"
        >
          <AccountPageSkeleton page="security" />
        </Specimen>
        <Specimen title="The shell's fallback" note="(app)/loading.tsx">
          <AppLoading />
        </Specimen>
        <Specimen
          title="The root fallback"
          note="app/loading.tsx: /reset and the marketing pages, which have none of their own"
        >
          <div className="[&>div]:min-h-0 [&>div]:py-0">
            <RootLoading />
          </div>
        </Specimen>
      </SpecimenGrid>
      <SpecimenGrid columns={3}>
        <Specimen title="Auth card" note="/invite/:token and /verify">
          <AuthCardSkeleton fields={0} />
        </Specimen>
        <Specimen title="Auth card" note="/sign-in">
          <AuthCardSkeleton fields={2} />
        </Specimen>
        <Specimen title="Auth card" note="/sign-up">
          <AuthCardSkeleton fields={3} />
        </Specimen>
      </SpecimenGrid>
    </GallerySection>
  )
}

export function ErrorsSection() {
  return (
    <GallerySection
      id="errors"
      title="Failures, refusals and a reference to quote"
      description="A route that fails shows its own boundary inside the shell, with a retry and the reference support can look up. A refusal stays where the action was — under its field, above its form, inside its dialog — and a plan limit names the limit and the plan that lifts it. Each is role=alert."
    >
      <SpecimenGrid>
        <Specimen title="Route boundary" note="Every (app) route's error.tsx">
          <RouteError error={routeFailure} retry={noop} what="The projects" />
        </Specimen>
        <Specimen
          title="A role that does not reach it"
          note="A route's 403: the API's sentence names the role, and who can grant it"
        >
          <RouteError error={roleRefused} retry={noop} what="The members" />
        </Specimen>
        {(
          [
            ["Getting started", "/dashboard's onboarding card"],
            ["The overview", "/dashboard's figures"],
            ["Recent projects", "/dashboard's newest projects"],
          ] as const
        ).map(([what, note]) => (
          <Specimen
            key={what}
            title="One panel did not load"
            note={`PanelError: ${note}, beside panels that stand`}
          >
            <PanelError what={what} failure={panelFailure} onRetry={noop} />
          </Specimen>
        ))}
        <Specimen
          title="One panel refused"
          note="PanelError for a 403: no retry, the role and who grants it"
        >
          <PanelError
            what="The overview"
            failure={{
              reference: roleRefused.requestId,
              refusal: roleRefused.message,
            }}
            onRetry={noop}
          />
        </Specimen>
        <Specimen
          title="The audit log did not load"
          note="Its filters stay; the rows' place says so"
        >
          <AuditLogView
            rows={[]}
            members={memberFixtures}
            filters={{}}
            status="failed"
            failure={panelFailure}
            {...auditLogActions}
          />
        </Specimen>
        <Specimen
          title="Who can grant it"
          note="RoleRefusal: under a 403's sentence, on a route, a panel or a control"
        >
          <RoleRefusal refusal={roleRefused.message} />
        </Specimen>
        <Specimen
          title="Not found in the shell"
          note="(app)/not-found.tsx: an unknown or foreign id; Search opens the palette"
        >
          <AppNotFound />
        </Specimen>
        <Specimen
          title="Not found, at an address no page matches"
          note="app/not-found.tsx: a mistyped address, a docs one included, with the public site's header and footer around it"
          className="p-0"
        >
          <RootNotFound
            as="div"
            className="min-h-0 overflow-hidden"
            legalLinks={[]}
          />
        </Specimen>
        <Specimen
          title="Not found on the public site"
          note="(marketing)/not-found.tsx: the same 404 inside the site's layout, for a page of it that calls notFound()"
          className="p-0"
        >
          <MarketingNotFound />
        </Specimen>
        <Specimen
          title="The last resort"
          note="app/error.tsx outside every group, and global-error.tsx when the root layout itself fails"
        >
          <RootError
            as="div"
            className="min-h-0 py-0"
            error={routeFailure}
            retry={noop}
          />
        </Specimen>
        <Specimen
          title="Above the form"
          note="FormFailure: a refusal about no one field"
        >
          <FormFailure failure="That email and password do not match an account." />
        </Specimen>
        <Specimen title="Under the field" note="FieldMessage error">
          <FieldMessage error>
            That slug is taken. Try checkout-v3.
          </FieldMessage>
        </Specimen>
        <Specimen
          title="Plan limit"
          note="PlanLimitNotice: a fourth project on Free, as the owner reads it"
        >
          <PlanLimitNotice
            limit={projectLimit}
            role="owner"
            remedy="Archive a project you have finished with to free a slot."
          />
        </Specimen>
        <Specimen
          title="Plan limit"
          note="A resend that would take a fourth seat, as an admin reads it"
        >
          <PlanLimitNotice
            limit={seatLimit}
            role="admin"
            remedy="Revoke an invitation or remove a member to free a seat."
          />
        </Specimen>
      </SpecimenGrid>
      <p className="max-w-2xl type-body text-muted-foreground">
        Also refusals, shown where they happen: a failed toast under Structure →
        Feedback, the verify notice under Screens → Shell, DangerConfirm&apos;s
        failure under Screens → Settings, a refused row under Screens → Members,
        a token that did not save under Screens → Account access, and the auth
        pages&apos; own under Screens → Auth pages.
      </p>
    </GallerySection>
  )
}
