"use client"

import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@acme/ui/components/command"
import {
  ArrowRightIcon,
  ArrowRightLeftIcon,
  CreditCardIcon,
  FolderIcon,
  KeyboardIcon,
  KeyRoundIcon,
  LogOutIcon,
  type LucideIcon,
  PlusIcon,
  ScrollTextIcon,
  ShieldIcon,
  BrainCircuitIcon,
  SunMoonIcon,
  UserPlusIcon,
  UserRoundIcon,
  UsersRoundIcon,
} from "lucide-react"
import { Fragment, type ReactNode } from "react"

import { ACCOUNT_ROUTES, SETTINGS_ROUTES } from "@/lib/routes"

import { APP_NAV, APP_NAV_PINNED } from "./app-nav"
import {
  type MatchRange,
  PALETTE_QUERY_MAX,
  type PaletteCommand,
  paletteGroups,
} from "./palette-commands"

/** An action whose run is a plain `go` but means more than a page. */
const ACTION_ID_ICONS: Readonly<Record<string, LucideIcon>> = {
  "action:generate": BrainCircuitIcon,
}

/** The pages the rail has no item for, each with an icon of its own. */
const PAGE_ICONS: Readonly<Record<string, LucideIcon>> = {
  ...Object.fromEntries(
    [...APP_NAV, ...APP_NAV_PINNED].map((item) => [item.href, item.icon])
  ),
  [SETTINGS_ROUTES.members]: UsersRoundIcon,
  [SETTINGS_ROUTES.billing]: CreditCardIcon,
  [SETTINGS_ROUTES.auditLog]: ScrollTextIcon,
  [SETTINGS_ROUTES.serviceTokens]: KeyRoundIcon,
  [ACCOUNT_ROUTES.profile]: UserRoundIcon,
  [ACCOUNT_ROUTES.security]: ShieldIcon,
}

const ACTION_ICONS: Readonly<
  Record<PaletteCommand["run"]["type"], LucideIcon>
> = {
  go: UserPlusIcon,
  "switch-workspace": ArrowRightLeftIcon,
  "new-project": PlusIcon,
  "toggle-theme": SunMoonIcon,
  shortcuts: KeyboardIcon,
  "sign-out": LogOutIcon,
}

function CommandIcon({ command }: { command: PaletteCommand }) {
  const Icon =
    command.kind === "page" && command.run.type === "go"
      ? (PAGE_ICONS[command.run.href] ?? ArrowRightIcon)
      : command.kind === "project"
        ? FolderIcon
        : command.kind === "open"
          ? ArrowRightIcon
          : (ACTION_ID_ICONS[command.id] ?? ACTION_ICONS[command.run.type])
  return <Icon aria-hidden className="text-muted-foreground" />
}

/** A label with the stretches the query matched set in bold. */
export function Highlighted({
  text,
  ranges,
}: {
  text: string
  ranges: readonly MatchRange[]
}) {
  if (ranges.length === 0) return <>{text}</>
  const parts: ReactNode[] = []
  let from = 0
  for (const [start, end] of ranges) {
    if (start > from) parts.push(text.slice(from, start))
    parts.push(
      <mark
        key={start}
        data-slot="palette-match"
        className="bg-transparent font-semibold text-foreground"
      >
        {text.slice(start, end)}
      </mark>
    )
    from = end
  }
  if (from < text.length) parts.push(text.slice(from))
  return (
    <>
      {parts.map((part, index) => (
        <Fragment key={index}>{part}</Fragment>
      ))}
    </>
  )
}

/**
 * The `⌘K` palette as the shell shows it (scope 08 § UI): `CommandDialog`,
 * results grouped by kind under mono headings — the recent picks first while
 * the field is empty — the matched stretch of each label emphasised, and the
 * keys that do the same on the right of the row. A search that finds nothing
 * repeats the query and says what to try; pasting an id is in the dialog's
 * description and the shortcut sheet. The key hints below the list are for a
 * keyboard, so they show from 640 up. Pure: the container owns what is
 * listed and what picking one does.
 */
export function CommandPaletteView({
  open,
  onOpenChange,
  query,
  onQueryChange,
  commands,
  recent,
  onSelect,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  query: string
  onQueryChange: (query: string) => void
  commands: readonly PaletteCommand[]
  /** The recent picks, most recent first, already resolved to commands. */
  recent: readonly PaletteCommand[]
  onSelect: (command: PaletteCommand) => void
}) {
  const groups = paletteGroups(commands, recent, query)

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Command palette"
      description="Find a page, project or action, or paste a project id."
      shouldFilter={false}
      loop
    >
      <CommandInput
        placeholder="Search or jump to…"
        value={query}
        maxLength={PALETTE_QUERY_MAX}
        onValueChange={(value) =>
          onQueryChange(value.slice(0, PALETTE_QUERY_MAX))
        }
      />
      <CommandList>
        <CommandEmpty>
          <span className="block font-medium break-words text-foreground">
            No results for “{query.trim()}”
          </span>
          <span className="mt-1 block">Try a name or paste a project id.</span>
        </CommandEmpty>
        {groups.map((group) => (
          <CommandGroup key={group.kind} heading={group.label}>
            {group.rows.map(({ command, ranges }) => (
              <CommandItem
                key={command.id}
                value={command.id}
                onSelect={() => onSelect(command)}
              >
                <CommandIcon command={command} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">
                    <Highlighted text={command.label} ranges={ranges} />
                  </span>
                  {command.detail ? (
                    <span className="block truncate text-xs text-muted-foreground">
                      {command.detail}
                    </span>
                  ) : null}
                </span>
                {command.keys ? (
                  <>
                    <span aria-hidden className="ml-auto flex shrink-0 gap-1">
                      {command.keys.map((key) => (
                        <CommandShortcut key={key} className="ml-0">
                          {key}
                        </CommandShortcut>
                      ))}
                    </span>
                    <span className="sr-only">
                      , shortcut {command.keys.join(" then ")}
                    </span>
                  </>
                ) : null}
              </CommandItem>
            ))}
          </CommandGroup>
        ))}
      </CommandList>
      <div className="hidden flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-4 py-2.5 type-label text-muted-foreground sm:flex">
        <span>↑ ↓ to move</span>
        <span>Enter to open</span>
        <span className="ml-auto">Esc to close</span>
      </div>
    </CommandDialog>
  )
}
