"use client"

import type { OAuthProviderAvailability } from "@acme/shared/schemas"
import { Button } from "@acme/ui/components/button"
import { useOAuthProviders } from "@/features/account/hooks/use-access"

/** The providers a card draws a button for: the ones the API has set up. */
export function offeredProviders(
  providers: readonly OAuthProviderAvailability[]
): OAuthProviderAvailability[] {
  return providers.filter((provider) => provider.available)
}

export function OAuthButtonsView({
  providers,
  next,
}: {
  providers: OAuthProviderAvailability[]
  next?: string | null
}) {
  const available = offeredProviders(providers)
  if (!available.length) return null
  return (
    <div className="flex flex-col gap-2">
      {available.map((provider) => (
        <Button
          key={provider.provider}
          role="link"
          variant="outline"
          render={
            <a
              href={`${provider.url}${next ? `?next=${encodeURIComponent(next)}` : ""}`}
            />
          }
        >
          Continue with {provider.provider === "github" ? "GitHub" : "Google"}
        </Button>
      ))}
      <p className="text-center type-label text-muted-foreground">
        Or use your email
      </p>
    </div>
  )
}

export function OAuthButtons({ next }: { next?: string | null }) {
  const providers = useOAuthProviders()
  return <OAuthButtonsView providers={providers.data ?? []} next={next} />
}

/**
 * Whether `OAuthButtons` has a button on the card. It reads the same query,
 * so the answer and the buttons arrive together.
 */
export function useOffersProvider(): boolean {
  const providers = useOAuthProviders()
  return offeredProviders(providers.data ?? []).length > 0
}
