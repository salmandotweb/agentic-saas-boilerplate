import { presign } from "./presign.js"

// The example AWS publishes for a presigned GET ("Authenticating Requests:
// Using Query Parameters (AWS Signature Version 4)"): its own key pair,
// bucket and date, and the signature it arrives at.
const AWS_EXAMPLE = {
  url: "https://examplebucket.s3.amazonaws.com/test.txt",
  region: "us-east-1",
  accessKeyId: "AKIAIOSFODNN7EXAMPLE",
  secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
  now: new Date("2013-05-24T00:00:00.000Z"),
  expiresSeconds: 86_400,
} as const

describe("presign", () => {
  it("arrives at the signature AWS publishes for its own example", () => {
    expect(presign({ method: "GET", ...AWS_EXAMPLE })).toBe(
      "https://examplebucket.s3.amazonaws.com/test.txt" +
        "?X-Amz-Algorithm=AWS4-HMAC-SHA256" +
        "&X-Amz-Credential=AKIAIOSFODNN7EXAMPLE%2F20130524%2Fus-east-1%2Fs3%2Faws4_request" +
        "&X-Amz-Date=20130524T000000Z" +
        "&X-Amz-Expires=86400" +
        "&X-Amz-SignedHeaders=host" +
        "&X-Amz-Signature=aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404"
    )
  })

  it("signs the headers it is given, lower-cased and in order, with host", () => {
    const url = new URL(
      presign({
        method: "PUT",
        ...AWS_EXAMPLE,
        headers: { "Content-Type": "image/png", "Content-Length": "1024" },
      })
    )
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe(
      "content-length;content-type;host"
    )
  })

  it("signs a different link for a different method, size, type or key", () => {
    const sign = (
      over: Partial<Parameters<typeof presign>[0]> = {}
    ): string | null =>
      new URL(
        presign({
          method: "PUT",
          ...AWS_EXAMPLE,
          headers: { "content-type": "image/png", "content-length": "1024" },
          ...over,
        })
      ).searchParams.get("X-Amz-Signature")
    const base = sign()
    expect(base).toMatch(/^[0-9a-f]{64}$/)
    expect(sign()).toBe(base)
    for (const other of [
      sign({ method: "GET" }),
      sign({
        headers: { "content-type": "image/png", "content-length": "1025" },
      }),
      sign({
        headers: { "content-type": "text/plain", "content-length": "1024" },
      }),
      sign({ url: "https://examplebucket.s3.amazonaws.com/other.txt" }),
      sign({ secretAccessKey: "another-secret" }),
      sign({ now: new Date("2013-05-24T00:00:01.000Z") }),
    ]) {
      expect(other).not.toBe(base)
    }
  })

  it("keeps the path as storage reads it, and carries extra parameters signed", () => {
    const link = presign({
      method: "GET",
      ...AWS_EXAMPLE,
      url: "https://storage.example.com/a bucket/ws/upl",
      query: {
        "response-content-disposition": 'attachment; filename="a b.pdf"',
      },
    })
    expect(link.startsWith("https://storage.example.com/a%20bucket/ws/upl?")).toBe(
      true
    )
    expect(new URL(link).searchParams.get("response-content-disposition")).toBe(
      'attachment; filename="a b.pdf"'
    )
    // The parameter is part of what was signed: without it the link differs.
    const plain = presign({
      method: "GET",
      ...AWS_EXAMPLE,
      url: "https://storage.example.com/a bucket/ws/upl",
    })
    expect(new URL(link).searchParams.get("X-Amz-Signature")).not.toBe(
      new URL(plain).searchParams.get("X-Amz-Signature")
    )
  })
})
