import { APP_ROUTES } from "@/lib/routes"

/**
 * The shell's `g` chords (scope 08, Keyboard): `g`, then one key within
 * `CHORD_TIMEOUT_MS`, goes to a section. One per sidebar item; a new
 * section that deserves a chord gets its row here, and the palette and the
 * shortcut sheet list it from this table.
 */
export type GoChord = { key: string; label: string; href: string }

export const GO_CHORDS: readonly GoChord[] = [
  { key: "d", label: "Dashboard", href: APP_ROUTES.dashboard },
  { key: "p", label: "Projects", href: APP_ROUTES.projects },
  { key: "a", label: "AI", href: APP_ROUTES.ai },
  { key: "c", label: "Chat", href: APP_ROUTES.chat },
  { key: "s", label: "Settings", href: APP_ROUTES.settings },
]

/** How long `g` waits for its second key. */
export const CHORD_TIMEOUT_MS = 1000
