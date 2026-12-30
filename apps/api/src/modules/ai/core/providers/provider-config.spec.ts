import { outboundHttpConfig } from "../../../../common/http/outbound-http.config.js"
import { serializeProviderRequest } from "./provider-config.js"

describe("serializeProviderRequest", () => {
  it("preserves JSON serialization up to the exact UTF-8 byte boundary", () => {
    const overhead = Buffer.byteLength(JSON.stringify({ system: "" }), "utf8")
    const available = outboundHttpConfig.maxRequestBytes - overhead
    const body = {
      system:
        "🌍".repeat(Math.floor(available / 4)) + "x".repeat(available % 4),
    }
    const serialized = serializeProviderRequest(body)
    expect(serialized).toBe(JSON.stringify(body))
    expect(Buffer.byteLength(serialized, "utf8")).toBe(
      outboundHttpConfig.maxRequestBytes
    )
    expect(serialized.length).toBeLessThan(outboundHttpConfig.maxRequestBytes)
    expect(() =>
      serializeProviderRequest({ system: body.system + "x" })
    ).toThrow(
      expect.objectContaining({ code: "context_too_large", retryable: false })
    )
  })

  it("includes JSON escaping in the wire size", () => {
    const body = { system: "\n".repeat(outboundHttpConfig.maxRequestBytes / 2) }
    expect(Buffer.byteLength(body.system, "utf8")).toBeLessThan(
      outboundHttpConfig.maxRequestBytes
    )
    expect(() => serializeProviderRequest(body)).toThrow(
      expect.objectContaining({ code: "context_too_large", retryable: false })
    )
  })
})
