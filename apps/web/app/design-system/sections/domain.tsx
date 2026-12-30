"use client"

import {
  INVITATION_STATE,
  MEMBER_ROLE,
  PLAN,
  PROJECT_STATE,
} from "@acme/shared/constants"
import { Badge } from "@acme/ui/components/badge"
import { Button } from "@acme/ui/components/button"
import { PageHeader } from "@acme/ui/components/page-header"
import { SectionLabel } from "@acme/ui/components/section-label"
import { PlusIcon } from "lucide-react"

import { humanizeState } from "@/components/formatters"
import { ROLE_SUMMARY } from "@/lib/roles"

import { GalleryRow, GallerySection } from "../gallery-kit"

/**
 * The template's own vocabulary, each value from its shared tuple and drawn
 * as the product draws it: a role, a plan and a project's state as a mono
 * chip, an invitation's state as the Members table marks it.
 */
export function RolesSection() {
  return (
    <GallerySection
      id="roles"
      title="Roles, plans and states"
      description="Every value of a shared enumeration, as a screen shows it. A state is a word in a quiet chip, never a colour alone; only a state that asks for action — an expired invitation — takes a status tint."
    >
      <GalleryRow label="Roles" className="items-start">
        <dl className="grid w-full gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {MEMBER_ROLE.map((role) => (
            <div key={role} className="flex flex-col items-start gap-1.5">
              <dt>
                <Badge variant="mono">{humanizeState(role)}</Badge>
              </dt>
              <dd className="text-xs text-muted-foreground">
                {ROLE_SUMMARY[role]}
              </dd>
            </div>
          ))}
        </dl>
      </GalleryRow>
      <GalleryRow label="Plans">
        {PLAN.map((plan) => (
          <Badge key={plan} variant="mono">
            {humanizeState(plan)}
          </Badge>
        ))}
        <span className="text-xs text-muted-foreground">
          Beside each workspace in the switcher.
        </span>
      </GalleryRow>
      <GalleryRow label="Project state">
        {PROJECT_STATE.map((state) => (
          <Badge key={state} variant="mono">
            {humanizeState(state)}
          </Badge>
        ))}
        <span className="text-xs text-muted-foreground">
          A project&apos;s header marks only an archived one.
        </span>
      </GalleryRow>
      <GalleryRow label="Invitation state">
        {INVITATION_STATE.map((state) => (
          <Badge key={state} variant={state === "expired" ? "warning" : "mono"}>
            {humanizeState(state)}
          </Badge>
        ))}
        <span className="text-xs text-muted-foreground">
          As the Members table lists them: expired asks to be resent.
        </span>
      </GalleryRow>
    </GallerySection>
  )
}

export function HeadersSection() {
  return (
    <GallerySection
      id="headers"
      title="Page header and section label"
      description="Every app page opens with PageHeader: a mono eyebrow, the title at type-h2, one line of description and the page's own actions, which drop below the title on a phone. SectionLabel heads a block inside it."
    >
      <PageHeader
        eyebrow="Ada's workspace"
        title="Projects"
        description="Each project keeps its own settings and history."
        actions={
          <Button>
            <PlusIcon aria-hidden data-icon="inline-start" />
            New project
          </Button>
        }
      />
      <SectionLabel description="2 of 3 seats">Team</SectionLabel>
      <SectionLabel>Recent projects</SectionLabel>
    </GallerySection>
  )
}
