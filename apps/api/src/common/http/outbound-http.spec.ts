import {
  createServer,
  type IncomingHttpHeaders,
  type IncomingMessage,
  type ServerResponse,
} from "node:http"
import {
  type AddressInfo,
  createServer as createTcpServer,
  type Socket,
} from "node:net"

import { Logger } from "@nestjs/common"

import type { ProviderRequest } from "../../modules/ai/core/providers/ai-provider.js"
import { AnthropicProvider } from "../../modules/ai/core/providers/anthropic.js"
import { OpenAiProvider } from "../../modules/ai/core/providers/openai.js"
import { TenantStorage } from "../tenant/tenant.storage.js"

import { outboundHttpConfig } from "./outbound-http.config.js"
import {
  OutboundHttp,
  OutboundHttpError,
  OutboundInScopeError,
} from "./outbound-http.js"

/**
 * `OutboundHttp` against servers this spec starts on 127.0.0.1, which only
 * the test seam's client may reach (`OutboundHttp.forTests`): the production
 * client refuses loopback, so every case that has to reach a server runs on
 * the seam, and every refusal is proved on the production client. Name
 * resolution is mocked at its boundary, `node:dns/promises`, so a hostname
 * can resolve to whatever a case needs.
 */

const { lookup } = vi.hoisted(() => ({ lookup: vi.fn() }))
vi.mock("node:dns/promises", () => ({ lookup }))

// One debug line per answered call; the suite makes dozens.
vi.spyOn(Logger.prototype, "debug").mockImplementation(() => undefined)

const PUBLIC = [{ address: "93.184.216.34", family: 4 }]

const LIMITS = {
  connectTimeoutMs: 150,
  totalTimeoutMs: 500,
  streamTotalTimeoutMs: 500,
  streamMaxTimeoutMs: 700,
  maxResponseBytes: 1_024,
  streamMaxResponseBytes: 4_096,
  circuitFailureThreshold: 3,
}

/** The seam: loopback and plain `http:` admitted, limits lowered. */
const local = () =>
  OutboundHttp.forTests({ loopback: true, http: true, limits: LIMITS })

/** What a running app has. */
const production = () => new OutboundHttp()

interface Hit {
  method: string
  url: string
  headers: IncomingHttpHeaders
  body: string
}

interface LocalServer {
  origin: string
  port: number
  hits: Hit[]
  close(): Promise<void>
}

const servers: LocalServer[] = []

/** An HTTP server on 127.0.0.1 that records every request it reads. */
async function serve(
  answer: (hit: Hit, response: ServerResponse) => void
): Promise<LocalServer> {
  const hits: Hit[] = []
  const server = createServer((request: IncomingMessage, response) => {
    const chunks: Buffer[] = []
    request.on("data", (chunk: Buffer) => chunks.push(chunk))
    request.on("end", () => {
      const hit = {
        method: request.method ?? "",
        url: request.url ?? "",
        headers: request.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      }
      hits.push(hit)
      answer(hit, response)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  const running: LocalServer = {
    origin: `http://127.0.0.1:${port}`,
    port,
    hits,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
  servers.push(running)
  return running
}

/** A TCP server that accepts a connection and never says a word. */
async function silent(): Promise<LocalServer> {
  const sockets = new Set<Socket>()
  const server = createTcpServer((socket) => {
    sockets.add(socket)
    socket.on("close", () => sockets.delete(socket))
  })
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
  const { port } = server.address() as AddressInfo
  const running: LocalServer = {
    origin: `https://127.0.0.1:${port}`,
    port,
    hits: [],
    close: () =>
      new Promise<void>((resolve) => {
        sockets.forEach((socket) => socket.destroy())
        server.close(() => resolve())
      }),
  }
  servers.push(running)
  return running
}

const failure = (promise: Promise<unknown>) =>
  promise.then(
    () => {
      throw new Error("expected the call to fail")
    },
    (error: unknown) => error as OutboundHttpError
  )

async function consume(stream: AsyncIterable<Uint8Array>): Promise<string> {
  const chunks: Uint8Array[] = []
  for await (const chunk of stream) chunks.push(chunk)
  return Buffer.concat(chunks).toString("utf8")
}

beforeEach(() => {
  lookup.mockReset()
  lookup.mockResolvedValue(PUBLIC)
})

afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()))
})

describe("OutboundHttp", () => {
  it("sends the method, headers and body, and returns the answer", async () => {
    const server = await serve((_hit, response) => {
      response.writeHead(200, { "content-type": "application/json" })
      response.end('{"id":"re_1"}')
    })

    const answer = await local().request(`${server.origin}/emails?x=1`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer k",
      },
      body: '{"to":["ada@example.com"]}',
    })

    expect(answer).toMatchObject({
      status: 200,
      body: '{"id":"re_1"}',
      host: `127.0.0.1:${server.port}`,
      bytes: 13,
    })
    expect(answer.headers["content-type"]).toBe("application/json")
    expect(server.hits).toHaveLength(1)
    expect(server.hits[0]).toMatchObject({
      method: "POST",
      url: "/emails?x=1",
      body: '{"to":["ada@example.com"]}',
    })
    expect(server.hits[0]?.headers).toMatchObject({
      authorization: "Bearer k",
      "content-length": "26",
    })
  })

  describe("public addresses only", () => {
    it("refuses a loopback server on the production client, before any I/O", async () => {
      const server = await serve((_hit, response) => response.end("ok"))

      const error = await failure(
        production().request(`https://127.0.0.1:${server.port}/`)
      )

      expect(error).toBeInstanceOf(OutboundHttpError)
      expect(error.retryable).toBe(false)
      expect(error.message).toContain("loopback")
      expect(server.hits).toHaveLength(0)
    })

    it.each([
      ["127.0.0.1", "loopback"],
      ["10.0.0.7", "private"],
      ["172.20.1.1", "private"],
      ["192.168.1.1", "private"],
      ["100.64.0.1", "carrier-grade NAT"],
      ["169.254.169.254", "the cloud metadata address"],
      ["169.254.1.1", "link-local"],
      ["0.0.0.0", "this network"],
      ["224.0.0.251", "multicast"],
      ["::1", "loopback"],
      ["::", "unspecified"],
      ["fd00::1", "unique-local"],
      ["fe80::1", "link-local"],
      ["::ffff:169.254.169.254", "the cloud metadata address"],
      ["::ffff:10.0.0.1", "private"],
      ["::127.0.0.1", "IPv4-compatible"],
      ["64:ff9b::a9fe:a9fe", "the cloud metadata address"],
      ["2002:7f00:1::", "loopback"],
      ["ff02::1", "multicast"],
    ])("refuses a name that resolves to %s (%s)", async (address, reason) => {
      lookup.mockResolvedValue([
        { address, family: address.includes(":") ? 6 : 4 },
      ])

      const error = await failure(
        production().request("https://internal.example.test/latest")
      )

      expect(error.retryable).toBe(false)
      expect(error.message).toContain(`resolves to ${address}`)
      expect(error.message).toContain(reason)
      expect(lookup).toHaveBeenCalledWith("internal.example.test", {
        all: true,
      })
    })

    it("refuses a name when any one of its addresses is refused", async () => {
      lookup.mockResolvedValue([...PUBLIC, { address: "10.1.2.3", family: 4 }])

      const error = await failure(
        production().request("https://mixed.example.test/")
      )

      expect(error.retryable).toBe(false)
      expect(error.message).toContain("10.1.2.3")
    })

    it.each([
      "https://169.254.169.254/latest/meta-data",
      "https://10.0.0.1/",
      "https://[::1]/",
      "https://[::ffff:169.254.169.254]/",
      "https://[fe80::1]/",
    ])(
      "refuses the address literal in %s without resolving it",
      async (url) => {
        const error = await failure(production().request(url))

        expect(error.retryable).toBe(false)
        expect(error.message).toContain("it names")
        expect(lookup).not.toHaveBeenCalled()
      }
    )

    it("connects to the address it checked, never resolving the name again", async () => {
      const server = await serve((_hit, response) => response.end("pinned"))
      // The first answer is checked and used; a rebinding resolver would
      // hand the connect a private address next.
      lookup.mockResolvedValueOnce([{ address: "127.0.0.1", family: 4 }])
      lookup.mockResolvedValue([{ address: "10.0.0.9", family: 4 }])

      const answer = await local().request(
        `http://rebind.example.test:${server.port}/`
      )

      expect(answer.body).toBe("pinned")
      // No system resolver knows this name: the socket reached the server
      // on the pinned address, and the name still went out as the Host.
      expect(lookup).toHaveBeenCalledTimes(1)
      expect(server.hits[0]?.headers.host).toBe(
        `rebind.example.test:${server.port}`
      )
    })

    it("tries the next checked address when the first cannot be reached", async () => {
      const server = await serve((_hit, response) => response.end("second"))
      // Nothing listens on 127.0.0.2: the first address fails, and the
      // socket moves on to the next one the policy checked, never to a
      // fresh lookup. A connect budget above Node's 250 ms per attempt.
      lookup.mockResolvedValue([
        { address: "127.0.0.2", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ])
      const client = OutboundHttp.forTests({
        loopback: true,
        http: true,
        limits: { connectTimeoutMs: 2_000, totalTimeoutMs: 3_000 },
      })

      const answer = await client.request(
        `http://two.example.test:${server.port}/`
      )

      expect(answer.body).toBe("second")
      expect(lookup).toHaveBeenCalledTimes(1)
    })

    it("admits nothing but loopback beyond the public addresses on the test seam", async () => {
      lookup.mockResolvedValue([{ address: "10.0.0.9", family: 4 }])

      const error = await failure(local().request("http://lan.example.test/"))

      expect(error.retryable).toBe(false)
      expect(error.message).toContain("private")
    })
  })

  describe("the URL", () => {
    it("refuses plain http: on the production client", async () => {
      const error = await failure(production().request("http://example.test/"))

      expect(error.retryable).toBe(false)
      expect(error.message).toContain("http: is not https:")
      expect(lookup).not.toHaveBeenCalled()
    })

    it("refuses a URL carrying credentials, without echoing them", async () => {
      const error = await failure(
        production().request("https://ada:hunter2@example.test/")
      )

      expect(error.retryable).toBe(false)
      expect(error.message).not.toContain("hunter2")
      expect(error.message).not.toContain("ada")
    })

    it("refuses a URL it cannot parse, without echoing it", async () => {
      const error = await failure(production().request("not a url?token=s3"))

      expect(error.retryable).toBe(false)
      expect(error.message).not.toContain("s3")
    })

    it("never names the query in a failure", async () => {
      lookup.mockResolvedValue([{ address: "10.0.0.1", family: 4 }])

      const error = await failure(
        production().request("https://example.test/hook?token=s3cret")
      )

      expect(error.message).toContain("GET example.test/hook")
      expect(error.message).not.toContain("s3cret")
    })
  })

  describe("no redirects", () => {
    it.each([301, 302, 303, 307, 308])(
      "treats a %i as a failure and does not follow it",
      async (status) => {
        const server = await serve((hit, response) => {
          if (hit.url === "/start") {
            response.writeHead(status, { location: "/landing" })
            response.end()
          } else {
            response.end("followed")
          }
        })

        const error = await failure(local().request(`${server.origin}/start`))

        expect(error.status).toBe(status)
        expect(error.retryable).toBe(false)
        expect(error.message).toContain("redirects are not followed")
        expect(server.hits.map((hit) => hit.url)).toEqual(["/start"])
      }
    )
  })

  describe("timeouts", () => {
    it("gives up on a connection that never completes", async () => {
      // TCP connects, and the TLS handshake then waits forever.
      const server = await silent()

      const startedAt = Date.now()
      const error = await failure(local().request(`${server.origin}/`))

      expect(error.retryable).toBe(true)
      expect(error.message).toContain(
        `no connection within ${LIMITS.connectTimeoutMs} ms`
      )
      expect(Date.now() - startedAt).toBeLessThan(LIMITS.totalTimeoutMs)
    })

    it("gives up on an answer that never completes", async () => {
      const server = await serve((_hit, response) => {
        response.writeHead(200, { "content-type": "text/plain" })
        response.write("the first half")
      })

      const error = await failure(local().request(`${server.origin}/slow`))

      expect(error.retryable).toBe(true)
      expect(error.message).toContain(
        `no complete answer within ${LIMITS.totalTimeoutMs} ms`
      )
    })

    it("gives up on headers that never come", async () => {
      const server = await serve(() => undefined)

      const error = await failure(local().request(`${server.origin}/`))

      expect(error.retryable).toBe(true)
      expect(error.message).toContain("no complete answer")
    })

    it("takes a shorter total from the caller, never a longer one", async () => {
      const server = await serve(() => undefined)

      const shorter = await failure(
        local().request(`${server.origin}/`, { timeoutMs: 50 })
      )
      const longer = await failure(
        local().request(`${server.origin}/`, { timeoutMs: 60_000 })
      )

      expect(shorter.message).toContain("within 50 ms")
      expect(longer.message).toContain(`within ${LIMITS.totalTimeoutMs} ms`)
    })

    it("gives up on a name that does not resolve in time", async () => {
      lookup.mockImplementation(() => new Promise(() => undefined))

      const error = await failure(
        local().request("http://slow-dns.example.test/")
      )

      expect(error.retryable).toBe(true)
      expect(error.message).toContain(
        `did not resolve within ${LIMITS.connectTimeoutMs} ms`
      )
    })

    it("holds a name's lookup to a caller's shorter total", async () => {
      lookup.mockImplementation(() => new Promise(() => undefined))
      // A connect timeout far past the caller's total, so the elapsed time
      // tells the two apart even on a runner busy with every other suite.
      const connectTimeoutMs = 2_000
      const http = OutboundHttp.forTests({
        loopback: true,
        http: true,
        limits: { ...LIMITS, connectTimeoutMs, totalTimeoutMs: 3_000 },
      })

      const startedAt = Date.now()
      const error = await failure(
        http.request("http://slow-dns.example.test/", { timeoutMs: 30 })
      )

      expect(error.retryable).toBe(true)
      expect(error.message).toContain("did not resolve within 30 ms")
      expect(Date.now() - startedAt).toBeLessThan(connectTimeoutMs)
    })
  })

  describe("the size cap", () => {
    it("refuses an answer that declares itself over the cap", async () => {
      const server = await serve((_hit, response) => {
        response.writeHead(200, {
          "content-length": String(LIMITS.maxResponseBytes + 1),
        })
        response.end("x".repeat(LIMITS.maxResponseBytes + 1))
      })

      const error = await failure(local().request(`${server.origin}/`))

      expect(error.retryable).toBe(false)
      expect(error.message).toContain(
        `over the ${LIMITS.maxResponseBytes} byte cap`
      )
    })

    it("stops reading a streamed answer as soon as it passes the cap", async () => {
      let written = 0
      let closed = false
      const server = await serve((_hit, response) => {
        response.writeHead(200, { "content-type": "application/octet-stream" })
        response.on("close", () => {
          closed = true
        })
        const pump = setInterval(() => {
          if (closed || written >= 1_000) {
            clearInterval(pump)
            response.end()
            return
          }
          written += 1
          response.write("x".repeat(256))
        }, 2)
      })

      const error = await failure(local().request(`${server.origin}/`))

      expect(error.retryable).toBe(false)
      expect(error.message).toContain("byte cap")
      await vi.waitFor(() => expect(closed).toBe(true))
      // 1 KiB is four chunks: the stream was cut, not drained.
      expect(written).toBeLessThan(500)
    })

    it("refuses a request body over the cap before any I/O", async () => {
      const error = await failure(
        production().request("https://example.test/hook", {
          method: "POST",
          body: "x".repeat(outboundHttpConfig.maxRequestBytes + 1),
        })
      )

      expect(error.retryable).toBe(false)
      expect(error.message).toContain("byte cap")
      expect(lookup).not.toHaveBeenCalled()
    })
  })

  describe("failed answers", () => {
    it.each([429, 503])("honors Retry-After on a %i", async (status) => {
      const server = await serve((_hit, response) => {
        response.writeHead(status, { "retry-after": "12" })
        response.end("later")
      })

      const error = await failure(local().request(`${server.origin}/`))

      expect(error.retryAfterMs).toBe(12_000)
    })
    it.each([400, 401, 403, 404, 409, 422])(
      "does not mark a %i retryable, and keeps the head of its body",
      async (status) => {
        const server = await serve((_hit, response) => {
          response.writeHead(status)
          response.end("n".repeat(5_000))
        })
        // The production limits, loopback aside: the head kept is 1 KiB.
        const client = OutboundHttp.forTests({ loopback: true, http: true })

        const error = await failure(client.request(`${server.origin}/`))

        expect(error.status).toBe(status)
        expect(error.retryable).toBe(false)
        expect(error.body).toHaveLength(outboundHttpConfig.maxErrorBodyBytes)
      }
    )

    it("keeps a failure's status when its body is over the cap", async () => {
      const server = await serve((_hit, response) => {
        response.writeHead(503)
        response.end("x".repeat(LIMITS.maxResponseBytes * 4))
      })

      const error = await failure(local().request(`${server.origin}/`))

      expect(error.status).toBe(503)
      expect(error.retryable).toBe(true)
    })

    it.each([408, 429, 500, 502, 503])(
      "marks a %i retryable",
      async (status) => {
        const server = await serve((_hit, response) => {
          response.writeHead(status)
          response.end("later")
        })

        const error = await failure(local().request(`${server.origin}/`))

        expect(error.status).toBe(status)
        expect(error.retryable).toBe(true)
        expect(error.body).toBe("later")
      }
    )

    it("marks a refused connection retryable", async () => {
      const server = await serve((_hit, response) => response.end())
      const { port } = server
      await server.close()

      const error = await failure(local().request(`http://127.0.0.1:${port}/`))

      expect(error.retryable).toBe(true)
      expect(error.status).toBeUndefined()
    })
  })

  describe("the circuit breaker", () => {
    it("fails a host's calls at once after its failures in a row", async () => {
      const server = await serve((_hit, response) => {
        response.writeHead(503)
        response.end()
      })
      const client = local()

      for (let call = 0; call < LIMITS.circuitFailureThreshold; call += 1) {
        expect(
          (await failure(client.request(`${server.origin}/`))).status
        ).toBe(503)
      }
      const refused = await failure(client.request(`${server.origin}/`))

      expect(refused.retryable).toBe(true)
      expect(refused.message).toContain("circuit is open")
      expect(server.hits).toHaveLength(LIMITS.circuitFailureThreshold)
      // Never made, so it says when the circuit lets a call through.
      expect(refused.retryAfterMs).toBeGreaterThan(0)
      expect(refused.retryAfterMs).toBeLessThanOrEqual(
        outboundHttpConfig.circuitOpenMs
      )
    })

    it("says nothing about waiting on a call that was made", async () => {
      const server = await serve((_hit, response) => {
        response.writeHead(503)
        response.end()
      })

      const error = await failure(local().request(`${server.origin}/`))

      expect(error.status).toBe(503)
      expect(error.retryAfterMs).toBeUndefined()
    })

    it("counts an answer the caller got wrong as the host being up", async () => {
      const server = await serve((_hit, response) => {
        response.writeHead(422)
        response.end()
      })
      const client = local()

      for (let call = 0; call <= LIMITS.circuitFailureThreshold; call += 1) {
        expect(
          (await failure(client.request(`${server.origin}/`))).status
        ).toBe(422)
      }
      expect(server.hits).toHaveLength(LIMITS.circuitFailureThreshold + 1)
    })
  })

  it("refuses inside a tenant scope, where it would hold the scope's connection", async () => {
    const server = await serve((_hit, response) => response.end("ok"))

    const call = TenantStorage.run(
      { workspaceId: "0192f3a1-7c4e-7b1a-9d2e-5f60a8b3c411", db: {} as never },
      () => local().request(`${server.origin}/`)
    )

    await expect(call).rejects.toBeInstanceOf(OutboundInScopeError)
    expect(server.hits).toHaveLength(0)
  })

  describe("streaming", () => {
    it("delivers the first bytes before the peer ends, preserving the request", async () => {
      let finish: (() => void) | undefined
      const server = await serve((_hit, response) => {
        response.writeHead(200, { "content-type": "text/event-stream" })
        response.write("first")
        finish = () => response.end("last")
      })
      const iterator = local()
        .stream(`${server.origin}/events`, {
          method: "POST",
          headers: { authorization: "Bearer secret" },
          body: '{"prompt":"private"}',
        })
        [Symbol.asyncIterator]()

      const first = await iterator.next()
      expect(Buffer.from(first.value!).toString("utf8")).toBe("first")
      expect(first.done).toBe(false)
      finish?.()
      const rest: Uint8Array[] = []
      for (;;) {
        const chunk = await iterator.next()
        if (chunk.done) break
        rest.push(chunk.value)
      }
      expect(Buffer.concat(rest).toString("utf8")).toBe("last")
      expect(server.hits[0]).toMatchObject({
        method: "POST",
        body: '{"prompt":"private"}',
        headers: { authorization: "Bearer secret", "content-length": "20" },
      })
      expect(vi.mocked(Logger.prototype.debug).mock.calls.at(-1)?.[0]).toEqual({
        method: "POST",
        host: `127.0.0.1:${server.port}`,
        status: 200,
        duration_ms: expect.any(Number),
        bytes: 9,
      })
    })

    it("refuses a production loopback and mixed DNS addresses before I/O", async () => {
      const literal = await failure(
        consume(production().stream("https://127.0.0.1/"))
      )
      expect(literal.message).toContain("loopback")
      lookup.mockResolvedValue([...PUBLIC, { address: "10.1.2.3", family: 4 }])
      const mixed = await failure(
        consume(production().stream("https://mixed.example.test/"))
      )
      expect(mixed.message).toContain("10.1.2.3")
      expect(mixed.retryable).toBe(false)
    })

    it("pins DNS once for a streaming connection", async () => {
      const server = await serve((_hit, response) => response.end("pinned"))
      lookup.mockResolvedValueOnce([{ address: "127.0.0.1", family: 4 }])
      lookup.mockResolvedValue([{ address: "10.0.0.1", family: 4 }])
      expect(
        await consume(
          local().stream(`http://rebind.example.test:${server.port}/`)
        )
      ).toBe("pinned")
      expect(lookup).toHaveBeenCalledTimes(1)
    })

    it("refuses redirects without reaching their target", async () => {
      const server = await serve((_hit, response) => {
        response.writeHead(307, { location: "http://169.254.169.254/metadata" })
        response.end()
      })
      const error = await failure(consume(local().stream(`${server.origin}/`)))
      expect(error).toMatchObject({ status: 307, retryable: false })
      expect(error.message).toContain("redirects are not followed")
      expect(server.hits).toHaveLength(1)
    })

    it("refuses an oversized request before I/O", async () => {
      const error = await failure(
        consume(
          production().stream("https://example.test/", {
            method: "POST",
            body: "x".repeat(outboundHttpConfig.maxRequestBytes + 1),
          })
        )
      )
      expect(error.retryable).toBe(false)
      expect(lookup).not.toHaveBeenCalled()
    })

    it.each([true, false])(
      "bounds successful streams with declared length %s",
      async (declared) => {
        const server = await serve((_hit, response) => {
          response.writeHead(
            200,
            declared
              ? { "content-length": String(LIMITS.streamMaxResponseBytes + 1) }
              : {}
          )
          response.end("x".repeat(LIMITS.streamMaxResponseBytes + 1))
        })
        const error = await failure(
          consume(local().stream(`${server.origin}/`))
        )
        expect(error).toMatchObject({ status: 200, retryable: false })
        expect(error.message).toContain(
          `over the ${LIMITS.streamMaxResponseBytes} byte cap`
        )
      }
    )

    // A stream is never held whole, so it has a cap of its own: a model's
    // reply is longer than any answer this client buffers.
    it.each([true, false])(
      "delivers a stream longer than a buffered answer may be, declared length %s",
      async (declared) => {
        const body = "x".repeat(LIMITS.streamMaxResponseBytes)
        expect(body.length).toBeGreaterThan(LIMITS.maxResponseBytes)
        const server = await serve((_hit, response) => {
          response.writeHead(
            200,
            declared ? { "content-length": String(body.length) } : {}
          )
          response.end(body)
        })

        const received = await consume(local().stream(`${server.origin}/`))

        expect(received).toHaveLength(body.length)
        // The buffered call keeps the smaller cap.
        const error = await failure(local().request(`${server.origin}/`))
        expect(error.message).toContain(
          `over the ${LIMITS.maxResponseBytes} byte cap`
        )
      }
    )

    it("closes an unfinished response when its consumer returns", async () => {
      let closed = false
      const server = await serve((_hit, response) => {
        response.on("close", () => {
          closed = true
        })
        response.write("first")
      })
      for await (const chunk of local().stream(`${server.origin}/`)) {
        expect(Buffer.from(chunk).toString()).toBe("first")
        break
      }
      await vi.waitFor(() => expect(closed).toBe(true))
    })

    it("closes an unfinished response when its consumer throws", async () => {
      let closed = false
      const server = await serve((_hit, response) => {
        response.on("close", () => {
          closed = true
        })
        response.write("first")
      })
      const call = async () => {
        for await (const chunk of local().stream(`${server.origin}/`)) {
          expect(chunk.byteLength).toBe(5)
          throw new Error("consumer failed")
        }
      }
      await expect(call()).rejects.toThrow("consumer failed")
      await vi.waitFor(() => expect(closed).toBe(true))
    })

    it("refuses an already cancelled stream without I/O or echoing its reason", async () => {
      const controller = new AbortController()
      controller.abort("secret abort reason")
      const error = await failure(
        consume(
          production().stream("https://example.test/?token=hidden", {
            signal: controller.signal,
          })
        )
      )
      expect(error).toMatchObject({
        aborted: true,
        timedOut: false,
        retryable: false,
      })
      expect(error.message).not.toMatch(/secret|hidden/)
      expect(lookup).not.toHaveBeenCalled()
    })

    it("cancels while resolving DNS", async () => {
      lookup.mockImplementation(() => new Promise(() => undefined))
      const controller = new AbortController()
      const call = consume(
        local().stream("http://slow-dns.example.test/", {
          signal: controller.signal,
        })
      )
      controller.abort()
      expect(await failure(call)).toMatchObject({
        aborted: true,
        retryable: false,
      })
    })

    it.each([false, true])(
      "cancels an active request with headers received %s",
      async (sentHeaders) => {
        const controller = new AbortController()
        let closed = false
        const server = await serve((_hit, response) => {
          response.on("close", () => {
            closed = true
          })
          if (sentHeaders) response.write("first")
          setImmediate(() => controller.abort("private reason"))
        })
        const error = await failure(
          consume(
            local().stream(`${server.origin}/`, { signal: controller.signal })
          )
        )
        expect(error).toMatchObject({ aborted: true, retryable: false })
        expect(error.message).not.toContain("private reason")
        await vi.waitFor(() => expect(closed).toBe(true))
      }
    )

    it("distinguishes a whole-stream timeout and closes the socket", async () => {
      let closed = false
      const server = await serve((_hit, response) => {
        response.on("close", () => {
          closed = true
        })
        response.write("first")
      })
      const error = await failure(
        consume(local().stream(`${server.origin}/`, { timeoutMs: 50 }))
      )
      expect(error).toMatchObject({
        timedOut: true,
        aborted: false,
        retryable: true,
      })
      expect(error.message).toContain("within 50 ms")
      await vi.waitFor(() => expect(closed).toBe(true))
    })

    it("holds a stream's DNS lookup and TLS handshake to the connect budget", async () => {
      lookup.mockImplementation(() => new Promise(() => undefined))
      const dns = await failure(
        consume(local().stream("http://slow-dns.example.test/"))
      )
      expect(dns).toMatchObject({ timedOut: true, retryable: true })
      expect(dns.message).toContain(
        `did not resolve within ${LIMITS.connectTimeoutMs} ms`
      )
      const server = await silent()
      const tls = await failure(consume(local().stream(`${server.origin}/`)))
      expect(tls).toMatchObject({ timedOut: true, retryable: true })
      expect(tls.message).toContain(
        `no connection within ${LIMITS.connectTimeoutMs} ms`
      )
    })

    it("uses a separate bounded timeout from buffered requests", async () => {
      const server = await serve(() => undefined)
      const client = OutboundHttp.forTests({
        loopback: true,
        http: true,
        limits: {
          ...LIMITS,
          totalTimeoutMs: 10,
          streamTotalTimeoutMs: 40,
          streamMaxTimeoutMs: 60,
        },
      })
      const normal = await failure(consume(client.stream(`${server.origin}/`)))
      const longer = await failure(
        consume(client.stream(`${server.origin}/`, { timeoutMs: 120_000 }))
      )
      expect(normal.message).toContain("within 40 ms")
      expect(longer.message).toContain("within 60 ms")
    })

    it("times out even when the consumer is paused at a yield", async () => {
      let closed = false
      const server = await serve((_hit, response) => {
        response.on("close", () => {
          closed = true
        })
        response.write("first")
      })
      const iterator = local()
        .stream(`${server.origin}/`, { timeoutMs: 100 })
        [Symbol.asyncIterator]()
      expect((await iterator.next()).done).toBe(false)
      await vi.waitFor(() => expect(closed).toBe(true))
      expect(await failure(iterator.next())).toMatchObject({ timedOut: true })
    })

    it("refuses a partial response that ends early", async () => {
      const server = await serve((_hit, response) => {
        response.writeHead(200, { "content-length": "100" })
        response.write("first")
        setImmediate(() => response.destroy())
      })
      const error = await failure(consume(local().stream(`${server.origin}/`)))
      expect(error).toBeInstanceOf(OutboundHttpError)
      expect(error.retryable).toBe(true)
    })

    it.each([400, 401, 403, 408, 429, 500, 503])(
      "classifies %i without retaining a provider error body",
      async (status) => {
        const server = await serve((_hit, response) => {
          response.writeHead(status, { "retry-after": "8" })
          response.end("private prompt from provider")
        })
        const error = await failure(
          consume(local().stream(`${server.origin}/`))
        )
        expect(error).toMatchObject({
          status,
          retryable: status >= 500 || [408, 429].includes(status),
        })
        expect(error.body).toBeUndefined()
        expect(error.message).not.toContain("private prompt")
        expect(error.retryAfterMs).toBe(
          [403, 429, 503].includes(status) ? 8_000 : undefined
        )
      }
    )

    it.each(["garbage", "-1", "0.5", "1e3", "NaN", "Infinity"])(
      "ignores invalid Retry-After %s",
      async (value) => {
        const server = await serve((_hit, response) => {
          response.writeHead(429, { "retry-after": value })
          response.end()
        })
        const error = await failure(
          consume(local().stream(`${server.origin}/`))
        )
        expect(error.retryAfterMs).toBeUndefined()
      }
    )

    it("bounds very long Retry-After and accepts an HTTP date", async () => {
      let value = "999999999999999999"
      const server = await serve((_hit, response) => {
        response.writeHead(503, { "retry-after": value })
        response.end()
      })
      const long = await failure(consume(local().stream(`${server.origin}/`)))
      expect(long.retryAfterMs).toBe(outboundHttpConfig.maxRetryAfterMs)
      value = new Date(Date.now() + 30_000).toUTCString()
      const dated = await failure(consume(local().stream(`${server.origin}/`)))
      expect(dated.retryAfterMs).toBeGreaterThan(28_000)
      expect(dated.retryAfterMs).toBeLessThanOrEqual(30_000)
    })

    it("shares the host circuit with buffered calls", async () => {
      const server = await serve((_hit, response) => {
        response.writeHead(503)
        response.end()
      })
      const client = local()
      for (let call = 0; call < LIMITS.circuitFailureThreshold; call += 1) {
        await failure(consume(client.stream(`${server.origin}/`)))
      }
      const error = await failure(client.request(`${server.origin}/`))
      expect(error.message).toContain("circuit is open")
      expect(server.hits).toHaveLength(LIMITS.circuitFailureThreshold)
    })

    it.each(["anthropic", "openai"] as const)(
      "closes a half-open host circuit after a complete %s provider response",
      async (vendor) => {
        let failing = true
        const payloads =
          vendor === "anthropic"
            ? [
                {
                  type: "message_start",
                  message: { usage: { input_tokens: 2, output_tokens: 0 } },
                },
                {
                  type: "content_block_start",
                  index: 0,
                  content_block: { type: "text", text: "" },
                },
                {
                  type: "content_block_delta",
                  index: 0,
                  delta: { type: "text_delta", text: "ok" },
                },
                { type: "content_block_stop", index: 0 },
                {
                  type: "message_delta",
                  delta: { stop_reason: "end_turn" },
                  usage: { output_tokens: 1 },
                },
                { type: "message_stop" },
              ]
            : [
                { type: "response.output_text.delta", delta: "ok" },
                {
                  type: "response.completed",
                  response: {
                    usage: { input_tokens: 2, output_tokens: 1 },
                  },
                },
              ]
        const server = await serve((_hit, response) => {
          if (failing) {
            response.writeHead(503)
            response.end()
          } else {
            response.writeHead(200, { "content-type": "text/event-stream" })
            response.end(
              payloads
                .map((payload) => `data: ${JSON.stringify(payload)}\n\n`)
                .join("")
            )
          }
        })
        const client = OutboundHttp.forTests({
          loopback: true,
          http: true,
          limits: { ...LIMITS, circuitFailureThreshold: 1, circuitOpenMs: 20 },
        })
        await failure(client.request(`${server.origin}/`))
        const refused = await failure(client.request(`${server.origin}/`))
        expect(refused.message).toContain("circuit is open")
        await new Promise<void>((resolve) => setTimeout(resolve, 25))
        failing = false
        const transport = {
          stream: (
            _url: string,
            options: Parameters<OutboundHttp["stream"]>[1]
          ) => client.stream(`${server.origin}/`, options),
        }
        const provider =
          vendor === "anthropic"
            ? new AnthropicProvider(transport, "test-key")
            : new OpenAiProvider(transport, "test-key")
        const input: ProviderRequest = {
          model: vendor === "anthropic" ? "claude-opus-5-6" : "gpt-6.2-sol",
          params: {},
          system: "test",
          messages: [{ role: "user", content: "test" }],
          tools: [],
          maxOutputTokens: 16,
        }
        const events = []
        for await (const event of provider.run(
          input,
          new AbortController().signal
        ))
          events.push(event)
        expect(
          events
            .filter((event) => event.type !== "usage")
            .map((event) => event.type)
        ).toEqual(["text", "done"])
        // A successfully closed circuit admits both together. If the adapter
        // returned before HTTP EOF, only one half-open probe could proceed.
        const responses = await Promise.all([
          client.request(`${server.origin}/`),
          client.request(`${server.origin}/`),
        ])
        expect(responses.map((response) => response.status)).toEqual([200, 200])
      }
    )

    it("does not erase earlier failures when a stream is cancelled", async () => {
      let cancelling = false
      const server = await serve((_hit, response) => {
        if (cancelling) response.write("first")
        else {
          response.writeHead(503)
          response.end()
        }
      })
      const client = local()
      for (let call = 1; call < LIMITS.circuitFailureThreshold; call += 1) {
        await failure(consume(client.stream(`${server.origin}/`)))
      }
      cancelling = true
      const controller = new AbortController()
      const iterator = client
        .stream(`${server.origin}/`, { signal: controller.signal })
        [Symbol.asyncIterator]()
      expect((await iterator.next()).done).toBe(false)
      controller.abort()
      expect(await failure(iterator.next())).toMatchObject({ aborted: true })
      cancelling = false
      await failure(consume(client.stream(`${server.origin}/`)))
      const error = await failure(consume(client.stream(`${server.origin}/`)))
      expect(error.message).toContain("circuit is open")
      expect(server.hits).toHaveLength(LIMITS.circuitFailureThreshold + 1)
    })

    it("never echoes invalid header values or a request body", async () => {
      const server = await serve((_hit, response) => response.end())
      const error = await failure(
        consume(
          local().stream(`${server.origin}/?token=hidden-query`, {
            headers: { authorization: "private-header\ninvalid" },
            body: "private-prompt",
          })
        )
      )
      expect(error.retryable).toBe(false)
      expect(error.message).not.toMatch(/private|hidden-query/)
      expect(server.hits).toHaveLength(0)
    })

    it("refuses inside a tenant scope before reaching the peer", async () => {
      const server = await serve((_hit, response) => response.end())
      const call = TenantStorage.run(
        {
          workspaceId: "0192f3a1-7c4e-7b1a-9d2e-5f60a8b3c411",
          db: {} as never,
        },
        () => consume(local().stream(`${server.origin}/`))
      )
      await expect(call).rejects.toBeInstanceOf(OutboundInScopeError)
      expect(server.hits).toHaveLength(0)
    })
  })
})
