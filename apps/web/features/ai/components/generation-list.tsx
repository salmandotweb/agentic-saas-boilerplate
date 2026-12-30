"use client"

import type { AiGeneration } from "@acme/shared"
import { Badge } from "@acme/ui/components/badge"
import { Button } from "@acme/ui/components/button"
import { EmptyState } from "@acme/ui/components/empty-state"
import { formatTokens } from "@acme/ui/lib/format"
import { BrainCircuitIcon } from "lucide-react"

import { ConceptLink } from "@/components/concept-link"
import { PanelError } from "@/components/panel-error"
import { Timestamp } from "@/components/timestamp"
import { FormFailure } from "@/features/auth/components/auth-form"
import type { Failure } from "@/lib/failure"
import type { ListState } from "@/lib/list-state"

import { isPending, modelLabel, STATE_BADGE, STATE_LABEL } from "../generations"

const NO_FAILURE: Failure = { reference: null, refusal: null }

/**
 * The Workspace's generations, newest first (scope 07): each prompt, its
 * state, and once it settles the model's answer with its line breaks kept,
 * or the reason it failed, with the tokens it used and when it was asked.
 * A pending one says what it is waiting for and is busy until it settles.
 * Older ones load below the last. Pure: the container reads, polls and
 * pages.
 */
export function GenerationList({
  generations,
  status,
  failure = null,
  canGenerate,
  hasMore = false,
  loadingMore = false,
  moreFailure = null,
  onRetry,
  onLoadMore,
}: {
  generations: readonly AiGeneration[]
  /** `listState`'s: a failed read with nothing to show is its failure. */
  status: ListState
  failure?: Failure | null
  /** The reader may ask for one: the empty state says where. */
  canGenerate: boolean
  hasMore?: boolean
  loadingMore?: boolean
  /** Older generations did not load; the ones shown stand. */
  moreFailure?: string | null
  onRetry: () => void
  onLoadMore: () => void
}) {
  if (status === "failed") {
    return (
      <PanelError
        what="Your generations"
        failure={failure ?? NO_FAILURE}
        onRetry={onRetry}
      />
    )
  }
  if (status === "empty") {
    return (
      <EmptyState
        icon={<BrainCircuitIcon />}
        title="No generations yet"
        description={
          canGenerate
            ? "Write a prompt above and the answer appears here."
            : "Answers your team generates appear here."
        }
      >
        <ConceptLink slug="concepts/ai-generation" />
      </EmptyState>
    )
  }

  return (
    <section aria-label="Generations" className="flex flex-col gap-4">
      <ul className="flex flex-col gap-4">
        {generations.map((generation) => (
          <GenerationItem key={generation.id} generation={generation} />
        ))}
      </ul>
      {hasMore || moreFailure ? (
        <div className="flex flex-col items-center gap-2">
          <FormFailure failure={moreFailure} />
          <Button
            variant="outline"
            size="sm"
            disabled={loadingMore}
            onClick={onLoadMore}
          >
            {loadingMore
              ? "Loading…"
              : moreFailure
                ? "Try again"
                : "Show older generations"}
          </Button>
        </div>
      ) : null}
    </section>
  )
}

/** One generation: the prompt, its state, and what came back. */
function GenerationItem({ generation }: { generation: AiGeneration }) {
  const pending = isPending(generation)
  const { input_tokens: input, output_tokens: output } = generation
  return (
    <li
      aria-busy={pending}
      data-slot="generation"
      data-state={generation.state}
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Badge variant={STATE_BADGE[generation.state]}>
          {STATE_LABEL[generation.state]}
        </Badge>
        <span className="type-label text-muted-foreground">
          {modelLabel(generation.model)}
        </span>
        <span className="ml-auto type-label text-muted-foreground">
          <Timestamp iso={generation.created_at} />
        </span>
      </div>

      <div className="flex flex-col gap-1">
        <p className="type-label text-muted-foreground">Prompt</p>
        <p className="type-body break-words whitespace-pre-wrap text-foreground">
          {generation.prompt}
        </p>
      </div>

      {generation.state === "succeeded" && generation.output !== null ? (
        <div className="flex flex-col gap-1">
          <p className="type-label text-muted-foreground">Answer</p>
          <div
            data-slot="generation-output"
            className="type-body break-words whitespace-pre-wrap text-foreground"
          >
            {generation.output}
          </div>
        </div>
      ) : null}
      {generation.state === "failed" && generation.failure ? (
        <p className="type-body text-destructive">{generation.failure}</p>
      ) : null}
      {pending ? (
        <p className="type-body text-muted-foreground">
          {generation.state === "queued"
            ? "Waiting for the model to start."
            : "The model is writing its answer."}
        </p>
      ) : null}

      {input !== null && output !== null ? (
        <p
          data-slot="generation-tokens"
          className="type-label text-muted-foreground"
        >
          Tokens <span data-numeric>{formatTokens(input)}</span> in ·{" "}
          <span data-numeric>{formatTokens(output)}</span> out
        </p>
      ) : null}
    </li>
  )
}
