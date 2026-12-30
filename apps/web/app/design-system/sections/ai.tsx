"use client"

import { DEFAULT_MODEL_BINDING } from "@acme/shared/constants/models"

import { AiPageSkeleton } from "@/features/ai/components/ai-skeleton"
import {
  ComposerReadOnly,
  type ComposerValues,
  GenerationComposer,
} from "@/features/ai/components/generation-composer"
import { GenerationList } from "@/features/ai/components/generation-list"
import {
  aiGenerationFixtures,
  generationLimitFixture,
} from "@/features/ai/fixtures"
import { MODEL_REFUSED } from "@/features/ai/generations"

import { GallerySection, Specimen, SpecimenGrid } from "../gallery-kit"
import { noop, panelFailure } from "../samples"

/** A prompt part-way written, on the default model. */
const DRAFT: ComposerValues = {
  prompt: "Summarise this week's release notes for customers.",
  model: DEFAULT_MODEL_BINDING,
}

const EMPTY_DRAFT: ComposerValues = { prompt: "", model: DEFAULT_MODEL_BINDING }

/**
 * `/ai` (scope 07): the composer in each of its states, the generations in
 * each of theirs, and the page's empty, failed and loading states — each
 * from the product's own components fed with fixtures.
 */
export function AiSection() {
  return (
    <GallerySection
      id="ai"
      title="AI generations"
      description="A prompt, a model and Generate, for a member and up; below, the workspace's generations newest first, each with its state, its answer or why it failed, and the tokens it used. The list reads itself again while any generation is waiting on the model."
    >
      <Specimen
        title="The composer"
        note="/ai, for a member: the plan's monthly allowance beside Generate"
      >
        <GenerationComposer
          values={DRAFT}
          status="idle"
          monthlyLimit={50}
          onChange={noop}
          onSubmit={noop}
        />
      </Specimen>
      <SpecimenGrid>
        <Specimen title="Starting" note="The request on its way">
          <GenerationComposer
            values={DRAFT}
            status="sending"
            monthlyLimit={50}
            onChange={noop}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="A prompt it refuses"
          note="Under the field, in the API's schema's words"
        >
          <GenerationComposer
            values={EMPTY_DRAFT}
            status="idle"
            serverErrors={{ prompt: "Write a prompt." }}
            onChange={noop}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="A model it refuses"
          note="A tab older than the model list: under the picker"
        >
          <GenerationComposer
            values={DRAFT}
            status="idle"
            serverErrors={{ model: MODEL_REFUSED }}
            onChange={noop}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen title="A request that failed" note="Above the button">
          <GenerationComposer
            values={DRAFT}
            status="idle"
            failure="We could not reach Acme. Check your connection and try again."
            onChange={noop}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="The month's allowance used"
          note="403 plan_limit_reached, on Free"
        >
          <GenerationComposer
            values={DRAFT}
            status="idle"
            planLimit={generationLimitFixture}
            monthlyLimit={50}
            onChange={noop}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen
          title="A model this deployment cannot run"
          note="409 provider_unavailable"
        >
          <GenerationComposer
            values={{ ...DRAFT, model: "openai:gpt-6.2-sol" }}
            status="idle"
            unavailableModel="GPT-6.2 Sol"
            onChange={noop}
            onSubmit={noop}
          />
        </Specimen>
        <Specimen title="For a viewer" note="In the composer's place">
          <ComposerReadOnly />
        </Specimen>
      </SpecimenGrid>

      <Specimen
        title="The generations"
        note="Queued, running, succeeded and failed, newest first; older ones below"
      >
        <GenerationList
          generations={aiGenerationFixtures}
          status="ready"
          canGenerate
          hasMore
          onRetry={noop}
          onLoadMore={noop}
        />
      </Specimen>
      <SpecimenGrid>
        <Specimen
          title="Older generations loading"
          note="The ones shown stand while the next page lands"
        >
          <GenerationList
            generations={aiGenerationFixtures.slice(2)}
            status="ready"
            canGenerate
            hasMore
            loadingMore
            onRetry={noop}
            onLoadMore={noop}
          />
        </Specimen>
        <Specimen
          title="Older generations did not load"
          note="Said above the button, which becomes Try again"
        >
          <GenerationList
            generations={aiGenerationFixtures.slice(2)}
            status="ready"
            canGenerate
            hasMore
            moreFailure="We could not reach Acme. Check your connection and try again."
            onRetry={noop}
            onLoadMore={noop}
          />
        </Specimen>
        <Specimen title="Nothing yet" note="For a member, under the composer">
          <GenerationList
            generations={[]}
            status="empty"
            canGenerate
            onRetry={noop}
            onLoadMore={noop}
          />
        </Specimen>
        <Specimen title="Nothing yet, for a viewer" note="No composer above it">
          <GenerationList
            generations={[]}
            status="empty"
            canGenerate={false}
            onRetry={noop}
            onLoadMore={noop}
          />
        </Specimen>
        <Specimen
          title="The list did not load"
          note="The composer above it still works"
        >
          <GenerationList
            generations={[]}
            status="failed"
            failure={panelFailure}
            canGenerate
            onRetry={noop}
            onLoadMore={noop}
          />
        </Specimen>
        <Specimen title="Loading" note="/ai's loading.tsx">
          <AiPageSkeleton />
        </Specimen>
      </SpecimenGrid>
    </GallerySection>
  )
}
