import { PageSkeleton } from "@/components/page-skeleton"

/** One __human__ while it reads: the header, then the form below it. */
export default function Loading() {
  return <PageSkeleton body="form" />
}
