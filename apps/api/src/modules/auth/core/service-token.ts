import { randomBytes } from "node:crypto"
import { ID_PREFIXES, idToUuid, uuidToId } from "@acme/shared/types/ids"
import { hashSecret } from "./session-token.js"

export function issueServiceToken(workspaceId: string) {
  const secret = `acme_tok_${uuidToId(workspaceId, ID_PREFIXES.workspace)}.${randomBytes(32).toString("base64url")}`
  return { secret, hash: hashSecret(secret) }
}

export function serviceTokenWorkspace(secret: string): string | null {
  const match =
    /^acme_tok_(ws_[0-7][0-9a-hjkmnp-tv-z]{25})\.([A-Za-z0-9_-]{43})$/.exec(
      secret
    )
  if (!match?.[1]) return null
  try {
    return idToUuid(match[1], ID_PREFIXES.workspace)
  } catch {
    return null
  }
}
