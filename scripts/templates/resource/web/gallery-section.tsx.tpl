"use client"

import { Button } from "@acme/ui/components/button"
import { PlusIcon } from "lucide-react"
import { useState } from "react"

import { PageSkeleton } from "@/components/page-skeleton"
import { __camel__Values } from "@/features/__kebabs__/__kebab__-form"
import { __Pascal__DangerZone } from "@/features/__kebabs__/components/__kebab__-danger-zone"
import { __Pascal__Details } from "@/features/__kebabs__/components/__kebab__-details"
import { __Pascal__List } from "@/features/__kebabs__/components/__kebab__-list"
import { __Pascal__SettingsForm } from "@/features/__kebabs__/components/__kebab__-settings-form"
import { New__Pascal__Dialog } from "@/features/__kebabs__/components/new-__kebab__-dialog"
import { __camel__Fixtures } from "@/features/__kebabs__/fixtures"
import { __camel__Path, APP_ROUTES } from "@/lib/routes"

import { GalleryRow, GallerySection, Specimen, SpecimenGrid } from "../gallery-kit"
import { noop, refused } from "../samples"

const REFUSAL = "That did not save. Check your connection and try again."

/**
 * __Humans__ in every state their two screens can be in: the list, filled
 * and empty for each role, the dialog that creates one, and one __human__'s
 * page — its record, its name and its danger zone — with the skeletons both
 * routes draw while they read.
 */
export function __Pascals__Section() {
  const [dialog, setDialog] = useState<"idle" | "refused" | "creating" | null>(
    null
  )
  const [__camel__] = __camel__Fixtures
  const saved = __camel__ ? __camel__Values(__camel__) : { name: "" }

  return (
    <GallerySection
      id="__kebabs__"
      title="__Humans__"
      description="A list whose cards open one __human__ by its id. Members create, rename and delete; viewers read, and are told who can do the rest."
    >
      <Specimen title="List" note={APP_ROUTES.__camels__}>
        <__Pascal__List
          __camels__={__camel__Fixtures}
          createAction={
            <Button size="sm">
              <PlusIcon aria-hidden data-icon="inline-start" />
              New __human__
            </Button>
          }
        />
      </Specimen>
      <SpecimenGrid>
        <Specimen title="Empty, member and above" note="The first one is theirs to create">
          <__Pascal__List
            __camels__={[]}
            createAction={
              <Button size="sm">
                <PlusIcon aria-hidden data-icon="inline-start" />
                New __human__
              </Button>
            }
          />
        </Specimen>
        <Specimen title="Empty, a viewer" note="Who to ask, in place of the action">
          <__Pascal__List __camels__={[]} />
        </Specimen>
      </SpecimenGrid>
      <GalleryRow label="New __human__ dialog: idle, refused, creating">
        <Button onClick={() => setDialog("idle")}>
          <PlusIcon aria-hidden data-icon="inline-start" />
          New __human__
        </Button>
        <New__Pascal__Dialog
          open={dialog === "idle"}
          onOpenChange={(open) => setDialog(open ? "idle" : null)}
          status="idle"
          serverErrors={{}}
          failure={null}
          onSubmit={noop}
        />
        <Button variant="outline" onClick={() => setDialog("refused")}>
          Refused
        </Button>
        <New__Pascal__Dialog
          open={dialog === "refused"}
          onOpenChange={(open) => setDialog(open ? "refused" : null)}
          status="idle"
          serverErrors={{ name: "Use at most 120 characters." }}
          failure={REFUSAL}
          onSubmit={noop}
        />
        <Button variant="outline" onClick={() => setDialog("creating")}>
          Creating
        </Button>
        <New__Pascal__Dialog
          open={dialog === "creating"}
          onOpenChange={(open) => setDialog(open ? "creating" : null)}
          status="creating"
          serverErrors={{}}
          failure={null}
          onSubmit={noop}
        />
      </GalleryRow>
      {__camel__ ? (
        <Specimen title="Details" note={__camel__Path(__camel__.id)}>
          <__Pascal__Details __camel__={__camel__} />
        </Specimen>
      ) : null}
      <SpecimenGrid>
        <Specimen title="Name, member and above" note="Saved, said beside the button">
          <__Pascal__SettingsForm
            saved={saved}
            editable
            readOnlyReason=""
            status="idle"
            serverErrors={{}}
            failure={null}
            notice="Saved."
            onSubmit={noop}
          />
        </Specimen>
        <Specimen title="Name, saving" note="The save held while it lands">
          <__Pascal__SettingsForm
            saved={saved}
            editable
            readOnlyReason=""
            status="saving"
            serverErrors={{}}
            failure={null}
            notice={null}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="Name, save refused"
          note="A field's refusal under it; one about no field above the form"
        >
          <__Pascal__SettingsForm
            saved={saved}
            editable
            readOnlyReason=""
            status="idle"
            serverErrors={{ name: "Use at most 120 characters." }}
            failure={REFUSAL}
            notice={null}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen title="Name, a viewer" note="Read-only, with who can change it">
          <__Pascal__SettingsForm
            saved={saved}
            editable={false}
            readOnlyReason="A member, an admin or the owner can rename it."
            status="idle"
            serverErrors={{}}
            failure={null}
            notice={null}
            onSubmit={noop}
          />
        </Specimen>
      </SpecimenGrid>
      <Specimen
        title="Danger zone, member and above"
        note="Delete asks for the name; a refusal shows in its dialog"
      >
        <__Pascal__DangerZone
          name={__camel__?.name ?? "First __human__"}
          remove={{ pending: false, failure: REFUSAL }}
          onDelete={refused}
          onDismiss={noop}
        />
      </Specimen>
      <SpecimenGrid>
        <Specimen title="List, loading" note={`${APP_ROUTES.__camels__}'s loading.tsx`}>
          <PageSkeleton body="cards" compact />
        </Specimen>
        <Specimen title="One __human__, loading" note="Its page's loading.tsx">
          <PageSkeleton body="form" />
        </Specimen>
      </SpecimenGrid>
    </GallerySection>
  )
}
