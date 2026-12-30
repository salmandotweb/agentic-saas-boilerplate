import { createHash, createHmac } from "node:crypto"

/**
 * An S3-compatible presigned URL: AWS Signature Version 4 in the query
 * string, computed here. No vendor SDK — one would make its own requests,
 * past `OutboundHttp` (architecture 07) — and no request at all: signing is
 * arithmetic on the secret, so a link is made inside the request's
 * transaction without a call out of the process.
 *
 * Pure: the clock is an argument. `presign.spec.ts` holds it to the example
 * AWS publishes.
 */
export interface PresignInput {
  method: "GET" | "PUT" | "DELETE"
  /** The object's address: origin and path, no query. */
  url: string
  region: string
  accessKeyId: string
  secretAccessKey: string
  now: Date
  expiresSeconds: number
  /**
   * Headers the request must then carry exactly as given: storage refuses
   * one that differs. `host` is always signed.
   */
  headers?: Readonly<Record<string, string>>
  /** Query parameters signed with the rest, `response-content-disposition` say. */
  query?: Readonly<Record<string, string>>
}

/** RFC 3986 encoding, as the signature spells it: only unreserved characters stay. */
function encode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  )
}

function hmac(key: string | Buffer, text: string): Buffer {
  return createHmac("sha256", key).update(text).digest()
}

export function presign(input: PresignInput): string {
  const url = new URL(input.url)
  // 2026-09-21T10:00:00.000Z as 20260921T100000Z, and its day.
  const stamp = input.now.toISOString().replace(/[-:]|\.\d{3}/g, "")
  const day = stamp.substring(0, 8)
  const scope = `${day}/${input.region}/s3/aws4_request`

  const headers: Record<string, string> = { host: url.host }
  for (const [name, value] of Object.entries(input.headers ?? {})) {
    headers[name.toLowerCase()] = value.trim().replace(/\s+/g, " ")
  }
  const signed = Object.keys(headers).sort()

  const query: Record<string, string> = {
    ...input.query,
    "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
    "X-Amz-Credential": `${input.accessKeyId}/${scope}`,
    "X-Amz-Date": stamp,
    "X-Amz-Expires": String(input.expiresSeconds),
    "X-Amz-SignedHeaders": signed.join(";"),
  }
  const canonicalQuery = Object.keys(query)
    .sort()
    .map((name) => `${encode(name)}=${encode(query[name] ?? "")}`)
    .join("&")
  const path = url.pathname
    .split("/")
    .map((segment) => encode(decodeURIComponent(segment)))
    .join("/")

  const request = [
    input.method,
    path,
    canonicalQuery,
    signed.map((name) => `${name}:${headers[name]}\n`).join(""),
    signed.join(";"),
    // The body is not signed: the size and type are, as headers.
    "UNSIGNED-PAYLOAD",
  ].join("\n")
  const toSign = [
    "AWS4-HMAC-SHA256",
    stamp,
    scope,
    createHash("sha256").update(request).digest("hex"),
  ].join("\n")
  const key = [day, input.region, "s3", "aws4_request"].reduce<string | Buffer>(
    (derived, part) => hmac(derived, part),
    `AWS4${input.secretAccessKey}`
  )
  const signature = hmac(key, toSign).toString("hex")
  return `${url.origin}${path}?${canonicalQuery}&X-Amz-Signature=${signature}`
}
