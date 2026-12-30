"use client"

import type { AiGeneration } from "@acme/shared"
import { DEFAULT_MODEL_BINDING } from "@acme/shared/constants/models"
import type { CreateAiGeneration } from "@acme/shared/schemas"
import { useInfiniteQuery } from "@tanstack/react-query"
import { useRef, useState } from "react"

import { problemDetail } from "@/features/auth/problem"
import { type CursorPage, newIdempotencyKey } from "@/lib/api"
import { failureOf } from "@/lib/failure"

import { composerRefusal, generationsState, modelLabel } from "../generations"
import {
  generationsOptions,
  useCreateGeneration,
  useGenerationPoll,
} from "../hooks/use-generations"
import {
  ComposerReadOnly,
  type ComposerValues,
  GenerationComposer,
} from "./generation-composer"
import { GenerationList } from "./generation-list"

/**
 * The AI page's client half (scope 07): the composer for `member` and up,
 * its note for a viewer, and the generations below — the first page the
 * server's, older ones on request, and the newest read again every two
 * seconds while any generation waits on the model.
 */
export function AiGenerations({
  workspaceId,
  canGenerate,
  monthlyLimit,
  firstPage,
}: {
  workspaceId: string
  /** At or above `generateWithAi`'s floor (`roleAllows`). */
  canGenerate: boolean
  /** The envelope's `limits.generationsPerMonth`. */
  monthlyLimit: number | null
  firstPage: CursorPage<AiGeneration>
}) {
  const query = useInfiniteQuery(generationsOptions(workspaceId, firstPage))
  useGenerationPoll(workspaceId, query.data)
  const generations = query.data.pages.flatMap((page) => page.data)

  return (
    <div className="flex flex-col gap-8">
      {canGenerate ? (
        <Composer workspaceId={workspaceId} monthlyLimit={monthlyLimit} />
      ) : (
        <ComposerReadOnly />
      )}
      <GenerationList
        generations={generations}
        status={generationsState(query)}
        failure={
          query.isError && generations.length === 0
            ? failureOf(query.error)
            : null
        }
        canGenerate={canGenerate}
        hasMore={query.hasNextPage}
        loadingMore={query.isFetchingNextPage}
        moreFailure={
          query.isFetchNextPageError ? problemDetail(query.error) : null
        }
        onRetry={() => void query.refetch()}
        onLoadMore={() => void query.fetchNextPage()}
      />
    </div>
  )
}

/**
 * The composer with its write. Each request carries an `Idempotency-Key`
 * minted when a prompt is first sent: sending the same prompt and model
 * again — after a lost connection or a timeout — repeats that request, so a
 * generation that was queued is answered again rather than queued twice.
 * Once one is queued the prompt clears and the next send is a new request
 * with a key of its own (architecture 04 § Idempotency). An edit clears the
 * last refusal, which was about what was sent.
 */
function Composer({
  workspaceId,
  monthlyLimit,
}: {
  workspaceId: string
  monthlyLimit: number | null
}) {
  const create = useCreateGeneration(workspaceId)
  const [values, setValues] = useState<ComposerValues>({
    prompt: "",
    model: DEFAULT_MODEL_BINDING,
  })
  const sent = useRef<{ body: string; key: string } | null>(null)
  const refusal = composerRefusal(create.error)
  const refusedModel = create.variables?.body.model

  function keyFor(body: CreateAiGeneration): string {
    const serialized = JSON.stringify(body)
    if (sent.current?.body !== serialized) {
      sent.current = { body: serialized, key: newIdempotencyKey() }
    }
    return sent.current.key
  }

  return (
    <GenerationComposer
      values={values}
      status={create.isPending ? "sending" : "idle"}
      failure={refusal.failure}
      serverErrors={refusal.serverErrors}
      planLimit={refusal.planLimit}
      unavailableModel={
        refusal.unavailable && refusedModel ? modelLabel(refusedModel) : null
      }
      monthlyLimit={monthlyLimit}
      onChange={(next) => {
        setValues(next)
        if (create.isError) create.reset()
      }}
      onSubmit={(body) =>
        create.mutate(
          { body, idempotencyKey: keyFor(body) },
          {
            onSuccess: () => {
              sent.current = null
              setValues((current) => ({ ...current, prompt: "" }))
            },
          }
        )
      }
    />
  )
}
