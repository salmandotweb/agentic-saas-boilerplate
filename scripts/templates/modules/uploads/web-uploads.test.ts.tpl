import type { StartedUpload, Upload } from "@acme/shared/schemas"
import { UPLOAD_MAX_BYTES } from "@acme/shared/schemas"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

/**
 * The uploads data layer: what a picked file is refused for, in the
 * person's words, and the three steps of an upload in order — the API for a
 * target, storage for the bytes, the API to confirm. The API is stubbed at
 * `lib/api.ts` and storage at `fetch`.
 */

const client = vi.hoisted(() => ({
  api: vi.fn(),
  apiData: vi.fn(),
  apiPage: vi.fn(),
}))

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  api: client.api,
  apiData: client.apiData,
  apiPage: client.apiPage,
}))

const {
  confirmUpload,
  deleteUpload,
  downloadLink,
  listUploads,
  sendToStorage,
  StorageSendError,
  uploadFile,
  uploadProblem,
} = await import("./uploads")

const WORKSPACE = "ws_01j9xk3m4np6q7r8s9t0v1w2x3"
const ID = "upl_01j9xk3m4np6q7r8s9t0v1w2x3"

const upload: Upload = {
  id: ID,
  workspace_id: WORKSPACE,
  name: "report.pdf",
  content_type: "application/pdf",
  size_bytes: 4,
  confirmed_at: null,
  created_by: null,
  created_at: "2026-09-21T08:00:00.000Z",
  updated_at: "2026-09-21T08:00:00.000Z",
}

const started: StartedUpload = {
  upload,
  target: {
    method: "PUT",
    url: "https://storage.example.com/files/key?X-Amz-Signature=abc",
    headers: { "Content-Type": "application/pdf" },
    expires_at: "2026-09-21T08:15:00.000Z",
  },
}

const fetchMock = vi.fn()

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock)
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }))
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("uploadProblem", () => {
  const file = { name: "report.pdf", type: "application/pdf", size: 1024 }

  it("lets a file in that the API would take", () => {
    expect(uploadProblem(file)).toBeNull()
    expect(uploadProblem({ ...file, size: UPLOAD_MAX_BYTES })).toBeNull()
  })

  it("says what to do about one it would refuse", () => {
    expect(uploadProblem({ ...file, size: 0 })).toBe(
      "This file is empty. Choose another file."
    )
    expect(uploadProblem({ ...file, size: UPLOAD_MAX_BYTES + 1 })).toBe(
      "Choose a file up to 25 MB."
    )
    expect(uploadProblem({ ...file, type: "text/html" })).toMatch(
      /^This file type isn't supported\./
    )
    expect(uploadProblem({ ...file, type: "" })).toMatch(
      /^This file type isn't supported\./
    )
    expect(uploadProblem({ ...file, name: "a/b.pdf" })).toBe(
      "Rename this file without slashes, then choose it again."
    )
  })
})

describe("uploadFile", () => {
  const file = new File(["%PDF"], " report.pdf ", { type: "application/pdf" })

  it("starts, sends the bytes to storage as signed, then confirms", async () => {
    const confirmed = { ...upload, confirmed_at: "2026-09-21T08:00:05.000Z" }
    client.apiData.mockResolvedValueOnce(started).mockResolvedValueOnce(confirmed)

    await expect(uploadFile(WORKSPACE, file)).resolves.toEqual(confirmed)

    expect(client.apiData).toHaveBeenNthCalledWith(
      1,
      `/workspaces/${WORKSPACE}/uploads`,
      expect.objectContaining({
        method: "POST",
        body: {
          name: "report.pdf",
          content_type: "application/pdf",
          size_bytes: 4,
        },
      })
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(started.target.url)
    // Exactly what was signed, and nothing of the session.
    expect(init).toMatchObject({
      method: "PUT",
      headers: { "Content-Type": "application/pdf" },
      body: file,
      credentials: "omit",
    })
    expect(client.apiData).toHaveBeenNthCalledWith(
      2,
      `/uploads/${ID}/confirm`,
      expect.objectContaining({ method: "POST" })
    )
  })

  it("deletes the started upload when storage refuses the file", async () => {
    client.apiData.mockResolvedValueOnce(started)
    client.api.mockResolvedValueOnce(undefined)
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 403 }))

    const failure = await uploadFile(WORKSPACE, file).catch(
      (error: unknown) => error
    )

    expect(failure).toBeInstanceOf(StorageSendError)
    expect(failure).toMatchObject({ status: 403 })
    expect(client.api).toHaveBeenCalledWith(`/uploads/${ID}`, {
      method: "DELETE",
    })
    // Never confirmed.
    expect(client.apiData).toHaveBeenCalledTimes(1)
  })
})

describe("sendToStorage", () => {
  it("reports a request that never got an answer without a status", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"))

    const failure = await sendToStorage(started.target, new Blob(["x"])).catch(
      (error: unknown) => error
    )

    expect(failure).toBeInstanceOf(StorageSendError)
    expect(failure).toMatchObject({ status: null })
  })
})

describe("the other calls", () => {
  it("go to the routes the API has, with ids encoded", async () => {
    client.apiPage.mockResolvedValueOnce({
      data: [],
      next_cursor: null,
      has_more: false,
    })
    await listUploads(WORKSPACE, { limit: 20 })
    expect(client.apiPage).toHaveBeenCalledWith(
      `/workspaces/${WORKSPACE}/uploads`,
      { limit: 20 }
    )

    client.apiData.mockResolvedValueOnce(upload)
    await confirmUpload(ID)
    expect(client.apiData).toHaveBeenLastCalledWith(
      `/uploads/${ID}/confirm`,
      expect.objectContaining({ method: "POST" })
    )

    client.apiData.mockResolvedValueOnce({
      url: "https://storage.example.com/files/key",
      expires_at: "2026-09-21T08:05:00.000Z",
    })
    await downloadLink("a/b")
    expect(client.apiData).toHaveBeenLastCalledWith(
      "/uploads/a%2Fb/download",
      expect.anything()
    )

    client.api.mockResolvedValueOnce(undefined)
    await deleteUpload(ID)
    expect(client.api).toHaveBeenLastCalledWith(`/uploads/${ID}`, {
      method: "DELETE",
    })
  })
})
