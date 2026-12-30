"use client"

import type { Create__Pascal__ } from "@acme/shared/schemas"
import { Button } from "@acme/ui/components/button"
import { PlusIcon } from "lucide-react"
import { useRef, useState } from "react"

import { newIdempotencyKey } from "@/lib/api"

import { __camel__Failure, __camel__FieldErrors } from "../__kebab__-form"
import { useCreate__Pascal__ } from "../hooks/use-__kebabs__"
import { New__Pascal__Dialog } from "./new-__kebab__-dialog"

/**
 * `+ New __human__`: the list's primary action, in ink — the highlight stays
 * the top bar's one control (ADR-008), and `variant="highlight"` is for that
 * place alone, once the product leads with this (the `replace-example`
 * skill). Offered to `member` and above; the page leaves it out below. A
 * created __human__ opens its page.
 *
 * Each create carries an `Idempotency-Key`, minted when a body is first
 * submitted: submitting the same body again — after a lost connection or a
 * timeout — repeats it, so a __human__ that was created is answered again
 * rather than made twice; a changed body, or the dialog opened afresh, gets
 * a key of its own (architecture 04 § Idempotency).
 */
export function New__Pascal__({
  workspaceId,
  variant = "default",
}: {
  workspaceId: string
  variant?: "default" | "highlight"
}) {
  const [open, setOpen] = useState(false)
  const create = useCreate__Pascal__(workspaceId)
  const sent = useRef<{ body: string; key: string } | null>(null)

  function keyFor(body: Create__Pascal__): string {
    const serialized = JSON.stringify(body)
    if (sent.current?.body !== serialized) {
      sent.current = { body: serialized, key: newIdempotencyKey() }
    }
    return sent.current.key
  }

  return (
    <>
      <Button size="sm" variant={variant} onClick={() => setOpen(true)}>
        <PlusIcon data-icon="inline-start" aria-hidden />
        New __human__
      </Button>
      <New__Pascal__Dialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next)
          if (!next) {
            create.reset()
            sent.current = null
          }
        }}
        status={create.isPending || create.isSuccess ? "creating" : "idle"}
        serverErrors={__camel__FieldErrors(create.error)}
        failure={__camel__Failure(create.error)}
        onSubmit={(body) =>
          create.mutate({ body, idempotencyKey: keyFor(body) })
        }
      />
    </>
  )
}
