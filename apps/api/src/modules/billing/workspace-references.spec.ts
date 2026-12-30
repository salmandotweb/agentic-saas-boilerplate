import { randomBytes } from "node:crypto"

import type { ConfigService } from "@nestjs/config"
import { ID_PREFIXES, idToUuid } from "@acme/shared/types/ids"

import { signWithFirst } from "../../common/crypto/app-keys.js"
import { cursorKeys } from "../../common/http/cursor.js"
import type { Env } from "../../config/env.js"
import { WorkspaceReferences } from "./workspace-references.js"

/**
 * A checkout's Workspace reference (architecture 11, § Finding the
 * Workspace): the `ws_` id and an HMAC of it under the app key's billing
 * purpose. Only a reference this deployment signed names a Workspace: an
 * unsigned id — which anyone who pays can put in a subscription's metadata —
 * a forged one, or one signed for another Workspace names none.
 */

const ADA = "ws_01j9xk3m4np6q7r8s9t0v1w2x3"
const GRACE = "ws_01j9xk3m4np6q7r8s9t0v1w2x4"

function appKey(id: string): string {
  return `${id}:${randomBytes(32).toString("base64")}`
}

function references(key: string | undefined): WorkspaceReferences {
  return new WorkspaceReferences({
    get: () => key,
  } as unknown as ConfigService<Env, true>)
}

describe("WorkspaceReferences", () => {
  const key = appKey("k1")
  const refs = references(key)

  it("signs a Workspace's reference, and resolves it to that Workspace", () => {
    const reference = refs.sign(ADA)
    expect(reference.workspace_id).toBe(ADA)
    expect(reference.workspace_sig).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(refs.resolve(reference.workspace_id, reference.workspace_sig)).toBe(
      idToUuid(ADA, ID_PREFIXES.workspace)
    )
  })

  it("resolves no unsigned, forged or borrowed reference", () => {
    const signed = refs.sign(ADA).workspace_sig
    expect(refs.resolve(ADA, undefined)).toBeNull()
    expect(refs.resolve(ADA, "")).toBeNull()
    expect(refs.resolve(ADA, "A".repeat(43))).toBeNull()
    // Another Workspace's signature does not stretch to this one.
    expect(refs.resolve(GRACE, signed)).toBeNull()
    // Nor does another deployment's, or another purpose's of this one's key.
    expect(
      refs.resolve(ADA, references(appKey("k1")).sign(ADA).workspace_sig)
    ).toBeNull()
    expect(
      refs.resolve(
        ADA,
        signWithFirst(cursorKeys(key), ADA).toString("base64url")
      )
    ).toBeNull()
  })

  it("names nothing with an id that is not a Workspace's, or a signature it cannot read", () => {
    const signature = refs.sign(ADA).workspace_sig
    for (const id of [
      42,
      null,
      "",
      "proj_01j9xk3m4np6q7r8s9t0v1w2x3",
      "01j9xk3m4np6q7r8s9t0v1w2x3",
    ]) {
      expect(refs.resolve(id, signature), String(id)).toBeNull()
    }
    for (const bad of [42, `${signature}=`, `${signature.slice(0, 42)}+`]) {
      expect(refs.resolve(ADA, bad), String(bad)).toBeNull()
    }
  })

  it("still resolves what an old key signed while it is listed, and stops once it is gone", () => {
    const old = appKey("old")
    const next = appKey("new")
    const signedBefore = references(old).sign(ADA).workspace_sig
    expect(references(`${next},${old}`).resolve(ADA, signedBefore)).toBe(
      idToUuid(ADA, ID_PREFIXES.workspace)
    )
    // The new key signs from now on.
    expect(references(`${next},${old}`).sign(ADA).workspace_sig).toBe(
      references(next).sign(ADA).workspace_sig
    )
    expect(references(next).resolve(ADA, signedBefore)).toBeNull()
  })

  it("signs with the published development key when no app key is set", () => {
    const reference = references(undefined).sign(ADA)
    expect(
      references(undefined).resolve(ADA, reference.workspace_sig)
    ).not.toBeNull()
    expect(refs.resolve(ADA, reference.workspace_sig)).toBeNull()
  })
})
