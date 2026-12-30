import { PageSkeleton } from "@/components/page-skeleton"

/** `/__kebabs__` while it reads: the header, then cards at the list's size. */
export default function Loading() {
  return <PageSkeleton body="cards" compact />
}
