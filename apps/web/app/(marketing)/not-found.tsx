import { MarketingNotFound } from "@/components/marketing-not-found"

/**
 * The 404 of a page in this group that calls `notFound()`, drawn inside the
 * site's layout, which stays mounted. An address that matches no page at all
 * never reaches a layout: `app/not-found.tsx` draws the same 404 with the
 * frame around it.
 */
export default function MarketingNotFoundPage() {
  return <MarketingNotFound />
}
