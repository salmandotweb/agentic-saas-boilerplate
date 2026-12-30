import { Skeleton } from "@acme/ui/components/skeleton"
import type { ReactNode } from "react"

/**
 * A route's `loading.tsx` inside the shell: the page header, then the body
 * in the block structure the page renders — so nothing jumps when the data
 * arrives, and a full page never shows a spinner (scope 08).
 */
type SkeletonBody =
  "cards" | "detail" | "overview" | "form" | "settings" | "table"

export function PageSkeleton({
  body,
  header = true,
  tabs = false,
  compact = false,
}: {
  /**
   * `cards` a grid of cards (Projects); `detail` a record's details, a
   * long block and a list under it, for an item page of your own;
   * `overview` a Project's details; `form` a settings card of labelled
   * rows and the danger zone (a Project's settings); `settings` the
   * Workspace's General card, its role and plan, and the danger zone;
   * `table` rows at a table's real height (Members, the audit log). Left out
   * on a page whose panels stream behind skeletons of their own (the
   * dashboard): the header alone, so no panel the page then draws lands
   * above a skeleton already shown.
   */
  body?: SkeletonBody
  /**
   * False under a layout that already renders the page header — Settings,
   * whose header and tabs stay put while a tab loads.
   */
  header?: boolean
  /** A tab row under the header: a Project's Overview and Settings. */
  tabs?: boolean
  /**
   * `cards` at a Project card's height — a name, a line and a date — rather
   * than a taller card's.
   */
  compact?: boolean
}) {
  return (
    <div aria-busy="true" className="flex flex-col gap-10">
      <span role="status" className="sr-only">
        Loading
      </span>
      {header ? (
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-3 border-b border-border pb-6">
            <Skeleton className="h-3 w-24" />
            <Skeleton className="h-8 w-64" />
            <Skeleton className="h-4 w-full max-w-xl" />
          </div>
          {tabs ? (
            <div className="flex gap-5 border-b border-border pb-2">
              <Skeleton className="h-5 w-16" />
              <Skeleton className="h-5 w-16" />
            </div>
          ) : null}
        </div>
      ) : null}
      {body ? <PageSkeletonBody body={body} compact={compact} /> : null}
    </div>
  )
}

function PageSkeletonBody({
  body,
  compact,
}: {
  body: SkeletonBody
  compact: boolean
}) {
  switch (body) {
    case "cards":
      // The grids a page draws: taller cards two up from lg, or the
      // Projects' shorter ones from sm.
      return (
        <div
          className={
            compact
              ? "grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
              : "grid gap-4 lg:grid-cols-2 xl:grid-cols-3"
          }
        >
          {[0, 1, 2, 3, 4, 5].map((card) => (
            <Skeleton
              key={card}
              className={compact ? "h-32 rounded-xl" : "h-52 rounded-xl"}
            />
          ))}
        </div>
      )
    case "detail":
      return (
        <div className="flex flex-col gap-10">
          <SkeletonSection>
            <div className="grid gap-5 sm:grid-cols-3">
              {[0, 1, 2].map((row) => (
                <div key={row} className="flex flex-col gap-1.5">
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className="h-5 w-32" />
                </div>
              ))}
            </div>
          </SkeletonSection>
          <SkeletonSection>
            <Skeleton className="h-40 rounded-lg" />
          </SkeletonSection>
          <SkeletonSection>
            <div className="flex flex-col gap-3">
              {[0, 1, 2].map((row) => (
                <Skeleton key={row} className="h-18 rounded-lg" />
              ))}
            </div>
          </SkeletonSection>
        </div>
      )
    case "overview":
      return (
        <div className="flex flex-col gap-10">
          <SkeletonSection>
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {[0, 1, 2, 3].map((row) => (
                <div key={row} className="flex flex-col gap-1.5">
                  <Skeleton className="h-3 w-16" />
                  <Skeleton className="h-5 w-32" />
                </div>
              ))}
            </div>
          </SkeletonSection>
        </div>
      )
    case "form":
      return (
        <div className="flex flex-col gap-10">
          <SettingsCardSkeleton fields={3} />
          <DangerZoneSkeleton rows={2} />
        </div>
      )
    case "settings":
      return (
        <div className="flex flex-col gap-10">
          <SettingsCardSkeleton fields={2} />
          <SkeletonSection>
            <div className="grid max-w-3xl gap-5 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5 sm:col-span-2">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-5 w-24" />
                <Skeleton className="h-4 w-full max-w-sm" />
              </div>
              {[0, 1, 2, 3].map((cell) => (
                <div key={cell} className="flex flex-col gap-1.5">
                  <Skeleton className="h-3 w-28" />
                  <Skeleton className="h-6 w-16" />
                </div>
              ))}
            </div>
            <Skeleton className="mt-5 h-4 w-full max-w-sm" />
          </SkeletonSection>
          <DangerZoneSkeleton rows={2} />
        </div>
      )
    case "table":
      return (
        <div className="flex flex-col gap-3 rounded-lg border border-border p-5">
          <Skeleton className="h-4 w-40" />
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-12 w-full" />
          ))}
        </div>
      )
  }
}

/** A `SectionLabel` placeholder and the section under it. */
function SkeletonSection({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-col gap-5">
      <Skeleton className="h-3 w-24" />
      <div>{children}</div>
    </div>
  )
}

/**
 * A `SettingsSection` card while it loads: its header, its labelled rows at
 * the 14rem label column from 1024 (or `children` in their place), and the
 * footer strip that holds its save.
 */
export function SettingsCardSkeleton({
  fields = 0,
  action = false,
  footer = true,
  children,
}: {
  fields?: number
  /** A control at the header's right: "Sign out everywhere…". */
  action?: boolean
  footer?: boolean
  children?: ReactNode
}) {
  return (
    <div className="rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
        <div className="flex min-w-0 grow basis-64 flex-col gap-2">
          <Skeleton className="h-5 w-28" />
          <Skeleton className="h-4 w-full max-w-64" />
        </div>
        {action ? <Skeleton className="h-7 w-40" /> : null}
      </div>
      {children ?? (
        <div className="px-5">
          {Array.from({ length: fields }, (_, field) => (
            <div
              key={field}
              className="grid gap-3 py-4 not-last:border-b not-last:border-border lg:grid-cols-[14rem_1fr] lg:gap-8"
            >
              <div className="flex flex-col gap-2 lg:pt-1.5">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-3 w-36" />
              </div>
              <Skeleton className="h-8 w-full max-w-xl" />
            </div>
          ))}
        </div>
      )}
      {footer ? (
        <div className="flex justify-end border-t border-border bg-muted/40 px-5 py-3">
          <Skeleton className="h-7 w-32" />
        </div>
      ) : null}
    </div>
  )
}

/**
 * The danger zone while it loads: its header, with the zone's one-line intro
 * unless it has none (the account's), then one row per action.
 */
export function DangerZoneSkeleton({
  rows,
  description = true,
}: {
  rows: number
  description?: boolean
}) {
  return (
    <div className="rounded-lg border border-destructive/40 bg-card">
      <div className="flex flex-col gap-2 border-b border-destructive/20 px-5 py-4">
        <Skeleton className="h-5 w-28" />
        {description ? <Skeleton className="h-4 w-full max-w-64" /> : null}
      </div>
      <div className="flex flex-col divide-y divide-border">
        {Array.from({ length: rows }, (_, row) => (
          <div
            key={row}
            className="flex flex-col gap-3 px-5 py-4 lg:flex-row lg:justify-between lg:gap-8"
          >
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-4 w-36" />
              <Skeleton className="h-4 w-full max-w-md" />
            </div>
            <Skeleton className="h-7 w-32" />
          </div>
        ))}
      </div>
    </div>
  )
}
