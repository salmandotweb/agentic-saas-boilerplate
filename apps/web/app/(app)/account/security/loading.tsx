import { AccountPageSkeleton } from "@/features/account/components/account-skeleton"

/** Under the Account layout: the Password and Sessions cards, then the danger zone. */
export default function Loading() {
  return <AccountPageSkeleton page="security" />
}
