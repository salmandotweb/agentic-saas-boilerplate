"use client"

import { type GrantableRole, grantableRoleSchema } from "@acme/shared/schemas"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@acme/ui/components/select"

import { humanizeState } from "@/components/formatters"
import { ROLE_SUMMARY } from "@/lib/roles"

/**
 * The roles an invitation or a role change can grant: never `owner`, which
 * changes hands only by a transfer.
 */
export const GRANTABLE_ROLES: readonly GrantableRole[] =
  grantableRoleSchema.options

/**
 * The role picker of the invite dialog and the Members table: each role with
 * its line from `ROLE_SUMMARY`, so the choice says what it grants. The list
 * is wide enough (`w-80`) for each line to keep to two lines; the trigger
 * (`w-32`) fits the longest role's name, "Member", and no more, so the
 * Members table keeps its row actions on screen at 390px.
 */
export function RoleSelect({
  id,
  label,
  value,
  disabled,
  onChange,
}: {
  id?: string
  /** The accessible name: "Role for Sam Okoro". */
  label: string
  value: GrantableRole
  disabled?: boolean
  onChange: (role: GrantableRole) => void
}) {
  const items = GRANTABLE_ROLES.map((role) => ({
    value: role,
    label: humanizeState(role),
  }))

  return (
    <Select
      items={items}
      value={value}
      disabled={disabled}
      onValueChange={(next) => {
        if (next) onChange(next as GrantableRole)
      }}
    >
      <SelectTrigger id={id} aria-label={label} size="sm" className="w-32">
        <SelectValue />
      </SelectTrigger>
      <SelectContent alignItemWithTrigger={false} className="w-80">
        {items.map((item) => (
          <SelectItem key={item.value} value={item.value}>
            <span className="flex flex-col gap-0.5 py-0.5">
              <span>{item.label}</span>
              <span className="text-xs whitespace-normal text-muted-foreground">
                {ROLE_SUMMARY[item.value]}
              </span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
