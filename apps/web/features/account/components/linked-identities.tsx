"use client"

import type {
  LinkedIdentity,
  OAuthProviderAvailability,
} from "@acme/shared/schemas"
import { Button } from "@acme/ui/components/button"
import {
  DangerConfirm,
  DangerZone,
  DangerZoneRow,
} from "@/components/danger-zone"
import { SettingsSection } from "@/components/settings-section"
import { FormFailure } from "@/features/auth/components/auth-form"
import { problemDetail } from "@/features/auth/problem"
import { useIdentities, useOAuthProviders } from "../hooks/use-access"

/** What `/account/security` read before it painted, when the read worked. */
export type LinkedAccounts = {
  identities: LinkedIdentity[]
  providers: OAuthProviderAvailability[]
}

/**
 * Account → Security's other ways to sign in (scope 01): the accounts linked,
 * and a button for each provider this product offers. With nothing linked
 * and no provider on offer there is nothing to choose, so the section is
 * left out rather than explaining a set-up the reader cannot change.
 */
export function LinkedIdentitiesView({
  identities,
  providers,
  loading = false,
  failure = null,
  unlinking = false,
  unlinkFailure = null,
  onRetry,
  onUnlink,
}: {
  identities: LinkedIdentity[]
  providers: OAuthProviderAvailability[]
  loading?: boolean
  failure?: string | null
  unlinking?: boolean
  unlinkFailure?: string | null
  onRetry: () => void
  onUnlink: (id: string) => Promise<unknown>
}) {
  const offered = providers.filter((provider) => provider.available)
  if (!loading && !failure && identities.length === 0 && offered.length === 0)
    return null
  return (
    <div className="flex flex-col gap-4" aria-busy={loading || unlinking}>
      <SettingsSection
        title="Linked accounts"
        description="Choose another way to sign in."
      >
        <div className="flex flex-col gap-4 py-4">
          <FormFailure failure={failure} />
          {failure ? (
            <Button variant="outline" onClick={onRetry}>
              Try again
            </Button>
          ) : null}
          {loading ? (
            <p role="status" className="type-body text-muted-foreground">
              Loading linked accounts…
            </p>
          ) : null}
          {!loading && !failure && identities.length === 0 ? (
            <p className="type-body text-muted-foreground">
              No accounts linked yet.
            </p>
          ) : null}
          {identities.map((identity) => (
            <div
              key={identity.id}
              className="flex flex-wrap items-center justify-between gap-2"
            >
              <span className="type-body">
                {identity.provider === "github" ? "GitHub" : "Google"}
              </span>
              <span className="type-body break-all text-muted-foreground">
                {identity.email}
              </span>
            </div>
          ))}
          {offered.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {offered.map((provider) => (
                <Button
                  key={provider.provider}
                  role="link"
                  variant="outline"
                  render={<a href={`${provider.url}?intent=link`} />}
                >
                  Link {provider.provider === "github" ? "GitHub" : "Google"}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      </SettingsSection>
      {identities.length ? (
        <DangerZone>
          {identities.map((identity) => (
            <DangerZoneRow
              key={identity.id}
              title={`Unlink ${identity.provider === "github" ? "GitHub" : "Google"}`}
              consequence={
                identity.can_unlink
                  ? "This account will no longer sign you in."
                  : "Keep this account until you add another sign-in method."
              }
              action={
                <DangerConfirm
                  trigger="Unlink…"
                  title="Unlink account?"
                  consequence="This account will no longer sign you in."
                  disabled={!identity.can_unlink}
                  typedName={identity.email ?? identity.provider}
                  confirmLabel="Unlink account"
                  pendingLabel="Unlinking…"
                  pending={unlinking}
                  failure={unlinkFailure}
                  onConfirm={() => onUnlink(identity.id)}
                />
              }
            />
          ))}
        </DangerZone>
      ) : null}
    </div>
  )
}

/**
 * `initial` is the page's server read, or `null` when it failed: the queries
 * then ask again from the browser, and the section says it is loading or
 * what went wrong, as it would have.
 */
export function LinkedIdentities({
  initial,
}: {
  initial: LinkedAccounts | null
}) {
  const { query, unlink } = useIdentities(initial?.identities)
  const providers = useOAuthProviders(initial?.providers)
  return (
    <LinkedIdentitiesView
      identities={query.data ?? []}
      providers={providers.data ?? []}
      loading={query.isPending || providers.isPending}
      failure={
        query.error || providers.error
          ? problemDetail(query.error ?? providers.error)
          : null
      }
      unlinking={unlink.isPending}
      unlinkFailure={unlink.error ? problemDetail(unlink.error) : null}
      onRetry={() => {
        void query.refetch()
        void providers.refetch()
      }}
      onUnlink={(id) => unlink.mutateAsync(id)}
    />
  )
}
