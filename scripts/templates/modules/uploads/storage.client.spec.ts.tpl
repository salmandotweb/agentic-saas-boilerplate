import type { ConfigService } from "@nestjs/config"
import { scrubUrl } from "@acme/shared/logging"

import {
  type OutboundHttp,
  OutboundHttpError,
} from "../../common/http/outbound-http.js"
import { ProblemException } from "../../common/problems/problem.exception.js"
import type { Env } from "../../config/env.js"
import { sizeFrom, StorageClient, StorageError } from "./storage.client.js"

const STORAGE = {
  STORAGE_ENDPOINT: "https://storage.example.com/",
  STORAGE_REGION: "auto",
  STORAGE_BUCKET: "files",
  STORAGE_ACCESS_KEY_ID: "test-access-key",
  STORAGE_SECRET_ACCESS_KEY: "test-secret-key",
} as const

const KEY = "workspaces/ws-uuid/uploads/upl-uuid"
const NOW = new Date("2026-09-21T10:00:00.000Z")

function clientWith(values: Partial<typeof STORAGE> = STORAGE) {
  const request = vi.fn()
  const config = {
    get: (name: keyof typeof STORAGE) => values[name],
  } as unknown as ConfigService<Env, true>
  const client = new StorageClient(config, {
    request,
  } as unknown as OutboundHttp)
  return { client, request }
}

describe("StorageClient, with no bucket configured", () => {
  it("says so rather than signing or calling anything", async () => {
    for (const values of [{}, { ...STORAGE, STORAGE_BUCKET: undefined }]) {
      const { client, request } = clientWith(values)
      expect(client.configured()).toBe(false)
      const refusals = [
        () => client.putTarget(KEY, { contentType: "text/plain", sizeBytes: 1 }),
        () => client.getLink(KEY, { name: "a.txt", contentType: "text/plain" }),
      ]
      for (const refused of refusals) {
        expect(refused).toThrow(ProblemException)
      }
      await expect(client.sizeOf(KEY)).rejects.toMatchObject({
        code: "provider_unavailable",
      })
      await expect(client.remove(KEY)).rejects.toMatchObject({
        code: "provider_unavailable",
      })
      expect(request).not.toHaveBeenCalled()
    }
  })
})

describe("StorageClient links", () => {
  it("signs a PUT for exactly the declared size and type, path-style", () => {
    const { client, request } = clientWith()
    expect(client.configured()).toBe(true)
    const target = client.putTarget(
      KEY,
      { contentType: "image/png", sizeBytes: 2048 },
      NOW
    )
    const url = new URL(target.url)
    expect(`${url.origin}${url.pathname}`).toBe(
      `https://storage.example.com/files/${KEY}`
    )
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe(
      "content-length;content-type;host"
    )
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900")
    expect(url.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]{64}$/)
    // The browser sends the type; it adds the length itself.
    expect(target.headers).toEqual({ "Content-Type": "image/png" })
    expect(target.expiresAt.toISOString()).toBe("2026-09-21T10:15:00.000Z")
    // Another size is another signature: the link is good for this file only.
    const other = client.putTarget(
      KEY,
      { contentType: "image/png", sizeBytes: 2049 },
      NOW
    )
    expect(new URL(other.url).searchParams.get("X-Amz-Signature")).not.toBe(
      url.searchParams.get("X-Amz-Signature")
    )
    // The secret signs; it is never in the link. Signing makes no request.
    expect(target.url).not.toContain(STORAGE.STORAGE_SECRET_ACCESS_KEY)
    expect(request).not.toHaveBeenCalled()
  })

  it("signs a short download that storage answers as an attachment", () => {
    const { client, request } = clientWith()
    const link = client.getLink(
      KEY,
      { name: "Q3 report.pdf", contentType: "application/pdf" },
      NOW
    )
    const url = new URL(link.url)
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host")
    expect(url.searchParams.get("X-Amz-Expires")).toBe("300")
    expect(url.searchParams.get("response-content-disposition")).toBe(
      "attachment; filename=\"Q3 report.pdf\"; filename*=UTF-8''Q3%20report.pdf"
    )
    expect(url.searchParams.get("response-content-type")).toBe(
      "application/pdf"
    )
    expect(link.expiresAt.toISOString()).toBe("2026-09-21T10:05:00.000Z")
    expect(request).not.toHaveBeenCalled()
  })

  it("hands out links a log line would censor", () => {
    const { client } = clientWith()
    const target = client.putTarget(
      KEY,
      { contentType: "image/png", sizeBytes: 2048 },
      NOW
    )
    const signed = new URL(target.url).searchParams
    const logged = scrubUrl(target.url)
    // The signature, and the key id it was made with, are gone; the object
    // the line is about still reads.
    expect(logged).not.toContain(signed.get("X-Amz-Signature"))
    expect(logged).not.toContain(STORAGE.STORAGE_ACCESS_KEY_ID)
    expect(logged).toContain(`/files/${KEY}`)
  })
})

describe("StorageClient calls", () => {
  it("reads an object's size from one byte of it", async () => {
    const { client, request } = clientWith()
    request.mockResolvedValue({
      status: 206,
      headers: { "content-range": "bytes 0-0/2048" },
      body: "x",
    })
    await expect(client.sizeOf(KEY)).resolves.toBe(2048)
    const [url, init] = request.mock.calls[0] as [string, object]
    expect(new URL(url).pathname).toBe(`/files/${KEY}`)
    expect(init).toMatchObject({
      method: "GET",
      headers: { range: "bytes=0-0" },
    })
  })

  it("reads no size for an object that is not there", async () => {
    const { client, request } = clientWith()
    request.mockRejectedValue(
      new OutboundHttpError("GET storage.example.com answered 404", false, {
        status: 404,
      })
    )
    await expect(client.sizeOf(KEY)).resolves.toBeNull()
  })

  it("fails as storage's fault on any other answer, and on one without a size", async () => {
    const { client, request } = clientWith()
    request.mockRejectedValueOnce(
      new OutboundHttpError("GET storage.example.com answered 503", true, {
        status: 503,
      })
    )
    await expect(client.sizeOf(KEY)).rejects.toBeInstanceOf(StorageError)
    request.mockResolvedValueOnce({ status: 200, headers: {}, body: "" })
    await expect(client.sizeOf(KEY)).rejects.toBeInstanceOf(StorageError)
  })

  it("removes an object, and takes one already gone as removed", async () => {
    const { client, request } = clientWith()
    request.mockResolvedValueOnce({ status: 204, headers: {}, body: "" })
    await expect(client.remove(KEY)).resolves.toBeUndefined()
    expect(request.mock.calls[0]?.[1]).toMatchObject({ method: "DELETE" })
    request.mockRejectedValueOnce(
      new OutboundHttpError("DELETE storage.example.com answered 404", false, {
        status: 404,
      })
    )
    await expect(client.remove(KEY)).resolves.toBeUndefined()
    request.mockRejectedValueOnce(
      new OutboundHttpError("DELETE storage.example.com timed out", true)
    )
    await expect(client.remove(KEY)).rejects.toBeInstanceOf(StorageError)
  })
})

describe("sizeFrom", () => {
  it("reads the total of a ranged answer, or the length of a whole one", () => {
    expect(
      sizeFrom({ status: 206, headers: { "content-range": "bytes 0-0/12" } })
    ).toBe(12)
    expect(sizeFrom({ status: 200, headers: { "content-length": "12" } })).toBe(
      12
    )
  })

  it("reads nothing from an answer that does not say", () => {
    for (const response of [
      { status: 206, headers: {} },
      { status: 206, headers: { "content-range": "bytes 0-0/*" } },
      { status: 200, headers: { "content-length": "twelve" } },
      { status: 200, headers: {} },
    ]) {
      expect(sizeFrom(response)).toBeNull()
    }
  })
})
