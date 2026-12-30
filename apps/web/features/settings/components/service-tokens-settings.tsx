"use client"

import {
  SERVICE_TOKEN_EXPIRY_DAYS,
  SERVICE_TOKEN_SCOPE,
  type ServiceTokenScope,
} from "@acme/shared/constants"
import {
  createServiceTokenSchema,
  type CreateServiceToken,
  type ServiceToken,
} from "@acme/shared/schemas"
import { Button } from "@acme/ui/components/button"
import { Checkbox } from "@acme/ui/components/checkbox"
import { Input } from "@acme/ui/components/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@acme/ui/components/select"
import { useId, useState } from "react"
import { CopyField } from "@/components/copy-field"
import {
  DangerConfirm,
  DangerZone,
  DangerZoneRow,
} from "@/components/danger-zone"
import { SettingsField, SettingsSection } from "@/components/settings-section"
import { Timestamp } from "@/components/timestamp"
import { FormFailure } from "@/features/auth/components/auth-form"
import { problemDetail } from "@/features/auth/problem"
import { useServiceTokens } from "../hooks/use-service-tokens"

const SCOPE_LABEL: Record<ServiceTokenScope, string> = {
  "projects:read": "Read projects",
  "projects:write": "Create and edit projects",
}

export function ServiceTokensView({
  workspaceId,
  tokens,
  canManage,
  loading = false,
  saving = false,
  failure = null,
  revokeFailure = null,
  revoking = false,
  secret = null,
  onCreate,
  onRevoke,
  onRetry,
  onDismissSecret,
}: {
  /** The Workspace's `ws_` id: a request with the token is addressed to it. */
  workspaceId: string
  tokens: ServiceToken[]
  canManage: boolean
  loading?: boolean
  saving?: boolean
  failure?: string | null
  revokeFailure?: string | null
  revoking?: boolean
  secret?: string | null
  onCreate: (values: CreateServiceToken) => void
  onRevoke: (id: string) => Promise<unknown>
  onRetry: () => void
  onDismissSecret: () => void
}) {
  const id = useId()
  const [name, setName] = useState("")
  const [scopes, setScopes] = useState<ServiceTokenScope[]>(["projects:read"])
  const [days, setDays] = useState<CreateServiceToken["expires_in_days"]>(30)
  const [validation, setValidation] = useState<string | null>(null)
  return (
    <div
      className="flex flex-col gap-4"
      aria-busy={loading || saving || revoking}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          const parsed = createServiceTokenSchema.safeParse({
            name,
            scopes,
            expires_in_days: days,
          })
          setValidation(
            parsed.success
              ? null
              : (parsed.error.issues[0]?.message ?? "Check the token settings.")
          )
          if (parsed.success) onCreate(parsed.data)
        }}
      >
        <SettingsSection
          title="Service tokens"
          description="Connect your tools with limited access."
          footer={
            canManage ? (
              <Button type="submit" disabled={saving || Boolean(secret)}>
                {saving ? "Creating…" : "Create token"}
              </Button>
            ) : undefined
          }
        >
          <div className="py-4">
            <p className="type-body text-muted-foreground">
              Tokens act only on projects.
            </p>
            <FormFailure failure={failure ?? validation} />
            {failure ? (
              <Button type="button" variant="outline" onClick={onRetry}>
                Try again
              </Button>
            ) : null}
          </div>
          {canManage ? (
            <>
              <SettingsField label="Name" htmlFor={`${id}-name`}>
                <Input
                  id={`${id}-name`}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={120}
                  placeholder="Build pipeline"
                  disabled={saving}
                />
              </SettingsField>
              <SettingsField label="Permissions">
                <fieldset
                  className="flex flex-col gap-3"
                  aria-label="Token permissions"
                >
                  {SERVICE_TOKEN_SCOPE.map((scope) => (
                    <label
                      key={scope}
                      className="flex items-center gap-2 type-body"
                    >
                      <Checkbox
                        checked={scopes.includes(scope)}
                        disabled={saving}
                        onCheckedChange={(checked) =>
                          setScopes((current) =>
                            checked
                              ? [...current, scope]
                              : current.filter((value) => value !== scope)
                          )
                        }
                      />
                      {SCOPE_LABEL[scope]}
                    </label>
                  ))}
                </fieldset>
              </SettingsField>
              <SettingsField label="Expires after" htmlFor={`${id}-expiry`}>
                <Select
                  value={days}
                  onValueChange={(value) => {
                    if (value !== null) setDays(value)
                  }}
                  items={SERVICE_TOKEN_EXPIRY_DAYS.map((value) => ({
                    value,
                    label: `${value} days`,
                  }))}
                >
                  <SelectTrigger id={`${id}-expiry`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SERVICE_TOKEN_EXPIRY_DAYS.map((value) => (
                      <SelectItem key={value} value={value}>
                        {value} days
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </SettingsField>
            </>
          ) : (
            <p className="pb-4 type-body text-muted-foreground">
              An admin can manage service tokens.
            </p>
          )}
          {secret ? (
            <div className="flex flex-col gap-3 border-t border-border py-4">
              <p role="status" className="type-body">
                Save this token. It is shown only once.
              </p>
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={`${id}-secret`}
                  className="type-label text-muted-foreground"
                >
                  New service token
                </label>
                <CopyField
                  id={`${id}-secret`}
                  label="New service token"
                  value={secret}
                />
              </div>
              {/* A request needs both, and this is the moment both are
                  pasted somewhere. */}
              <div className="flex flex-col gap-1.5">
                <label
                  htmlFor={`${id}-workspace`}
                  className="type-label text-muted-foreground"
                >
                  Workspace ID
                </label>
                <CopyField
                  id={`${id}-workspace`}
                  label="Workspace ID"
                  value={workspaceId}
                />
                <p className="text-xs text-muted-foreground">
                  API requests need this ID as well as the token.
                </p>
              </div>
              <Button type="button" variant="outline" onClick={onDismissSecret}>
                I saved my token
              </Button>
            </div>
          ) : null}
          {loading ? (
            <p role="status" className="pb-4 type-body text-muted-foreground">
              Loading service tokens…
            </p>
          ) : null}
          {canManage && !loading && !failure && tokens.length === 0 ? (
            <p className="pb-4 type-body text-muted-foreground">
              No service tokens yet.
            </p>
          ) : null}
          {tokens.map((token) => (
            <div
              key={token.id}
              className="flex flex-col gap-2 border-t border-border py-4"
            >
              <p className="type-body break-words">{token.name}</p>
              <div className="flex flex-wrap gap-x-4 gap-y-2 type-label text-muted-foreground">
                {token.scopes.map((scope) => (
                  <span key={scope}>{SCOPE_LABEL[scope]}</span>
                ))}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-2 type-body text-muted-foreground">
                <span>
                  Expires <Timestamp iso={token.expires_at} />
                </span>
                <span>
                  {token.last_used_at ? (
                    <>
                      Last used <Timestamp iso={token.last_used_at} />
                    </>
                  ) : (
                    "Never used"
                  )}
                </span>
                {token.revoked_at ? <span>Revoked</span> : null}
              </div>
            </div>
          ))}
        </SettingsSection>
      </form>
      {canManage && tokens.some((token) => !token.revoked_at) ? (
        <DangerZone>
          {tokens
            .filter((token) => !token.revoked_at)
            .map((token) => (
              <DangerZoneRow
                key={token.id}
                title={token.name}
                consequence="Revoking this token immediately stops its access."
                action={
                  <DangerConfirm
                    trigger="Revoke…"
                    title="Revoke token?"
                    consequence="Tools using this token will lose access."
                    typedName={token.name}
                    confirmLabel="Revoke token"
                    pendingLabel="Revoking…"
                    pending={revoking}
                    failure={revokeFailure}
                    onConfirm={() => onRevoke(token.id)}
                  />
                }
              />
            ))}
        </DangerZone>
      ) : null}
    </div>
  )
}

export function ServiceTokensSettings({
  workspaceId,
  canManage,
}: {
  workspaceId: string
  canManage: boolean
}) {
  return (
    <WorkspaceServiceTokens
      key={workspaceId}
      workspaceId={workspaceId}
      canManage={canManage}
    />
  )
}

function WorkspaceServiceTokens({
  workspaceId,
  canManage,
}: {
  workspaceId: string
  canManage: boolean
}) {
  const { query, create, revoke } = useServiceTokens(workspaceId, canManage)
  const [secret, setSecret] = useState<string | null>(null)
  return (
    <ServiceTokensView
      workspaceId={workspaceId}
      tokens={query.data?.data ?? []}
      canManage={canManage}
      loading={canManage && query.isPending}
      saving={create.isPending}
      failure={
        query.error || create.error
          ? problemDetail(query.error ?? create.error)
          : query.data?.complete === false
            ? "Some tokens could not be loaded. Try again."
            : null
      }
      revokeFailure={revoke.error ? problemDetail(revoke.error) : null}
      revoking={revoke.isPending}
      secret={secret}
      onCreate={(values) =>
        create.mutate(values, {
          onSuccess: (created) => {
            setSecret(created.token)
            create.reset()
          },
        })
      }
      onRevoke={(id) => revoke.mutateAsync(id)}
      onRetry={() => {
        create.reset()
        void query.refetch()
      }}
      onDismissSecret={() => setSecret(null)}
    />
  )
}
