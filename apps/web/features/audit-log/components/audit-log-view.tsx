"use client"

import type { AuditEventEntry, Member } from "@acme/shared"
import {
  ACTOR_TYPE,
  type ActorType,
  AUDIT_EVENT,
} from "@acme/shared/constants/enums"
import { Avatar, AvatarFallback, AvatarImage } from "@acme/ui/components/avatar"
import { Button } from "@acme/ui/components/button"
import { EmptyState } from "@acme/ui/components/empty-state"
import { Input } from "@acme/ui/components/input"
import { Label } from "@acme/ui/components/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@acme/ui/components/select"
import { Skeleton } from "@acme/ui/components/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@acme/ui/components/table"
import { ScrollTextIcon } from "lucide-react"
import { useId, useState } from "react"

import { ConceptLink } from "@/components/concept-link"
import { FormFailure } from "@/features/auth/components/auth-form"
import { PanelError } from "@/components/panel-error"
import {
  Timestamp,
  useDisplayZone,
  zonedDay,
  zonedDayStart,
} from "@/components/timestamp"
import { useAccountTimeZone } from "@/hooks/use-session"
import type { Failure } from "@/lib/failure"
import { initials } from "@/lib/utils"

import type { AuditLogFilters } from "../audit-log-filters"
import { AUDIT_EVENT_LABEL, describeAuditEvent } from "../describe-event"

/** How the actor filter names each kind of actor. */
const ACTOR_LABEL: Readonly<Record<ActorType, string>> = {
  user: "People",
  service_token: "Service tokens",
  system: "System",
}

function isActorType(value: string): value is ActorType {
  return (ACTOR_TYPE as readonly string[]).includes(value)
}

/** The day after `day` (`YYYY-MM-DD`), for an exclusive end. */
function nextDay(day: string): string {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}

const ANY = "any"

/**
 * The audit log as Settings shows it (scope 04): who did what in the
 * Workspace, newest first, filtered by event, by actor and by days in the
 * reader's time zone — `from` the first day's start, `to` the start of the
 * day after the last, so the window is inclusive to the reader and
 * exclusive to the API. Each row says what happened as a sentence
 * (`describeAuditEvent`); older rows load below the last. Pure: the
 * container reads and navigates.
 */
export function AuditLogView({
  rows,
  members,
  filters,
  status,
  failure = null,
  invalidFilters = false,
  hasMore = false,
  loadingMore = false,
  moreFailure = null,
  onFilter,
  onRetry,
  onLoadMore,
}: {
  rows: readonly AuditEventEntry[]
  members: readonly Member[]
  filters: AuditLogFilters
  status: "ready" | "empty" | "loading" | "failed"
  failure?: Failure | null
  /** The URL carried filters the API would refuse; none were applied. */
  invalidFilters?: boolean
  hasMore?: boolean
  loadingMore?: boolean
  /** Older rows did not load; the ones shown stand. */
  moreFailure?: string | null
  onFilter: (filters: AuditLogFilters) => void
  onRetry: () => void
  onLoadMore: () => void
}) {
  const id = useId()
  const zone = useDisplayZone(useAccountTimeZone())
  const [draft, setDraft] = useState(filters)
  const filtered = Object.values(filters).some(Boolean)
  const fromDay = draft.from ? zonedDay(draft.from, zone) : ""
  const toDay = draft.to
    ? zonedDay(new Date(Date.parse(draft.to) - 1).toISOString(), zone)
    : ""

  function clear() {
    setDraft({})
    onFilter({})
  }

  return (
    <div className="flex flex-col gap-6" aria-busy={status === "loading"}>
      <form
        aria-label="Filter the audit log"
        className="grid gap-4 rounded-lg border border-border bg-card p-4 sm:grid-cols-2 xl:grid-cols-4"
        onSubmit={(event) => {
          event.preventDefault()
          onFilter(draft)
        }}
      >
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-event`}>Event</Label>
          <Select
            value={draft.event ?? ANY}
            onValueChange={(value) =>
              setDraft((current) => ({
                ...current,
                event: AUDIT_EVENT.find((event) => event === value),
              }))
            }
          >
            <SelectTrigger id={`${id}-event`}>
              <SelectValue>
                {draft.event ? AUDIT_EVENT_LABEL[draft.event] : "All events"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>All events</SelectItem>
              {AUDIT_EVENT.map((event) => (
                <SelectItem key={event} value={event}>
                  {AUDIT_EVENT_LABEL[event]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-actor`}>Who</Label>
          <Select
            value={draft.actor ?? ANY}
            onValueChange={(value) =>
              setDraft((current) => ({
                ...current,
                actor: value && value !== ANY ? value : undefined,
              }))
            }
          >
            <SelectTrigger id={`${id}-actor`}>
              <SelectValue>
                {draft.actor
                  ? isActorType(draft.actor)
                    ? ACTOR_LABEL[draft.actor]
                    : (members.find((member) => member.user_id === draft.actor)
                        ?.name ?? "A former member")
                  : "Everyone"}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={ANY}>Everyone</SelectItem>
              {ACTOR_TYPE.map((actor) => (
                <SelectItem key={actor} value={actor}>
                  {ACTOR_LABEL[actor]}
                </SelectItem>
              ))}
              {members.map((member) => (
                <SelectItem key={member.user_id} value={member.user_id}>
                  {member.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-from`}>From</Label>
          <Input
            id={`${id}-from`}
            type="date"
            value={fromDay}
            max={toDay || undefined}
            onChange={(event) => {
              const day = event.target.value
              setDraft((current) => ({
                ...current,
                from: day ? zonedDayStart(day, zone) : undefined,
              }))
            }}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-to`}>Through</Label>
          <Input
            id={`${id}-to`}
            type="date"
            value={toDay}
            min={fromDay || undefined}
            onChange={(event) => {
              const day = event.target.value
              setDraft((current) => ({
                ...current,
                to: day ? zonedDayStart(nextDay(day), zone) : undefined,
              }))
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2 xl:col-span-4">
          <Button type="submit" size="sm">
            Apply filters
          </Button>
          {filtered ? (
            <Button type="button" variant="ghost" size="sm" onClick={clear}>
              Clear filters
            </Button>
          ) : null}
        </div>
        {invalidFilters ? (
          <div className="sm:col-span-2 xl:col-span-4">
            <FormFailure failure="That link's filters do not work any more, so none are applied." />
          </div>
        ) : null}
      </form>

      {status === "failed" ? (
        <PanelError
          what="The audit log"
          failure={failure ?? { reference: null, refusal: null }}
          onRetry={onRetry}
        />
      ) : status === "loading" ? (
        <Skeleton data-slot="audit-log-skeleton" className="h-80 w-full" />
      ) : status === "empty" ? (
        <EmptyState
          icon={<ScrollTextIcon />}
          title={filtered ? "No events match these filters" : "Nothing yet"}
          description={
            filtered
              ? "Clear the filters to see the whole log."
              : "Invitations, role changes and project changes appear here."
          }
          action={
            filtered ? (
              <Button variant="outline" size="sm" onClick={clear}>
                Clear filters
              </Button>
            ) : null
          }
        >
          <ConceptLink slug="concepts/audit-log" />
        </EmptyState>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-40">When</TableHead>
                <TableHead className="w-56">Who</TableHead>
                <TableHead>What</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="align-top whitespace-nowrap">
                    <Timestamp iso={row.created_at} />
                  </TableCell>
                  <TableCell className="align-top">
                    <span className="flex items-center gap-2">
                      <Avatar size="sm">
                        <AvatarImage
                          src={
                            members.find(
                              (member) => member.user_id === row.actor.id
                            )?.avatar_url ?? undefined
                          }
                          alt=""
                        />
                        <AvatarFallback>
                          {initials(row.actor.display_name)}
                        </AvatarFallback>
                      </Avatar>
                      <span className="min-w-0">
                        <span className="block truncate">
                          {row.actor.display_name}
                        </span>
                        {row.actor.type === "user" ? null : (
                          <span className="block type-label text-muted-foreground">
                            {ACTOR_LABEL[row.actor.type]}
                          </span>
                        )}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell className="align-top">
                    <span className="block">
                      {describeAuditEvent(row, members)}
                    </span>
                    <span className="block type-label text-muted-foreground">
                      {AUDIT_EVENT_LABEL[row.event]}
                    </span>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {status === "ready" && (hasMore || moreFailure) ? (
        <div className="flex flex-col items-center gap-2">
          {moreFailure ? <FormFailure failure={moreFailure} /> : null}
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
                : "Show older events"}
          </Button>
        </div>
      ) : null}
    </div>
  )
}
