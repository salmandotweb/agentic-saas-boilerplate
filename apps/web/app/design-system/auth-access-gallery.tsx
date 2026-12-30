"use client"

import type {
  LinkedIdentity,
  OAuthProviderAvailability,
  ServiceToken,
} from "@acme/shared/schemas"
import { CopyFieldView } from "@/components/copy-field"
import { LinkedIdentitiesView } from "@/features/account/components/linked-identities"
import { ServiceTokensView } from "@/features/settings/components/service-tokens-settings"
import { OAuthButtonsView } from "@/features/auth/components/oauth-buttons"
import { FormFailure } from "@/features/auth/components/auth-form"
import { GallerySection, Specimen } from "./gallery-kit"

const providers: OAuthProviderAvailability[] = [
  { provider: "github", available: true, url: "#github" },
  { provider: "google", available: true, url: "#google" },
]
const identity: LinkedIdentity = {
  id: "ident_01j9xk3m4np6q7r8s9t0v1w2x3",
  provider: "github",
  email: "ada@example.com",
  created_at: "2026-09-26T00:00:00Z",
  can_unlink: true,
}
const token: ServiceToken = {
  id: "key_01j9xk3m4np6q7r8s9t0v1w2x3",
  name: "Build pipeline",
  scopes: ["projects:read"],
  created_at: "2026-09-26T00:00:00Z",
  expires_at: "2026-10-26T00:00:00Z",
  revoked_at: null,
  last_used_at: null,
}
const done = async () => {}
const noop = () => {}
const tokenActions = {
  workspaceId: "ws_01j9xk3m4np6q7r8s9t0v1w2x3",
  onCreate: noop,
  onRevoke: done,
  onRetry: noop,
  onDismissSecret: noop,
}
const identityActions = { onRetry: noop, onUnlink: done }

export function AuthAccessGallery() {
  return (
    <GallerySection
      id="auth-access"
      title="Account connections"
      description="Sign-in methods and limited access for your tools."
    >
      <Specimen title="Provider sign-in">
        <OAuthButtonsView providers={providers} />
      </Specimen>
      <Specimen title="Linked accounts">
        <LinkedIdentitiesView
          identities={[identity]}
          providers={providers}
          {...identityActions}
        />
      </Specimen>
      <Specimen title="Last sign-in method">
        <LinkedIdentitiesView
          identities={[{ ...identity, can_unlink: false }]}
          providers={providers}
          {...identityActions}
        />
      </Specimen>
      <Specimen title="Accounts loading">
        <LinkedIdentitiesView
          identities={[]}
          providers={[]}
          loading
          {...identityActions}
        />
      </Specimen>
      <Specimen title="Accounts failed">
        <FormFailure failure="The account could not be linked. Try again." />
        <LinkedIdentitiesView
          identities={[identity]}
          providers={providers}
          failure="Accounts could not be loaded."
          unlinkFailure="This account could not be unlinked."
          {...identityActions}
        />
      </Specimen>
      <Specimen title="Service tokens">
        <ServiceTokensView tokens={[token]} canManage {...tokenActions} />
      </Specimen>
      <Specimen title="Tokens empty">
        <ServiceTokensView tokens={[]} canManage {...tokenActions} />
      </Specimen>
      <Specimen title="Tokens loading">
        <ServiceTokensView tokens={[]} canManage loading {...tokenActions} />
      </Specimen>
      <Specimen title="Tokens saving">
        <ServiceTokensView tokens={[]} canManage saving {...tokenActions} />
      </Specimen>
      <Specimen title="Token secret">
        <ServiceTokensView
          tokens={[token]}
          canManage
          secret="acme_tok_example_only_copy_your_own_token"
          {...tokenActions}
        />
      </Specimen>
      <Specimen
        title="Copy field"
        note="CopyField: a value to take elsewhere, and its button"
      >
        <CopyFieldView
          label="Workspace ID"
          value={tokenActions.workspaceId}
          onCopy={noop}
        />
      </Specimen>
      <Specimen title="Copy field, copied" note="For two seconds">
        <CopyFieldView
          label="Workspace ID"
          value={tokenActions.workspaceId}
          status="copied"
          onCopy={noop}
        />
      </Specimen>
      <Specimen
        title="Copy field, blocked"
        note="The browser refused the clipboard"
      >
        <CopyFieldView
          label="Workspace ID"
          value={tokenActions.workspaceId}
          status="failed"
          onCopy={noop}
        />
      </Specimen>
      <Specimen title="Token failed">
        <ServiceTokensView
          tokens={[token]}
          canManage
          failure="Token could not be created."
          revokeFailure="Token could not be revoked."
          {...tokenActions}
        />
      </Specimen>
      <Specimen title="Token access">
        <ServiceTokensView tokens={[]} canManage={false} {...tokenActions} />
      </Specimen>
    </GallerySection>
  )
}
