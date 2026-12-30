import { Skeleton } from "@acme/ui/components/skeleton"

import {
  DangerZoneSkeleton,
  SettingsCardSkeleton,
} from "@/components/page-skeleton"

/**
 * The account's pages while they load, under the Account layout whose header
 * and tabs are already on screen: the same cards the page then draws, at
 * their final size — a header strip, the rows, the footer — so nothing moves
 * when it arrives (scope 08's "Form and list skeletons"). `/account` is the
 * Profile and Preferences cards; `/account/security` the Password card, the
 * Sessions card with its rows, and the danger zone; `/account/notifications`
 * the summary line, then the Email, Quiet hours and Digest cards. The cards
 * are the ones `PageSkeleton` draws for the Workspace's and a Project's
 * settings.
 */
export function AccountPageSkeleton({
  page,
}: {
  page: "profile" | "security" | "notifications"
}) {
  return (
    <div aria-busy="true" className="flex flex-col gap-10">
      <span role="status" className="sr-only">
        Loading
      </span>
      {page === "profile" ? (
        <>
          <SettingsCardSkeleton fields={3} />
          <SettingsCardSkeleton fields={2} />
        </>
      ) : page === "notifications" ? (
        <>
          <Skeleton className="h-16 w-full" />
          <SettingsCardSkeleton fields={4} footer={false} />
          <SettingsCardSkeleton fields={1} footer={false} />
          <SettingsCardSkeleton fields={1} footer={false} />
        </>
      ) : (
        <>
          <SettingsCardSkeleton fields={2} />
          <SettingsCardSkeleton action footer={false}>
            <SessionRowsSkeleton />
          </SettingsCardSkeleton>
          <DangerZoneSkeleton rows={1} description={false} />
        </>
      )}
    </div>
  )
}

/** Sessions rows at their final size: the device, its line of facts, the action. */
export function SessionRowsSkeleton({ rows = 2 }: { rows?: number }) {
  return (
    <div className="flex flex-col divide-y divide-border">
      {Array.from({ length: rows }, (_, row) => (
        <div
          key={row}
          className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between sm:gap-6"
        >
          <div className="flex flex-1 items-start gap-3">
            <Skeleton className="size-8 shrink-0 rounded-lg" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-3 w-full max-w-md" />
            </div>
          </div>
          <div className="pl-11 sm:pl-0">
            <Skeleton className="h-7 w-20" />
          </div>
        </div>
      ))}
    </div>
  )
}
