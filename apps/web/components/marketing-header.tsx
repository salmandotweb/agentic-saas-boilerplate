import { Brand } from "@acme/ui/components/brand"
import { Button, buttonVariants } from "@acme/ui/components/button"
import Link from "next/link"

import { header } from "@/features/marketing/content"
import { MARKETING_ROUTES } from "@/lib/routes"

import { MarketingMenu } from "./marketing-menu"

/**
 * Public site header. Fully static — the marketing group never touches the
 * session, so this stays a Server Component. It links only to public pages
 * and the two that hand out a session.
 */
export function MarketingHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-border/60 bg-background/80 backdrop-blur">
      <div className="mx-auto flex h-16 w-full max-w-7xl items-center gap-3 px-4 sm:gap-6 sm:px-6">
        <Link
          href={MARKETING_ROUTES.home}
          className="rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Brand />
        </Link>

        <nav aria-label="Main" className="hidden flex-1 md:block">
          <ul className="flex items-center gap-1">
            {header.nav.map((item) => (
              <li key={item.href}>
                <Link
                  href={item.href}
                  className="rounded-md px-3 py-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
                >
                  {item.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <div className="flex flex-1 items-center justify-end gap-2 md:flex-none">
          <Link
            href={header.signIn.href}
            className={buttonVariants({
              variant: "ghost",
              size: "sm",
              className: "hidden md:inline-flex",
            })}
          >
            {header.signIn.label}
          </Link>
          {/* Ink `cta` (scope 09): the header stays on screen over the
              hero's `cta-highlight` and the featured plan's `highlight`,
              and a screen holds one highlight at most. */}
          <Button
            variant="cta"
            size="sm"
            render={<Link href={header.signUp.href} />}
          >
            {header.signUp.label}
          </Button>
          <MarketingMenu />
        </div>
      </div>
    </header>
  )
}
