import { Injectable } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import {
  OutboundHttp,
  OutboundHttpError,
  type OutboundResponse,
} from "../../common/http/outbound-http.js"
import { Problems } from "../../common/problems/problem.exception.js"
import type { Env } from "../../config/env.js"
import { contentDisposition } from "./core/object-key.js"
import { presign } from "./core/presign.js"
import { uploadsConfig } from "./uploads.config.js"

/** What a deployment with no `STORAGE_*` says to anything that needs the bucket. */
export function storageNotSetUp() {
  return Problems.providerUnavailable(
    "File storage isn't set up on this deployment."
  )
}

/** Storage did not answer, or answered with something that is not an object. */
export class StorageError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = "StorageError"
  }
}

/** A signed link, and the moment it stops working. */
export interface SignedLink {
  url: string
  expiresAt: Date
}

interface StorageSettings {
  endpoint: string
  region: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
}

/**
 * The object's size from a one-byte ranged read: `Content-Range: bytes
 * 0-0/<size>` on a `206`, or `Content-Length` when storage ignored the
 * range and sent the whole object. Null when neither says.
 */
export function sizeFrom(
  response: Pick<OutboundResponse, "status" | "headers">
): number | null {
  const header = (name: string): string | undefined => {
    const value = response.headers[name]
    return Array.isArray(value) ? value[0] : value
  }
  const total =
    response.status === 206
      ? /^bytes \d+-\d+\/(\d+)$/.exec(header("content-range") ?? "")?.[1]
      : header("content-length")
  if (total === undefined || !/^\d+$/.test(total)) return null
  const size = Number(total)
  return Number.isSafeInteger(size) ? size : null
}

/**
 * An S3-compatible bucket — AWS S3, Cloudflare R2, Backblaze B2, MinIO —
 * addressed path-style, `<endpoint>/<bucket>/<key>`. Two kinds of work:
 *
 * - **Links** (`putTarget`, `getLink`) are signed here and handed to the
 *   browser, which sends and fetches the bytes itself: the file never
 *   passes through the API. Signing makes no request, so it is safe inside
 *   the request's transaction.
 * - **Calls** (`sizeOf`, `remove`) are the API's own, through `OutboundHttp`
 *   — the one way out of the process (architecture 07) — on a link it signs
 *   for itself. `OutboundHttp` refuses inside a tenant scope, so
 *   `UploadsService` makes them once its transaction has committed.
 *
 * No vendor SDK: one would make its own requests. Every method reads the
 * five `STORAGE_*` variables when it is called and answers
 * `storageNotSetUp()` without them.
 */
@Injectable()
export class StorageClient {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly http: OutboundHttp
  ) {}

  /** All five are set; `env.ts` refuses to boot on some but not all. */
  configured(): boolean {
    return this.read() !== null
  }

  /**
   * Where a browser sends the file: a `PUT` signed for exactly this size
   * and type, so storage refuses a body that is longer, shorter or
   * something else. The caller sends `headers` as given; the browser adds
   * the length itself.
   */
  putTarget(
    key: string,
    file: { contentType: string; sizeBytes: number },
    now: Date = new Date()
  ): SignedLink & { headers: Record<string, string> } {
    const settings = this.settings()
    return {
      url: presign({
        ...this.signing(settings, key, now),
        method: "PUT",
        expiresSeconds: uploadsConfig.putExpiresSeconds,
        headers: {
          "content-type": file.contentType,
          "content-length": String(file.sizeBytes),
        },
      }),
      headers: { "Content-Type": file.contentType },
      expiresAt: new Date(
        now.getTime() + uploadsConfig.putExpiresSeconds * 1000
      ),
    }
  }

  /**
   * Where a browser fetches the file from, for a few minutes. Storage
   * answers with the type the file was declared as and `attachment`, so it
   * is saved, never rendered on the bucket's origin.
   */
  getLink(
    key: string,
    file: { name: string; contentType: string },
    now: Date = new Date()
  ): SignedLink {
    const settings = this.settings()
    return {
      url: presign({
        ...this.signing(settings, key, now),
        method: "GET",
        expiresSeconds: uploadsConfig.getExpiresSeconds,
        query: {
          "response-content-disposition": contentDisposition(file.name),
          "response-content-type": file.contentType,
        },
      }),
      expiresAt: new Date(
        now.getTime() + uploadsConfig.getExpiresSeconds * 1000
      ),
    }
  }

  /**
   * The size of the object at `key`, or null when storage holds none: one
   * byte of it is read (`Range: bytes=0-0`), which every S3-compatible
   * store answers with the whole size. Never inside a tenant scope.
   */
  async sizeOf(key: string): Promise<number | null> {
    const settings = this.settings()
    let response: OutboundResponse
    try {
      response = await this.http.request(
        presign({
          ...this.signing(settings, key, new Date()),
          method: "GET",
          expiresSeconds: 60,
        }),
        {
          method: "GET",
          headers: { range: "bytes=0-0" },
          timeoutMs: uploadsConfig.storageTimeoutMs,
        }
      )
    } catch (error) {
      if (error instanceof OutboundHttpError && error.status === 404) {
        return null
      }
      throw new StorageError("Storage did not answer for the object.", {
        cause: error,
      })
    }
    const size = sizeFrom(response)
    if (size === null) {
      throw new StorageError("Storage answered without the object's size.")
    }
    return size
  }

  /**
   * Removes the object at `key`. Storage answers the same whether or not it
   * was there, so removing twice is safe. Never inside a tenant scope.
   */
  async remove(key: string): Promise<void> {
    const settings = this.settings()
    try {
      await this.http.request(
        presign({
          ...this.signing(settings, key, new Date()),
          method: "DELETE",
          expiresSeconds: 60,
        }),
        { method: "DELETE", timeoutMs: uploadsConfig.storageTimeoutMs }
      )
    } catch (error) {
      if (error instanceof OutboundHttpError && error.status === 404) return
      throw new StorageError("Storage did not remove the object.", {
        cause: error,
      })
    }
  }

  private signing(settings: StorageSettings, key: string, now: Date) {
    return {
      url: `${settings.endpoint.replace(/\/+$/, "")}/${settings.bucket}/${key}`,
      region: settings.region,
      accessKeyId: settings.accessKeyId,
      secretAccessKey: settings.secretAccessKey,
      now,
    }
  }

  private settings(): StorageSettings {
    const settings = this.read()
    if (!settings) throw storageNotSetUp()
    return settings
  }

  private read(): StorageSettings | null {
    const endpoint = this.config.get("STORAGE_ENDPOINT", { infer: true })
    const region = this.config.get("STORAGE_REGION", { infer: true })
    const bucket = this.config.get("STORAGE_BUCKET", { infer: true })
    const accessKeyId = this.config.get("STORAGE_ACCESS_KEY_ID", {
      infer: true,
    })
    const secretAccessKey = this.config.get("STORAGE_SECRET_ACCESS_KEY", {
      infer: true,
    })
    if (!endpoint || !region || !bucket || !accessKeyId || !secretAccessKey) {
      return null
    }
    return { endpoint, region, bucket, accessKeyId, secretAccessKey }
  }
}
