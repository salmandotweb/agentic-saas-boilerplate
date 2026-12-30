import { Injectable } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { ID_PREFIXES, idToUuid, isId } from "@acme/shared/types/ids"

import {
  appKeys,
  type KeyPurpose,
  signWithFirst,
  verifiedByAny,
} from "../../common/crypto/app-keys.js"
import type { Env } from "../../config/env.js"

/** Billing's own keys, derived from the app key: never a cursor's. */
export const WORKSPACE_REFERENCE_KEYS: KeyPurpose = {
  info: "acme:billing-workspace:v1",
  development: "acme-development-billing-key",
}

/** A signature as `workspace_sig` carries it: HMAC-SHA256, base64url. */
const SIGNATURE = /^[A-Za-z0-9_-]{43}$/

/**
 * What a checkout's metadata carries to name its Workspace (architecture 11,
 * § Finding the Workspace): the `ws_` id and `workspace_sig`, an HMAC of it
 * under a key only this deployment holds. The provider copies both onto the
 * subscription the checkout makes, and returns them with it.
 */
export interface WorkspaceReference {
  workspace_id: string
  workspace_sig: string
}

/**
 * Signs a checkout's Workspace reference, and reads one back. A
 * `workspace_id` alone names nothing: anyone who pays can put one in a
 * subscription's metadata — the provider's static payment links take it from
 * their query string — so only a reference this deployment signed, at a
 * checkout the Workspace's owner started, names a Workspace. The HMAC is
 * under the app key's billing purpose (`WORKSPACE_REFERENCE_KEYS`): the first
 * key signs, and every listed key verifies, so the app key can rotate under
 * subscriptions that renew for years.
 */
@Injectable()
export class WorkspaceReferences {
  private readonly keys: Buffer[]

  constructor(config: ConfigService<Env, true>) {
    this.keys = appKeys(
      config.get("APP_ENCRYPTION_KEY", { infer: true }),
      WORKSPACE_REFERENCE_KEYS
    )
  }

  /** The reference a checkout for `workspaceId` (a `ws_` id) carries. */
  sign(workspaceId: string): WorkspaceReference {
    return {
      workspace_id: workspaceId,
      workspace_sig: signWithFirst(this.keys, workspaceId).toString(
        "base64url"
      ),
    }
  }

  /**
   * The Workspace (its UUID) a `workspace_id` and `workspace_sig` from
   * metadata name, when the signature is one this deployment made for that
   * id, compared in constant time; null for anything else — unsigned,
   * forged, signed for another Workspace or malformed — which names no
   * Workspace at all.
   */
  resolve(workspaceId: unknown, signature: unknown): string | null {
    if (
      typeof workspaceId !== "string" ||
      !isId(workspaceId, ID_PREFIXES.workspace) ||
      typeof signature !== "string" ||
      !SIGNATURE.test(signature)
    ) {
      return null
    }
    return verifiedByAny(
      this.keys,
      workspaceId,
      Buffer.from(signature, "base64url")
    )
      ? idToUuid(workspaceId, ID_PREFIXES.workspace)
      : null
  }
}
