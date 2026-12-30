/**
 * Account deletion's pure half (scope 01 § Account settings). The
 * `users` row is kept for good — every audit event's `actor_id` and every
 * invitation's `invited_by` resolves to its `name` for ever — so what
 * deletion does to it is scrub it: no address, no avatar, no password.
 */

/**
 * The address a deleted account's `users.email` becomes. The column is
 * `not null` and unique on `lower(email)`, so the tombstone is unique by the
 * User's own id; `.invalid` is reserved (RFC 2606), so it can never receive
 * mail, and nobody can sign up with it. The real address is free again.
 */
export function tombstoneEmail(userId: string): string {
  return `deleted-${userId.toLowerCase()}@deleted.invalid`
}

/**
 * Why an account that owns Workspaces cannot be deleted yet (`409`), naming
 * each: ownership moves only by a transfer, and a Workspace cannot be left
 * without its `owner` (scope 01; scope 02).
 */
export function ownsWorkspacesDetail(
  owned: readonly { name: string }[]
): string {
  const names = owned.map((workspace) => workspace.name)
  const list =
    names.length <= 1
      ? (names[0] ?? "a workspace")
      : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
  const them = names.length <= 1 ? "it" : "each of them"
  return `You own ${list}. Transfer ${them} to another member or delete ${them} before you delete your account.`
}
