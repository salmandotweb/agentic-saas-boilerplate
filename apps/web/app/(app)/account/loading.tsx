import { AccountPageSkeleton } from "@/features/account/components/account-skeleton"

/** Under the Account layout: the Profile and Preferences cards. */
export default function Loading() {
  return <AccountPageSkeleton page="profile" />
}
