import { Brand } from "@acme/ui/components/brand"
import type { Metadata } from "next"
import Link from "next/link"

import { MARKETING_ROUTES } from "@/lib/routes"

/** Pages that carry a credential or a token are never indexed. */
export const metadata: Metadata = {
  robots: { index: false, follow: false },
}

/**
 * The Authentication pages (ADR-006): no shell, no rail — one centred card
 * column on the hero glow with the wordmark above it. Each page brings its
 * own card; this layout only owns the column and the landmark.
 */
export default function AuthLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <div className="flex min-h-svh flex-col bg-background bg-glow">
      {/* The glow sits at the top of the page, so the column starts inside it
          rather than centring below it on a tall screen. */}
      <main
        id="main"
        className="flex flex-1 flex-col items-center gap-8 px-4 pt-[max(4rem,16svh)] pb-16"
      >
        <Link
          href={MARKETING_ROUTES.home}
          className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Brand size="lg" />
        </Link>
        <div className="w-full max-w-sm">{children}</div>
      </main>
    </div>
  )
}
