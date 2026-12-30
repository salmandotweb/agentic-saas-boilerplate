"use client"

import { type GrantableRole, emailSchema } from "@acme/shared/schemas"
import type { PlanLimitReached } from "@acme/shared/types/problem"
import { Button } from "@acme/ui/components/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@acme/ui/components/dialog"
import { Input } from "@acme/ui/components/input"
import { Label } from "@acme/ui/components/label"
import { cn } from "@acme/ui/lib/utils"
import { CheckIcon, XIcon } from "lucide-react"
import {
  type ClipboardEvent,
  type KeyboardEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react"
import { toast } from "sonner"

import { PlanLimitNotice } from "@/components/plan-limit-notice"
import { ROLE_SUMMARY } from "@/lib/roles"

import { seatCounter } from "../seats"
import { RoleSelect } from "./role-select"

/** What became of one address the dialog sent. */
export type InviteResult =
  | { status: "sending" }
  | { status: "sent" }
  | {
      status: "refused"
      /** The API's sentence for this address. */
      message: string
      /** Set when the refusal was `403 plan_limit_reached`. */
      planLimit: PlanLimitReached | null
    }

/** The role an invitation offers unless the inviter picks another (scope 02). */
export const DEFAULT_INVITE_ROLE: GrantableRole = "member"

/** How to free a seat, said once in the dialog. */
const FREE_A_SEAT = "Revoke an invitation or remove a member to free a seat."

/** The toast a run that sent every address ends with. */
export function invitationsSentMessage(count: number): string {
  return count === 1 ? "Invitation sent" : `${count} invitations sent`
}

/**
 * The invite dialog (scope 02 § UI): addresses as chips, one role for all of
 * them with the role's one line under it, and the seat counter — `3 of 3
 * seats used`, absent when the plan's `seats` is unlimited — from the
 * envelope's `limits.seats` and the page's two lists (scope 06), shown under
 * the title before anything is typed; at the limit it says so there, on the
 * warning surface. The container sends one `POST` per address, in order, and
 * each refusal shows beside its own address; the first that reaches `seats`
 * shows the limit, the count and the plan that lifts it, and any other only
 * "No seat left". A run that sends every address closes the dialog with a
 * toast, and the new rows show in the Invitations list; one with a refusal
 * stays open on its results, its primary action "Send again".
 */
export function InviteDialog({
  open,
  onOpenChange,
  seats,
  sending,
  results,
  onSend,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Seats held now, and the plan's limit (null is unlimited). */
  seats: { used: number; limit: number | null }
  sending: boolean
  /** By address, what the sends so far came to. */
  results: Readonly<Record<string, InviteResult>>
  onSend: (emails: string[], role: GrantableRole) => void
}) {
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!sending) onOpenChange(next)
      }}
    >
      <DialogContent className="sm:max-w-lg">
        {/* Mounted only while open, so a closed dialog forgets its draft. */}
        <InviteForm
          seats={seats}
          sending={sending}
          results={results}
          onSend={onSend}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

/** Addresses in pasted or typed text: split on spaces, commas, semicolons. */
export function addressesIn(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0)
}

function isEmail(value: string): boolean {
  return emailSchema.safeParse(value).success
}

function InviteForm({
  seats,
  sending,
  results,
  onSend,
  onClose,
}: {
  seats: { used: number; limit: number | null }
  sending: boolean
  results: Readonly<Record<string, InviteResult>>
  onSend: (emails: string[], role: GrantableRole) => void
  onClose: () => void
}) {
  const [chips, setChips] = useState<string[]>([])
  const [draft, setDraft] = useState("")
  const [role, setRole] = useState<GrantableRole>(DEFAULT_INVITE_ROLE)
  const [problem, setProblem] = useState<string | null>(null)
  // The addresses of the run in flight, to tell once it settles whether
  // every one of them went out.
  const run = useRef<readonly string[] | null>(null)
  const inputId = useId()
  const roleId = useId()
  const counter = seatCounter(seats.used, seats.limit)
  const full = seats.limit !== null && seats.used >= seats.limit
  // The first address refused for seats carries the whole limit; any other
  // says only that no seat was left, so the notice is never stacked.
  const limitChip = chips.find(
    (email) => results[email]?.status === "refused" && results[email].planLimit
  )

  // A run has settled once `sending` drops with its results in. When every
  // address went out there is nothing left to do here: close, and say so.
  // Read here rather than after the send's promise, so `onClose` is the
  // container's latest (the onboarding card counts the seats just sent).
  useEffect(() => {
    const addresses = run.current
    if (sending || addresses === null) return
    run.current = null
    if (addresses.every((email) => results[email]?.status === "sent")) {
      toast.success(invitationsSentMessage(addresses.length))
      onClose()
    }
  }, [sending, results, onClose])

  function add(text: string) {
    const next = addressesIn(text).filter((email) => !chips.includes(email))
    if (next.length > 0) setChips((current) => [...current, ...next])
    setDraft("")
  }

  function remove(email: string) {
    setChips((current) => current.filter((chip) => chip !== email))
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (["Enter", ",", ";", " "].includes(event.key)) {
      if (draft.trim() === "" && event.key === "Enter") return
      event.preventDefault()
      add(draft)
      return
    }
    if (event.key === "Backspace" && draft === "") {
      const last = chips.at(-1)
      if (last && results[last]?.status !== "sent") remove(last)
    }
  }

  function onPaste(event: ClipboardEvent<HTMLInputElement>) {
    const text = event.clipboardData.getData("text")
    if (/[\s,;]/.test(text.trim())) {
      event.preventDefault()
      add(`${draft} ${text}`)
    }
  }

  const all = [
    ...chips,
    ...addressesIn(draft).filter((e) => !chips.includes(e)),
  ]
  const toSend = all.filter((email) => results[email]?.status !== "sent")
  // Every address in the dialog went out: the only thing left is to close.
  const finished = toSend.length === 0 && chips.length > 0
  const retrying = toSend.some((email) => results[email]?.status === "refused")

  return (
    <form
      noValidate
      aria-busy={sending}
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault()
        if (sending || finished) return
        if (draft.trim() !== "") add(draft)
        const invalid = toSend.filter((email) => !isEmail(email))
        if (toSend.length === 0) {
          setProblem("Enter at least one email address.")
          return
        }
        if (invalid.length > 0) {
          setProblem(
            "Fix or remove the addresses marked as not valid, then send."
          )
          return
        }
        setProblem(null)
        run.current = toSend
        onSend(toSend, role)
      }}
    >
      <DialogHeader>
        <DialogTitle>Invite people</DialogTitle>
        <DialogDescription>
          Each person gets their own link. It works for seven days.
        </DialogDescription>
      </DialogHeader>

      {counter ? (
        full ? (
          <div
            data-slot="seat-limit"
            className="flex flex-col gap-1 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5"
          >
            <p
              data-slot="seat-counter"
              className="type-label text-muted-foreground"
            >
              <span data-numeric>{counter}</span>
            </p>
            <p className="type-body text-foreground">
              {/* A chip carrying the limit says how to free a seat itself. */}
              {limitChip
                ? "Invitations hold seats too."
                : "Invitations hold seats too: revoke one or remove a member."}
            </p>
          </div>
        ) : (
          <p
            data-slot="seat-counter"
            className="type-label text-muted-foreground"
          >
            <span data-numeric>{counter}</span>
          </p>
        )
      ) : null}

      <div className="flex flex-col gap-2">
        <Label htmlFor={inputId}>Email addresses</Label>
        <div
          data-slot="invite-chips"
          className="flex flex-col gap-2 rounded-lg border border-input px-2.5 py-2 focus-within:border-ring focus-within:ring-1 focus-within:ring-ring"
        >
          {chips.length > 0 ? (
            <ul
              aria-label="Addresses to invite"
              className="flex flex-col gap-1.5"
            >
              {chips.map((email) => (
                <ChipRow
                  key={email}
                  email={email}
                  valid={isEmail(email)}
                  result={results[email]}
                  showsLimit={email === limitChip}
                  locked={sending}
                  onRemove={() => remove(email)}
                />
              ))}
            </ul>
          ) : null}
          <Input
            id={inputId}
            type="text"
            inputMode="email"
            autoComplete="off"
            spellCheck={false}
            placeholder={
              chips.length ? "Add another" : "ana@company.com, lee@company.com"
            }
            className="h-7 border-0 px-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
            value={draft}
            disabled={sending}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
            onBlur={() => {
              if (draft.trim() !== "") add(draft)
            }}
          />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor={roleId}>Role</Label>
        <RoleSelect
          id={roleId}
          label="Role for the invitation"
          value={role}
          disabled={sending}
          onChange={setRole}
        />
        <p className="type-body text-muted-foreground">{ROLE_SUMMARY[role]}</p>
      </div>

      {problem ? (
        <p role="alert" className="type-body text-destructive">
          {problem}
        </p>
      ) : null}

      <DialogFooter>
        {finished ? (
          <Button type="button" onClick={onClose}>
            Done
          </Button>
        ) : (
          <>
            <Button
              type="button"
              variant="outline"
              disabled={sending}
              onClick={onClose}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={sending}>
              {sending
                ? "Sending…"
                : retrying
                  ? "Send again"
                  : toSend.length > 1
                    ? `Send ${toSend.length} invitations`
                    : "Send invitation"}
            </Button>
          </>
        )}
      </DialogFooter>
    </form>
  )
}

function ChipRow({
  email,
  valid,
  result,
  showsLimit,
  locked,
  onRemove,
}: {
  email: string
  valid: boolean
  result: InviteResult | undefined
  /** This address carries the dialog's one seat-limit notice. */
  showsLimit: boolean
  locked: boolean
  onRemove: () => void
}) {
  const refused = result?.status === "refused" ? result : null
  return (
    <li data-slot="invite-chip-row" className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <span
          data-slot="invite-chip"
          className={cn(
            "inline-flex h-6 max-w-full items-center gap-1 rounded-md border bg-muted pr-0.5 pl-2 text-xs",
            valid && !refused
              ? "border-border text-foreground"
              : "border-destructive/40 text-destructive"
          )}
        >
          <span className="truncate">{email}</span>
          {result?.status === "sent" ? null : (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`Remove ${email}`}
              disabled={locked}
              onClick={onRemove}
            >
              <XIcon aria-hidden />
            </Button>
          )}
        </span>
        {!valid ? (
          <span className="text-xs text-destructive">Not a valid address</span>
        ) : null}
        {result?.status === "sending" ? (
          <span aria-busy="true" className="text-xs text-muted-foreground">
            Sending…
          </span>
        ) : null}
        {result?.status === "sent" ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <CheckIcon aria-hidden className="size-3.5" />
            Invited
          </span>
        ) : null}
        {refused && !refused.planLimit ? (
          <span role="alert" className="text-xs text-destructive">
            {refused.message}
          </span>
        ) : null}
        {refused?.planLimit && !showsLimit ? (
          <span role="alert" className="text-xs text-destructive">
            No seat left
          </span>
        ) : null}
      </div>
      {refused?.planLimit && showsLimit ? (
        <PlanLimitNotice limit={refused.planLimit} remedy={FREE_A_SEAT} />
      ) : null}
    </li>
  )
}
