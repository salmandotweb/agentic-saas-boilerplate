import { PageSkeleton } from "@/components/page-skeleton"

/**
 * The header alone: the page reads the onboarding card before it shows and
 * streams its other panels behind skeletons of their own, so this draws
 * nothing a panel could then land above.
 */
export default function Loading() {
  return <PageSkeleton />
}
