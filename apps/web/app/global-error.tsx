"use client"

import "@acme/ui/globals.css"
import { APP_NAME } from "@acme/shared/constants/app"
import { cn } from "@acme/ui/lib/utils"

import { RootError } from "@/components/root-error"
import { useStoredDarkTheme } from "@/hooks/use-stored-theme"

import { fontMono, fontSans } from "./fonts"

/**
 * The boundary above the root layout: a failure in the layout itself or in
 * the providers it mounts, which `app/error.tsx` sits inside and so cannot
 * catch. Without this file Next shows its own unstyled page.
 *
 * It replaces the whole document, so nothing the layout does can be assumed
 * to have run: it brings its own `<html>` and `<body>`, the stylesheet, the
 * fonts and the theme. The panel is `RootError`, the one `app/error.tsx`
 * draws, with the same reference and the same retry. An error boundary is a
 * Client Component and exports no `metadata`, so the tab's title is the
 * `<title>` React hoists.
 */
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string }
  retry: () => void
}) {
  const dark = useStoredDarkTheme()
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={cn(
        "font-sans antialiased",
        fontSans.variable,
        fontMono.variable,
        dark && "dark"
      )}
    >
      <body suppressHydrationWarning>
        <title>{`Something broke · ${APP_NAME}`}</title>
        <RootError error={error} retry={retry} />
      </body>
    </html>
  )
}
