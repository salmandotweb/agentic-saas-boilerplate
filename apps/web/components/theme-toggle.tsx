"use client"

import { Button } from "@acme/ui/components/button"
import { MoonIcon, SunIcon } from "lucide-react"

/**
 * Light/dark switch. The top bar's, fed `useToggleTheme()`, which turns this
 * browser and writes `user_preferences.theme` (scope 08).
 *
 * Which icon shows is decided by CSS from the `dark` class `next-themes` puts
 * on <html>, not by React state. That keeps the server and client markup
 * identical, so there is no mount flag and no hydration gap to paper over.
 */
export function ThemeToggle({
  onToggle,
  className,
}: {
  onToggle: () => void
  className?: string
}) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      className={className}
      aria-label="Toggle theme"
      title="Toggle theme (D)"
      onClick={onToggle}
    >
      <SunIcon aria-hidden className="hidden dark:block" />
      <MoonIcon aria-hidden className="block dark:hidden" />
    </Button>
  )
}
