import type { Metadata, Viewport } from "next"

import "@acme/ui/globals.css"
import { Toaster } from "@acme/ui/components/sonner"
import { cn } from "@acme/ui/lib/utils"

import { APP_TAGLINE } from "@acme/shared/constants/app"

import { env } from "@/lib/env"

import { fontMono, fontSans } from "./fonts"
import { Providers } from "./providers"

export const metadata: Metadata = {
  metadataBase: new URL(env.NEXT_PUBLIC_SITE_URL),
  title: { default: "Acme", template: "%s · Acme" },
  applicationName: "Acme",
  description: APP_TAGLINE,
  openGraph: { siteName: "Acme", type: "website" },
  twitter: { card: "summary_large_image" },
}

// No `themeColor`: it can only be a literal colour, and every colour in this
// app comes from the tokens in packages/ui. `colorScheme` tells the browser
// which mode we paint in, which is what it needs for its own chrome.
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "light dark",
}

/**
 * A Server Component, and it stays one: fonts, metadata and the provider tree,
 * nothing else. Route groups own their own shells.
 */
export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    // next-themes writes `class="dark"` here before paint; without
    // `suppressHydrationWarning` React reports that as a mismatch.
    <html
      lang="en"
      suppressHydrationWarning
      className={cn(
        "font-sans antialiased",
        fontSans.variable,
        fontMono.variable
      )}
    >
      {/* Browser extensions write attributes onto <body> before React loads
          (a colour picker's `cz-shortcut-listen`, a password manager's
          markers); this one level is theirs, so it is no mismatch of ours. */}
      <body suppressHydrationWarning>
        <Providers>
          {children}
          <Toaster />
        </Providers>
      </body>
    </html>
  )
}
