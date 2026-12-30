import { SUPPORT_EMAIL } from "@acme/shared/constants/app"
import { cn } from "@acme/ui/lib/utils"
import type { ReactNode } from "react"

/**
 * Where "support" goes: a new email to the support address. With a
 * `reference` — the request id or the digest a failure shows — the subject
 * carries it, so the reader has nothing to copy and support has the one
 * thing it can look up.
 */
export function supportHref(reference?: string | null): string {
  return reference
    ? `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Reference ${reference}`)}`
    : `mailto:${SUPPORT_EMAIL}`
}

/**
 * The word "support" (or "Contact us") as the way to reach it, wherever a
 * sentence tells the reader to: a failure's boundary, a setting only support
 * can change. Underlined at rest: inside a sentence, colour alone would not
 * set it apart (SC 1.4.1).
 */
export function SupportLink({
  reference,
  className,
  children = "support",
}: {
  /** The failure's reference, sent as the email's subject. */
  reference?: string | null
  className?: string
  children?: ReactNode
}) {
  return (
    <a
      data-slot="support-link"
      href={supportHref(reference)}
      className={cn("text-primary underline underline-offset-4", className)}
    >
      {children}
    </a>
  )
}
