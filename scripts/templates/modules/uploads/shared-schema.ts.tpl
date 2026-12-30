import { z } from "zod"

import { idSchema, pageQuerySchema, timestampSchema } from "./common.js"

/**
 * The wire shapes of Uploads, the files a Workspace owns
 * (`docs/modules/uploads.md`), and the two limits every upload is held to.
 * The limits are constants, not configuration (ADR-007): both apps read
 * them here, so the web refuses a file before it asks and the API refuses
 * it again.
 */

/** The largest file one upload may hold: 25 MB, sent in a single request. */
export const UPLOAD_MAX_BYTES = 25 * 1024 * 1024

/**
 * What a file may be. Nothing a browser would run when it is opened from
 * the bucket's own origin: no HTML, no SVG, no script.
 */
export const UPLOAD_CONTENT_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/json",
  "application/zip",
] as const
export type UploadContentType = (typeof UPLOAD_CONTENT_TYPES)[number]

/** True for a name with no path separator and no control character. */
export function isUploadName(name: string): boolean {
  for (const char of name) {
    const code = char.codePointAt(0) ?? 0
    if (char === "/" || char === "\\" || code < 0x20 || code === 0x7f) {
      return false
    }
  }
  return true
}

/**
 * A file's name as its uploader has it: shown and offered back on download,
 * never used as a path, so a separator or a control character is refused
 * rather than cleaned.
 */
export const uploadNameSchema = z
  .string()
  .trim()
  .min(1, "Enter a file name.")
  .max(255, "Use at most 255 characters.")
  .refine(isUploadName, "Use a file name without slashes.")

/**
 * A signed storage link. Longer than `urlSchema` allows: its query carries
 * the signature and, on a download, the file's name.
 */
const signedUrlSchema = z.url()

export const uploadSchema = z.strictObject({
  id: idSchema("upl"),
  workspace_id: idSchema("ws"),
  name: z.string(),
  content_type: z.string(),
  size_bytes: z.int().positive(),
  /** Null until the API has seen the file in storage. */
  confirmed_at: timestampSchema.nullable(),
  /** Null once the creating account is gone. */
  created_by: idSchema("usr").nullable(),
  created_at: timestampSchema,
  updated_at: timestampSchema,
})
export type Upload = z.infer<typeof uploadSchema>

/** `POST /workspaces/:workspaceId/uploads`: what is about to be sent. */
export const createUploadSchema = z.strictObject({
  name: uploadNameSchema,
  content_type: z.enum(
    UPLOAD_CONTENT_TYPES,
    "This type of file can't be uploaded."
  ),
  size_bytes: z
    .int()
    .min(1, "The file is empty.")
    .max(UPLOAD_MAX_BYTES, "The file is larger than 25 MB."),
})
export type CreateUpload = z.infer<typeof createUploadSchema>

/**
 * Where the bytes go: one `PUT` to `url` with exactly these `headers` and
 * the file as its body, before `expires_at`. The URL is signed for this
 * file's size and type, so storage refuses anything else.
 */
export const uploadTargetSchema = z.strictObject({
  method: z.literal("PUT"),
  url: signedUrlSchema,
  headers: z.record(z.string(), z.string()),
  expires_at: timestampSchema,
})
export type UploadTarget = z.infer<typeof uploadTargetSchema>

/** The answer to starting an upload: its record, and where to send it. */
export const startedUploadSchema = z.strictObject({
  upload: uploadSchema,
  target: uploadTargetSchema,
})
export type StartedUpload = z.infer<typeof startedUploadSchema>

/** `GET /uploads/:uploadId/download`: a link that works until `expires_at`. */
export const uploadDownloadSchema = z.strictObject({
  url: signedUrlSchema,
  expires_at: timestampSchema,
})
export type UploadDownload = z.infer<typeof uploadDownloadSchema>

/** `GET /workspaces/:workspaceId/uploads`: newest first, keyset paged. */
export const listUploadsQuerySchema = pageQuerySchema
export type ListUploadsQuery = z.infer<typeof listUploadsQuerySchema>
