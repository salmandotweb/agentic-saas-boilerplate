import { cn } from "@acme/ui/lib/utils"
import Link from "next/link"
import type { ComponentProps } from "react"

/** The docs' link style, the same as a markdown link's in `mdx-components.tsx`. */
export const DOCS_LINK_CLASS =
  "rounded-sm text-primary underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring"

/**
 * A link in a guide to a page named by a route constant:
 * `<DocLink href={AUTH_ROUTES.signUp}>Sign up</DocLink>`. A markdown link can
 * hold only a literal path, and a literal `<a>` in MDX skips the
 * `mdx-components.tsx` map, so it would render unstyled and reload the page.
 */
export function DocLink({ className, ...props }: ComponentProps<typeof Link>) {
  return <Link className={cn(DOCS_LINK_CLASS, className)} {...props} />
}
