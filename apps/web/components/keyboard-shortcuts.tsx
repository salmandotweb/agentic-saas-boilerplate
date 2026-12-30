"use client"

import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@acme/ui/components/sheet"
import { isShortcutBlocked } from "@acme/ui/lib/keyboard"
import { useEffect, useRef } from "react"

import { CHORD_TIMEOUT_MS, GO_CHORDS } from "./shortcuts"

/**
 * The shell's single-key shortcuts (scope 08, Keyboard): `g` then a key goes
 * to a section (`GO_CHORDS`), `?` opens the shortcut sheet and `D` toggles
 * the theme. Every one yields to typing, to an IME composition, to a
 * modifier and to an open dialog or menu (`isShortcutBlocked()` from
 * `@acme/ui/lib/keyboard`), so none fires while the reader is doing
 * something else. `⌘K` is the palette's own.
 */
export function useShellShortcuts({
  onGo,
  onToggleTheme,
  onShortcuts,
}: {
  onGo: (href: string) => void
  onToggleTheme: () => void
  onShortcuts: () => void
}) {
  // The handlers change every render; the listener reads the latest.
  const latest = useRef({ onGo, onToggleTheme, onShortcuts })
  useEffect(() => {
    latest.current = { onGo, onToggleTheme, onShortcuts }
  })

  useEffect(() => {
    let pendingSince: number | null = null
    const reset = () => {
      pendingSince = null
    }

    function onKeyDown(event: KeyboardEvent) {
      if (
        isShortcutBlocked(event) ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        reset()
        return
      }
      const { onGo, onToggleTheme, onShortcuts } = latest.current
      const key = event.key
      const pending =
        pendingSince !== null && Date.now() - pendingSince <= CHORD_TIMEOUT_MS
      reset()

      if (pending) {
        // The second key of a chord is consumed even when it names nothing,
        // so a stray `g x` never reaches the page as `x`.
        event.preventDefault()
        const chord = GO_CHORDS.find((go) => go.key === key.toLowerCase())
        if (chord && !event.shiftKey) {
          // Taken here, so `g d` never also toggles the theme.
          onGo(chord.href)
        }
        return
      }
      if (key === "g" && !event.shiftKey) {
        pendingSince = Date.now()
        event.preventDefault()
      } else if (key === "?") {
        event.preventDefault()
        onShortcuts()
      } else if (key === "d" || key === "D") {
        event.preventDefault()
        onToggleTheme()
      }
    }

    // Capture, so a chord's second key is ours before anything else sees it.
    window.addEventListener("keydown", onKeyDown, true)
    window.addEventListener("blur", reset)
    window.addEventListener("pointerdown", reset, true)
    return () => {
      window.removeEventListener("keydown", onKeyDown, true)
      window.removeEventListener("blur", reset)
      window.removeEventListener("pointerdown", reset, true)
    }
  }, [])
}

type Shortcut = { label: string; keys: readonly string[]; sequence?: boolean }

/** The shortcut sheet's rows: the chords, then the shell's own keys. */
export function shortcutGroups(): { title: string; shortcuts: Shortcut[] }[] {
  return [
    {
      title: "Go to",
      shortcuts: [
        ...GO_CHORDS.map((chord) => ({
          label: chord.label,
          keys: ["G", chord.key.toUpperCase()],
          sequence: true,
        })),
        { label: "Search, or paste an id", keys: ["Ctrl / ⌘", "K"] },
      ],
    },
    {
      title: "General",
      shortcuts: [
        { label: "Toggle light and dark", keys: ["D"] },
        { label: "Show these shortcuts", keys: ["?"] },
        { label: "Close a dialog or menu", keys: ["Esc"] },
      ],
    },
  ]
}

/** The shortcuts, as the sheet lists them; also the gallery's specimen. */
export function ShortcutReference() {
  return (
    <div data-slot="shortcut-reference" className="divide-y divide-border">
      {shortcutGroups().map((group) => (
        <section key={group.title} className="flex flex-col gap-4 p-5">
          <h3 className="type-label text-muted-foreground">{group.title}</h3>
          <dl className="flex flex-col gap-3">
            {group.shortcuts.map((shortcut) => (
              <div
                key={shortcut.label}
                className="flex items-center justify-between gap-4"
              >
                <dt className="text-sm">{shortcut.label}</dt>
                <dd className="flex shrink-0 items-center gap-1.5">
                  {shortcut.keys.map((key, index) => (
                    <span key={key} className="flex items-center gap-1.5">
                      {index > 0 ? (
                        <span className="text-2xs text-muted-foreground">
                          {shortcut.sequence ? "then" : "+"}
                        </span>
                      ) : null}
                      <kbd className="min-w-6 rounded-sm border border-border bg-muted px-1.5 py-0.5 text-center font-mono text-2xs">
                        {key}
                      </kbd>
                    </span>
                  ))}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <p className="p-5 type-body text-muted-foreground">
        Press a sequence one key after the other. Shortcuts wait while you type
        in a field or have a dialog or menu open.
      </p>
    </div>
  )
}

/** `?`: the shortcut sheet, from the right. */
export function ShortcutSheet({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-md"
      >
        <SheetHeader className="border-b border-border p-5 pr-12">
          <SheetTitle>Keyboard shortcuts</SheetTitle>
          <SheetDescription>
            Move around the product without the mouse.
          </SheetDescription>
        </SheetHeader>
        <ShortcutReference />
      </SheetContent>
    </Sheet>
  )
}
