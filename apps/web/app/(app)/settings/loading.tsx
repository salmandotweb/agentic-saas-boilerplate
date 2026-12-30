import { PageSkeleton } from "@/components/page-skeleton"

/** Under the Settings layout, whose header and tabs are already on screen. */
export default function Loading() {
  return <PageSkeleton body="settings" header={false} />
}
