/**
 * The invitation landing's one judgement the browser makes for itself.
 *
 * `GET /invitations/:token` never returns the invited address, only its mask
 * (`a•••@example.com`: the first character and the domain), so the page
 * compares what it can see. A false match costs nothing — the account presses
 * Accept and the API refuses it with `403` — while a mismatch is certain, and
 * the page says so before anyone presses anything (scope 08's inventory).
 */
export function mayBeInvitedAddress(email: string, masked: string): boolean {
  const [maskedLocal, maskedDomain] = splitAddress(masked.toLowerCase())
  const [local, domain] = splitAddress(email.trim().toLowerCase())
  if (maskedDomain === null || domain === null) return false
  const head = maskedLocal.slice(0, 1)
  return domain === maskedDomain && (head === "•" || local.startsWith(head))
}

function splitAddress(address: string): [string, string | null] {
  const at = address.lastIndexOf("@")
  return at === -1
    ? [address, null]
    : [address.slice(0, at), address.slice(at + 1)]
}
