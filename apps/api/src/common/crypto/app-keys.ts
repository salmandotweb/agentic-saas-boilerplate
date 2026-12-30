import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto"

/** What one use of the app key signs under: its own HKDF `info`. */
export interface KeyPurpose {
  /** HKDF `info`: the purpose's name and version, `acme:cursor:v1`. */
  info: string
  /** Published on purpose: the stand-in for an unset app key. */
  development: string
}

/**
 * One purpose's HMAC keys, signing key first, derived from
 * `APP_ENCRYPTION_KEY` (`config/env.ts`): HKDF-SHA256 over each entry's 32
 * bytes with the purpose's own `info`, so no two purposes share a key — a
 * list cursor's cannot sign a billing reference, nor the other way round. The
 * first entry's key signs and every entry's verifies, which is what lets the
 * app key rotate: a new first entry, the old one kept while what it signed is
 * still in use. With no app key — outside production only; `env.ts` requires
 * one there — the purpose's published `development` material stands in, so
 * what it signs never leaves a developer's machine.
 */
export function appKeys(
  appEncryptionKey: string | undefined,
  purpose: KeyPurpose
): Buffer[] {
  const materials = appEncryptionKey
    ? appEncryptionKey.split(",").map((entry) => {
        const separator = entry.indexOf(":")
        return Buffer.from(entry.slice(separator + 1).trim(), "base64")
      })
    : [Buffer.from(purpose.development, "utf8")]
  return materials.map((material) =>
    Buffer.from(hkdfSync("sha256", material, Buffer.alloc(0), purpose.info, 32))
  )
}

/** HMAC-SHA256 of `message` under the ring's signing key, its first. */
export function signWithFirst(
  keys: readonly Buffer[],
  message: string
): Buffer {
  const [signing] = keys
  if (!signing) throw new Error("A key ring signs with at least one key")
  return createHmac("sha256", signing).update(message).digest()
}

/**
 * Whether `given` is `message`'s HMAC-SHA256 under any key of the ring,
 * each compared in constant time, so a key rotated out of first place still
 * verifies what it signed for as long as it is listed.
 */
export function verifiedByAny(
  keys: readonly Buffer[],
  message: string,
  given: Buffer
): boolean {
  return keys.some((key) => {
    const expected = createHmac("sha256", key).update(message).digest()
    return given.length === expected.length && timingSafeEqual(given, expected)
  })
}
