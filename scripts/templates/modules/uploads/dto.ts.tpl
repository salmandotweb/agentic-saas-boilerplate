import { ApiProperty } from "@nestjs/swagger"
import type {
  CreateUpload,
  StartedUpload as StartedUploadBody,
  UploadDownload,
} from "@acme/shared/schemas"
import { ID_PREFIXES } from "@acme/shared/types/ids"

import { wireId, wireIdOrNull } from "../../../common/http/wire-id.js"
import type { SignedLink } from "../storage.client.js"
import type {
  StartedUpload,
  StartUploadInput,
  Upload,
} from "../uploads.service.js"

/**
 * The wire shape of `/workspaces/:workspaceId/uploads` and
 * `/uploads/:uploadId`, `uploadSchema` in `@acme/shared/schemas`. The body
 * is `createUploadSchema`, bound by `ZodBodyPipe`; a started upload and a
 * download link are documented from their shared schemas.
 */
export class UploadDto {
  @ApiProperty({ example: "upl_01j9xk3m4np6q7r8s9t0v1w2x3" })
  id!: string

  @ApiProperty({ example: "ws_01j9xk3m4np6q7r8s9t0v1w2x3" })
  workspace_id!: string

  @ApiProperty({ example: "Q3 report.pdf" })
  name!: string

  @ApiProperty({ example: "application/pdf" })
  content_type!: string

  @ApiProperty({ example: 48213, description: "The file's size in bytes." })
  size_bytes!: number

  @ApiProperty({
    nullable: true,
    type: String,
    format: "date-time",
    description: "Null until the file has been seen in storage.",
  })
  confirmed_at!: string | null

  @ApiProperty({
    nullable: true,
    type: String,
    example: "usr_01j9xk3m4np6q7r8s9t0v1w2x3",
    description: "Null once the creating account is gone.",
  })
  created_by!: string | null

  @ApiProperty({ format: "date-time" })
  created_at!: string

  @ApiProperty({ format: "date-time" })
  updated_at!: string
}

export function toUploadDto(upload: Upload): UploadDto {
  return {
    id: wireId(ID_PREFIXES.upload, upload.id),
    workspace_id: wireId(ID_PREFIXES.workspace, upload.workspaceId),
    name: upload.name,
    content_type: upload.contentType,
    size_bytes: upload.sizeBytes,
    confirmed_at: upload.confirmedAt?.toISOString() ?? null,
    created_by: wireIdOrNull(ID_PREFIXES.user, upload.createdBy),
    created_at: upload.createdAt.toISOString(),
    updated_at: upload.updatedAt.toISOString(),
  }
}

/** The `POST` body, as the service's field names. */
export function fromCreateUpload(body: CreateUpload): StartUploadInput {
  return {
    name: body.name,
    contentType: body.content_type,
    sizeBytes: body.size_bytes,
  }
}

/** A started upload: its record, and the one `PUT` that sends its bytes. */
export function toStartedUploadDto(started: StartedUpload): StartedUploadBody {
  return {
    upload: toUploadDto(started.upload),
    target: {
      method: "PUT",
      url: started.target.url,
      headers: started.target.headers,
      expires_at: started.target.expiresAt.toISOString(),
    },
  }
}

export function toUploadDownloadDto(link: SignedLink): UploadDownload {
  return { url: link.url, expires_at: link.expiresAt.toISOString() }
}
