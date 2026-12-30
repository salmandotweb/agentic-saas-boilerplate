import { describe, expect, it } from "vitest"

import { DEFAULT_PAGE_SIZE } from "../constants/app.js"
import { newId } from "../types/ids.js"
import {
  createUploadSchema,
  listUploadsQuerySchema,
  startedUploadSchema,
  UPLOAD_CONTENT_TYPES,
  UPLOAD_MAX_BYTES,
  uploadDownloadSchema,
  uploadNameSchema,
  uploadSchema,
} from "./upload.js"

const SAMPLE = {
  id: newId("upl"),
  workspace_id: newId("ws"),
  name: "Q3 report.pdf",
  content_type: "application/pdf",
  size_bytes: 48_213,
  confirmed_at: null,
  created_by: newId("usr"),
  created_at: "2026-09-21T10:00:00.000Z",
  updated_at: "2026-09-21T10:00:00.000Z",
} as const

const BODY = {
  name: "Q3 report.pdf",
  content_type: "application/pdf",
  size_bytes: 48_213,
} as const

describe("uploadSchema", () => {
  it("reads one as the API returns it, waiting and confirmed", () => {
    expect(uploadSchema.parse(SAMPLE)).toEqual(SAMPLE)
    const confirmed = { ...SAMPLE, confirmed_at: "2026-09-21T10:00:05.000Z" }
    expect(uploadSchema.parse(confirmed)).toEqual(confirmed)
  })

  it("reads one whose creator is gone", () => {
    const orphaned = { ...SAMPLE, created_by: null }
    expect(uploadSchema.parse(orphaned)).toEqual(orphaned)
  })

  it("refuses an id of another prefix and a key it does not know", () => {
    expect(uploadSchema.safeParse({ ...SAMPLE, id: newId("ws") }).success).toBe(
      false
    )
    expect(uploadSchema.safeParse({ ...SAMPLE, extra: 1 }).success).toBe(false)
  })
})

describe("createUploadSchema", () => {
  it("takes a name, a type and a size, and nothing else", () => {
    expect(createUploadSchema.parse(BODY)).toEqual(BODY)
    expect(
      createUploadSchema.safeParse({ ...BODY, workspace_id: SAMPLE.workspace_id })
        .success
    ).toBe(false)
  })

  it("takes every type on the list and refuses one off it", () => {
    for (const content_type of UPLOAD_CONTENT_TYPES) {
      expect(createUploadSchema.safeParse({ ...BODY, content_type }).success).toBe(
        true
      )
    }
    for (const content_type of ["text/html", "image/svg+xml", ""]) {
      expect(createUploadSchema.safeParse({ ...BODY, content_type }).success).toBe(
        false
      )
    }
  })

  it("holds the size to one byte at least and the limit at most", () => {
    const sized = (size_bytes: number) =>
      createUploadSchema.safeParse({ ...BODY, size_bytes }).success
    expect(sized(1)).toBe(true)
    expect(sized(UPLOAD_MAX_BYTES)).toBe(true)
    expect(sized(0)).toBe(false)
    expect(sized(UPLOAD_MAX_BYTES + 1)).toBe(false)
    expect(sized(1.5)).toBe(false)
  })
})

describe("uploadNameSchema", () => {
  it("trims a name and keeps what a file is called", () => {
    expect(uploadNameSchema.parse("  Q3 report (final).pdf ")).toBe(
      "Q3 report (final).pdf"
    )
    expect(uploadNameSchema.parse("résumé – 履歴書.pdf")).toBe(
      "résumé – 履歴書.pdf"
    )
  })

  it("refuses an empty name, a path and a control character", () => {
    for (const name of [
      "",
      "   ",
      "../secrets.txt",
      "a\\b.txt",
      "line\nbreak.txt",
      "x".repeat(256),
    ]) {
      expect(uploadNameSchema.safeParse(name).success).toBe(false)
    }
  })
})

describe("startedUploadSchema and uploadDownloadSchema", () => {
  const url =
    "https://storage.example.com/bucket/key?X-Amz-Signature=0123456789abcdef"

  it("read where the bytes go and where they come back from", () => {
    const started = {
      upload: SAMPLE,
      target: {
        method: "PUT",
        url,
        headers: { "Content-Type": "application/pdf" },
        expires_at: "2026-09-21T10:15:00.000Z",
      },
    }
    expect(startedUploadSchema.parse(started)).toEqual(started)
    const download = { url, expires_at: "2026-09-21T10:05:00.000Z" }
    expect(uploadDownloadSchema.parse(download)).toEqual(download)
  })

  it("refuse a link that is not a URL", () => {
    expect(
      uploadDownloadSchema.safeParse({
        url: "not a url",
        expires_at: "2026-09-21T10:05:00.000Z",
      }).success
    ).toBe(false)
  })
})

describe("listUploadsQuerySchema", () => {
  it("defaults the page size and refuses a parameter it does not know", () => {
    expect(listUploadsQuerySchema.parse({}).limit).toBe(DEFAULT_PAGE_SIZE)
    expect(listUploadsQuerySchema.safeParse({ page: "2" }).success).toBe(false)
  })
})
