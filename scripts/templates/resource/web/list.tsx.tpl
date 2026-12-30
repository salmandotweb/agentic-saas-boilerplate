import type { __Pascal__ } from "@acme/shared/schemas"
import { Card, CardContent } from "@acme/ui/components/card"
import { EmptyState } from "@acme/ui/components/empty-state"
import { BoxIcon } from "lucide-react"
import Link from "next/link"
import type { ReactNode } from "react"

import { ConceptLink } from "@/components/concept-link"
import { Timestamp } from "@/components/timestamp"
import { whoMay } from "@/lib/roles"
import { __camel__Path } from "@/lib/routes"

/**
 * The active Workspace's __humans__ as a grid (`GET
 * /workspaces/:workspaceId/__kebabs__`), each card opening its page. Pure:
 * the page reads them. With nothing to list, the empty state says what the
 * reader can do: create one, or ask who can. Its guide link opens the
 * Workspace concept until the product writes a page of its own for __humans__.
 */
export function __Pascal__List({
  __camels__,
  createAction,
}: {
  __camels__: readonly __Pascal__[]
  /** `+ New __human__`, where the caller may create one. */
  createAction?: ReactNode
}) {
  if (__camels__.length === 0) {
    return (
      <EmptyState
        icon={<BoxIcon aria-hidden />}
        title="No __humans__ yet"
        description={
          createAction
            ? "Create the first __human__ for this workspace."
            : `Ask ${whoMay("edit__Pascals__")} to create one.`
        }
        action={createAction}
      >
        <ConceptLink slug="concepts/workspace" />
      </EmptyState>
    )
  }

  return (
    <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
      {__camels__.map((__camel__) => (
        // The name is the link, stretched over the card; the time sits above
        // it, so it takes focus of its own for its exact value (a focusable
        // inside a link would nest one in the other).
        <li key={__camel__.id} className="group relative">
          <Card className="h-full transition-colors group-hover:border-foreground/20">
            <CardContent className="flex h-full flex-col gap-3">
              <div className="flex items-center gap-2">
                <BoxIcon
                  aria-hidden
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <h3 className="truncate type-h4">
                  <Link
                    href={__camel__Path(__camel__.id)}
                    className="outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-ring"
                  >
                    {__camel__.name}
                  </Link>
                </h3>
              </div>
              <p className="relative mt-auto type-label text-muted-foreground">
                Created <Timestamp iso={__camel__.created_at} />
              </p>
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  )
}
