import {
  isUploadName,
  type StartedUpload,
  type Upload,
  UPLOAD_CONTENT_TYPES,
  UPLOAD_MAX_BYTES,
  type UploadContentType,
  type UploadDownload,
  type UploadTarget,
} from "@acme/shared/schemas"
import { formatCount } from "@acme/ui/lib/format"

import { api, apiData, apiPage, type CursorPage } from "@/lib/api"

/**
 * Uploads from the web's side (`docs/modules/uploads.md`): the data layer a
 * screen builds on, with no screen of its own. A file goes up in three
 * steps — `startUpload` asks the API for a signed target, `sendToStorage`
 * sends the bytes straight to the bucket, `confirmUpload` has the API look
 * at what arrived — and `uploadFile` is the three together.
 *
 * Every call to the API goes through `lib/api.ts`. The one request that
 * does not is the `PUT` to storage: its address is the signed link the API
 * answered, it is another origin, and it carries no session.
 */

export const uploadsConfig = {
  /** Sending a file to storage: longer than an API call, never unbounded. */
  sendTimeoutMs: 5 * 60 * 1000,
} as const

const BYTES_PER_MB = 1024 * 1024

/** One file a person picked, as the API needs it described. */
export interface PickedFile {
  name: string
  type: string
  size: number
}

function isUploadContentType(type: string): type is UploadContentType {
  return (UPLOAD_CONTENT_TYPES as readonly string[]).includes(type)
}

/**
 * Why a picked file cannot be uploaded, in words for the person who picked
 * it, or null when it can: the same limits the API holds, checked before a
 * request is spent on them.
 */
export function uploadProblem(file: PickedFile): string | null {
  if (file.size <= 0) return "This file is empty. Choose another file."
  if (file.size > UPLOAD_MAX_BYTES) {
    return `Choose a file up to ${formatCount(UPLOAD_MAX_BYTES / BYTES_PER_MB)} MB.`
  }
  if (!isUploadContentType(file.type)) {
    return "This file type isn't supported. Choose an image, a PDF, or a text, CSV, JSON or ZIP file."
  }
  if (!isUploadName(file.name.trim())) {
    return "Rename this file without slashes, then choose it again."
  }
  return null
}

/** One page of a Workspace's uploads, newest first. */
export function listUploads(
  workspaceId: string,
  init: { cursor?: string | null; limit?: number; signal?: AbortSignal } = {}
): Promise<CursorPage<Upload>> {
  return apiPage<Upload>(
    `/workspaces/${encodeURIComponent(workspaceId)}/uploads`,
    init
  )
}

/** `POST /workspaces/:workspaceId/uploads`: the upload, and where its bytes go. */
export function startUpload(
  workspaceId: string,
  file: PickedFile,
  signal?: AbortSignal
): Promise<StartedUpload> {
  return apiData<StartedUpload>(
    `/workspaces/${encodeURIComponent(workspaceId)}/uploads`,
    {
      method: "POST",
      body: {
        name: file.name.trim(),
        content_type: file.type,
        size_bytes: file.size,
      },
      signal,
    }
  )
}

/** Storage refused the file, or never answered. */
export class StorageSendError extends Error {
  constructor(readonly status: number | null) {
    super("The file could not be sent to storage.")
    this.name = "StorageSendError"
  }
}

/** Aborts when either does; `AbortSignal.any` is missing before Safari 17.4. */
function eitherSignal(first: AbortSignal, second: AbortSignal): AbortSignal {
  if ("any" in AbortSignal) return AbortSignal.any([first, second])
  const either = new AbortController()
  for (const signal of [first, second]) {
    if (signal.aborted) {
      either.abort(signal.reason)
      break
    }
    signal.addEventListener("abort", () => either.abort(signal.reason), {
      once: true,
    })
  }
  return either.signal
}

/**
 * Sends the bytes to the signed target, exactly as it was signed: its
 * method and its headers, no cookie, no API marker.
 */
export async function sendToStorage(
  target: UploadTarget,
  body: Blob,
  signal?: AbortSignal
): Promise<void> {
  const timeout = AbortSignal.timeout(uploadsConfig.sendTimeoutMs)
  let response: Response
  try {
    response = await fetch(target.url, {
      method: target.method,
      headers: target.headers,
      body,
      credentials: "omit",
      signal: signal ? eitherSignal(signal, timeout) : timeout,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new StorageSendError(null)
  }
  if (!response.ok) throw new StorageSendError(response.status)
}

/** `POST /uploads/:uploadId/confirm`: the upload, confirmed. */
export function confirmUpload(
  uploadId: string,
  signal?: AbortSignal
): Promise<Upload> {
  return apiData<Upload>(`/uploads/${encodeURIComponent(uploadId)}/confirm`, {
    method: "POST",
    signal,
  })
}

/**
 * Uploads one file end to end and answers it confirmed. A file that cannot
 * be uploaded never reaches the API: check `uploadProblem` first and show
 * what it says. When sending fails the started upload is deleted, so it
 * stops holding a place in the Workspace's storage.
 */
export async function uploadFile(
  workspaceId: string,
  file: File,
  signal?: AbortSignal
): Promise<Upload> {
  const { upload, target } = await startUpload(workspaceId, file, signal)
  try {
    await sendToStorage(target, file, signal)
  } catch (error) {
    await deleteUpload(upload.id).catch(() => undefined)
    throw error
  }
  return confirmUpload(upload.id, signal)
}

/**
 * `GET /uploads/:uploadId/download`: a link that fetches the file for a
 * few minutes. Ask when the person clicks; never keep one.
 */
export function downloadLink(
  uploadId: string,
  signal?: AbortSignal
): Promise<UploadDownload> {
  return apiData<UploadDownload>(
    `/uploads/${encodeURIComponent(uploadId)}/download`,
    { signal }
  )
}

/** `DELETE /uploads/:uploadId`: the file and its record, for good. */
export function deleteUpload(uploadId: string): Promise<void> {
  return api<void>(`/uploads/${encodeURIComponent(uploadId)}`, {
    method: "DELETE",
  })
}
