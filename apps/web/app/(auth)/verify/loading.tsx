import { AuthCardSkeleton } from "@/features/auth/components/auth-card-skeleton"

/** While the session is read: the card the link lands on, with its one action. */
export default function Loading() {
  return <AuthCardSkeleton fields={0} />
}
