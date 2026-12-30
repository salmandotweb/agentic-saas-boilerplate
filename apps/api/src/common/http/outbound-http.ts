import type { LookupAddress } from "node:dns"
import { lookup } from "node:dns/promises"
import {
  type IncomingHttpHeaders,
  type IncomingMessage,
  request as httpRequest,
} from "node:http"
import { request as httpsRequest } from "node:https"
import { isIP, type LookupFunction } from "node:net"

import { Injectable, Logger } from "@nestjs/common"
import { scrubUrl } from "@acme/shared/logging"

import { TenantStorage } from "../tenant/tenant.storage.js"

import { addressRefusal, isLoopback } from "./address-policy.js"
import { HostCircuits } from "./host-circuits.js"
import {
  outboundHttpConfig,
  type OutboundLimits,
} from "./outbound-http.config.js"

export type OutboundMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE"

export interface OutboundRequest {
  method?: OutboundMethod
  headers?: Record<string, string>
  /** Already serialised; the cap is measured in UTF-8 bytes. */
  body?: string
  /**
   * The whole call, the name's lookup included. Lowered to
   * `totalTimeoutMs`: a caller may ask for less, never for more.
   */
  timeoutMs?: number
}

export interface OutboundStreamRequest extends OutboundRequest {
  /** Cancellation closes the socket, including while awaiting headers. */
  signal?: AbortSignal
  /** Whole stream including DNS, capped at `streamMaxTimeoutMs`. */
  timeoutMs?: number
}

export interface OutboundResponse {
  status: number
  headers: IncomingHttpHeaders
  body: string
  /** `hostname[:port]`, as the circuit and the log line name it. */
  host: string
  bytes: number
  durationMs: number
}

/**
 * Every refusal and every failed call. `retryable` is what a queue
 * processor reads to choose between a retry and `UnrecoverableError`: a
 * refused address, a malformed request, a redirect, an oversized answer and
 * a `4xx` the peer meant are the caller's own problem, while a timeout, a
 * reset, a `408`, a `429` and a `5xx` may pass. The message names the
 * method, the host and the path, never the query, the userinfo, a header or
 * the body.
 */
export class OutboundHttpError extends Error {
  /** The status when the peer answered; absent when it never did. */
  readonly status: number | undefined
  /** The first `maxErrorBodyBytes` of a failed answer's body, never more. */
  readonly body: string | undefined
  /**
   * The open circuit's remaining wait, or a bounded Retry-After from a
   * 403/429/503 response. Absent when the peer supplies no valid delay.
   */
  readonly retryAfterMs: number | undefined
  readonly aborted: boolean
  readonly timedOut: boolean

  constructor(
    message: string,
    /** False when a later attempt cannot change the answer. */
    readonly retryable: boolean,
    details: {
      status?: number
      body?: string
      retryAfterMs?: number
      aborted?: boolean
      timedOut?: boolean
    } = {}
  ) {
    super(message)
    this.name = "OutboundHttpError"
    this.status = details.status
    this.body = details.body
    this.retryAfterMs = details.retryAfterMs
    this.aborted = details.aborted ?? false
    this.timedOut = details.timedOut ?? false
  }
}

/**
 * `OutboundHttp` called inside a tenant scope: the scope holds a pooled
 * connection, and a call out of the process would hold it across the
 * network's latency (architecture 02 § Reaching the database). Make the call
 * before the scope opens or after it commits — mail goes from
 * `MailProcessor`, which opens none.
 */
export class OutboundInScopeError extends Error {
  constructor() {
    super(
      "OutboundHttp was called inside a tenant scope, which would hold its pooled connection across the call"
    )
    this.name = "OutboundInScopeError"
  }
}

/** What the test seam may relax; production code never builds one. */
export interface OutboundTestPolicy {
  /** Also admit loopback (`127.0.0.0/8`, `::1`), where a spec's server listens. */
  loopback?: boolean
  /** Also admit plain `http:`, which that server speaks. */
  http?: boolean
  /** Lower limits, so a timeout, a cap or a circuit is reached in milliseconds. */
  limits?: Partial<OutboundLimits>
}

interface Policy {
  loopback: boolean
  schemes: readonly string[]
  limits: OutboundLimits
}

/** The one policy a running app has: public addresses over `https:` only. */
const PUBLIC_HTTPS_ONLY: Policy = {
  loopback: false,
  schemes: ["https:"],
  limits: outboundHttpConfig,
}

/** Every address that passed the policy, in the resolver's order; never none. */
type Pinned = [LookupAddress, ...LookupAddress[]]

/** When the call began, and the total it has: the caller's, or the limit. */
interface Clock {
  startedAt: number
  totalMs: number
}

interface Target {
  url: URL
  /** Without the brackets an IPv6 literal carries in a URL. */
  hostname: string
  host: string
  secure: boolean
  method: OutboundMethod
  /** `POST api.resend.com/emails`: what every message and log line names. */
  label: string
}

/**
 * The one way `api` and `worker` call out of the process (architecture 07 §
 * Outbound requests; the lint rule in `apps/api/eslint.config.js` refuses
 * every other client): Resend's mail, the OAuth exchanges and the model
 * providers' calls.
 *
 * - **Public addresses only.** The name is resolved here, every address it
 *   resolves to is checked against `address-policy.ts`, and the request
 *   fails if any is refused; an address literal in the URL is checked the
 *   same way. The connection is then made only to the addresses that were
 *   checked — the socket's lookup is pinned to them, and Node tries each in
 *   turn as it would a fresh answer — so a second DNS answer cannot swap in
 *   another between the check and the connect (DNS rebinding). TLS still
 *   verifies the certificate against the hostname.
 * - **`https:` only**, and no userinfo in the URL.
 * - **A connect and a total timeout**: `connectTimeoutMs` for the name, the
 *   socket and the TLS handshake, `totalTimeoutMs` for the whole call, the
 *   lookup included; a caller's lower `timeoutMs` bounds all of it.
 * - **A size cap** both ways: a request body over `maxRequestBytes` is
 *   refused before any I/O, and a response over `maxResponseBytes` is
 *   refused as soon as it is known to be — never buffered whole. A stream
 *   is read as it arrives and has its own, `streamMaxResponseBytes`.
 * - **No redirects.** A `3xx` is a failure: following it would re-open every
 *   check above against an address the peer chose.
 * - **A circuit breaker per host** (`HostCircuits`). A call its open circuit
 *   refuses is never made, and its error says when to try again
 *   (`retryAfterMs`).
 * - **Never inside a tenant scope** (`OutboundInScopeError`).
 *
 * It does not retry: a caller on a queue retries through BullMQ's backoff,
 * reading `OutboundHttpError.retryable`.
 */
@Injectable()
export class OutboundHttp {
  private readonly logger = new Logger(OutboundHttp.name)
  private policy: Policy = PUBLIC_HTTPS_ONLY
  private circuits = new HostCircuits(PUBLIC_HTTPS_ONLY.limits)

  /**
   * The test seam, and the only way to relax the policy: a client that also
   * admits loopback and plain `http:` and runs on lower limits, so a spec
   * can point it at a server it started on this machine. The lint rule
   * refuses `OutboundHttp.forTests` outside `*.spec.ts` and `test/**`.
   */
  static forTests(policy: OutboundTestPolicy = {}): OutboundHttp {
    const client = new OutboundHttp()
    client.policy = {
      loopback: policy.loopback ?? false,
      schemes: policy.http ? ["https:", "http:"] : ["https:"],
      limits: { ...outboundHttpConfig, ...policy.limits },
    }
    client.circuits = new HostCircuits(client.policy.limits)
    return client
  }

  async request(
    url: string,
    init: OutboundRequest = {}
  ): Promise<OutboundResponse> {
    if (TenantStorage.current()) throw new OutboundInScopeError()
    const target = this.target(url, init)
    if (!this.circuits.admit(target.host)) {
      throw new OutboundHttpError(
        `${target.label} is not attempted: ${target.host} failed its last calls, so its circuit is open`,
        true,
        { retryAfterMs: this.circuits.retryAfter(target.host) }
      )
    }
    try {
      const { totalTimeoutMs } = this.policy.limits
      const clock: Clock = {
        startedAt: Date.now(),
        totalMs: Math.min(init.timeoutMs ?? totalTimeoutMs, totalTimeoutMs),
      }
      const pinned = await this.pin(target, clock)
      const response = await this.exchange(target, pinned, init, clock)
      this.circuits.succeeded(target.host)
      this.logger.debug(
        {
          method: target.method,
          host: target.host,
          status: response.status,
          duration_ms: response.durationMs,
          bytes: response.bytes,
        },
        "outbound request"
      )
      return response
    } catch (error) {
      if (error instanceof OutboundHttpError && !error.retryable) {
        this.circuits.succeeded(target.host)
      } else {
        this.circuits.failed(target.host)
      }
      throw error
    }
  }

  /**
   * Delivers bytes as they arrive, with the same egress policy as request().
   * An early return closes the socket; neither that nor explicit cancellation
   * counts as a failed host. No response body or abort reason is logged.
   */
  async *stream(
    url: string,
    init: OutboundStreamRequest = {}
  ): AsyncIterable<Uint8Array> {
    if (TenantStorage.current()) throw new OutboundInScopeError()
    const target = this.target(url, init)
    if (init.signal?.aborted) throw aborted(target)
    if (!this.circuits.admit(target.host)) {
      throw new OutboundHttpError(
        `${target.label} is not attempted: ${target.host} failed its last calls, so its circuit is open`,
        true,
        { retryAfterMs: this.circuits.retryAfter(target.host) }
      )
    }
    let settled = false
    try {
      const { streamTotalTimeoutMs, streamMaxTimeoutMs } = this.policy.limits
      const requested = init.timeoutMs ?? streamTotalTimeoutMs
      if (!Number.isFinite(requested) || requested <= 0) {
        throw new OutboundHttpError(
          `${target.label} is refused: its timeout must be a positive number`,
          false
        )
      }
      const clock: Clock = {
        startedAt: Date.now(),
        totalMs: Math.min(requested, streamMaxTimeoutMs),
      }
      const pinned = await this.pin(target, clock, init.signal)
      if (init.signal?.aborted) throw aborted(target)
      yield* this.streamExchange(target, pinned, init, clock)
      settled = true
      this.circuits.succeeded(target.host)
    } catch (error) {
      settled = true
      if (error instanceof OutboundHttpError && error.aborted) {
        this.circuits.abandoned(target.host)
      } else if (error instanceof OutboundHttpError && !error.retryable) {
        this.circuits.succeeded(target.host)
      } else {
        this.circuits.failed(target.host)
      }
      throw error
    } finally {
      if (!settled) this.circuits.abandoned(target.host)
    }
  }

  /** Parses the URL and applies the scheme and body rules; no I/O. */
  private target(url: string, init: OutboundRequest): Target {
    const method = init.method ?? "GET"
    let parsed: URL
    try {
      parsed = new URL(url)
    } catch {
      // Never echoed: a URL may carry a secret in its query or userinfo.
      throw new OutboundHttpError(
        `${method} to a URL that cannot be parsed`,
        false
      )
    }
    const label = `${method} ${parsed.host}${scrubUrl(parsed.pathname)}`
    if (parsed.username || parsed.password) {
      throw new OutboundHttpError(
        `${label} is refused: the URL carries credentials`,
        false
      )
    }
    if (!this.policy.schemes.includes(parsed.protocol)) {
      throw new OutboundHttpError(
        `${label} is refused: ${parsed.protocol} is not https:`,
        false
      )
    }
    if (init.body !== undefined) {
      const size = Buffer.byteLength(init.body, "utf8")
      const cap = this.policy.limits.maxRequestBytes
      if (size > cap) {
        throw new OutboundHttpError(
          `${label} is refused: its body is ${size} bytes, over the ${cap} byte cap`,
          false
        )
      }
    }
    const hostname = parsed.hostname.replace(/^\[(.*)\]$/, "$1")
    return {
      url: parsed,
      hostname,
      host: parsed.host,
      secure: parsed.protocol === "https:",
      method,
      label,
    }
  }

  /**
   * The addresses this request may connect to: the URL's literal, or every
   * address the name resolves to, once each has passed the policy — mixed
   * answers refused whole, since any of them could be the one a later lookup
   * returns. All of them, in the resolver's order, so a host with one
   * address down is still reached on the next, as it would be unpinned.
   */
  private async pin(
    target: Target,
    clock: Clock,
    signal?: AbortSignal
  ): Promise<Pinned> {
    const literal = isIP(target.hostname)
    const addresses = literal
      ? [{ address: target.hostname, family: literal }]
      : await this.resolve(target, clock, signal)
    for (const { address } of addresses) {
      const refusal = this.refusalOf(address)
      if (refusal) {
        throw new OutboundHttpError(
          `${target.label} is refused: ${literal ? "it names" : `${target.hostname} resolves to`} ${address}, which is ${refusal}`,
          false
        )
      }
    }
    const [first, ...rest] = addresses
    if (!first) {
      throw new OutboundHttpError(
        `${target.label} failed: ${target.hostname} resolved to no address`,
        true
      )
    }
    return [first, ...rest]
  }

  private refusalOf(address: string): string | undefined {
    if (this.policy.loopback && isLoopback(address)) return undefined
    return addressRefusal(address)
  }

  /**
   * Every address the name resolves to, within the connect budget or what
   * is left of the call's total, whichever runs out first.
   */
  private async resolve(
    target: Target,
    clock: Clock,
    signal?: AbortSignal
  ): Promise<LookupAddress[]> {
    const connectLeft = this.connectBudget(clock.startedAt)
    const totalLeft = totalBudget(clock)
    const [budget, limitMs] =
      totalLeft < connectLeft
        ? [totalLeft, clock.totalMs]
        : [connectLeft, this.policy.limits.connectTimeoutMs]
    let timer: NodeJS.Timeout | undefined
    let onAbort: (() => void) | undefined
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            new OutboundHttpError(
              `${target.label} failed: ${target.hostname} did not resolve within ${limitMs} ms`,
              true,
              { timedOut: true }
            )
          ),
        budget
      )
    })
    const cancelled = new Promise<never>((_, reject) => {
      onAbort = () => reject(aborted(target))
      if (signal?.aborted) onAbort()
      else signal?.addEventListener("abort", onAbort, { once: true })
    })
    try {
      return await Promise.race([
        lookup(target.hostname, { all: true }),
        expired,
        cancelled,
      ])
    } catch (error) {
      if (error instanceof OutboundHttpError) throw error
      // A resolver timeout passes later; NXDOMAIN may too, after a deploy.
      throw new OutboundHttpError(
        `${target.label} failed: ${target.hostname} did not resolve (${describe(error)})`,
        true
      )
    } finally {
      clearTimeout(timer)
      if (onAbort) signal?.removeEventListener("abort", onAbort)
    }
  }

  /** What is left of `connectTimeoutMs` since the call began. */
  private connectBudget(startedAt: number): number {
    return Math.max(
      0,
      this.policy.limits.connectTimeoutMs - (Date.now() - startedAt)
    )
  }

  private async *streamExchange(
    target: Target,
    pinned: Pinned,
    init: OutboundStreamRequest,
    clock: Clock
  ): AsyncIterable<Uint8Array> {
    const { limits } = this.policy
    const send = target.secure ? httpsRequest : httpRequest
    let request: ReturnType<typeof send> | undefined
    let response: IncomingMessage | undefined
    let failure: OutboundHttpError | undefined
    let rejectHeaders: (error: OutboundHttpError) => void = () => {}
    let resolveHeaders: (answer: IncomingMessage) => void = () => {}
    const headers = new Promise<IncomingMessage>((resolve, reject) => {
      resolveHeaders = resolve
      rejectHeaders = reject
    })
    const timers: NodeJS.Timeout[] = []
    const fail = (error: OutboundHttpError) => {
      if (failure) return
      failure = error
      timers.forEach(clearTimeout)
      rejectHeaders(error)
      request?.destroy()
      response?.destroy(error)
    }
    const onAbort = () => fail(aborted(target))
    const totalTimer = setTimeout(
      () =>
        fail(
          new OutboundHttpError(
            `${target.label} failed: no complete answer within ${clock.totalMs} ms`,
            true,
            { timedOut: true }
          )
        ),
      totalBudget(clock)
    )
    const connectTimer = setTimeout(
      () =>
        fail(
          new OutboundHttpError(
            `${target.label} failed: no connection within ${limits.connectTimeoutMs} ms`,
            true,
            { timedOut: true }
          )
        ),
      this.connectBudget(clock.startedAt)
    )
    timers.push(totalTimer, connectTimer)
    init.signal?.addEventListener("abort", onAbort, { once: true })

    try {
      try {
        request = send({
          protocol: target.url.protocol,
          hostname: target.hostname,
          port: target.url.port || undefined,
          path: `${target.url.pathname}${target.url.search}`,
          method: target.method,
          headers: {
            ...init.headers,
            ...(init.body === undefined
              ? {}
              : { "content-length": Buffer.byteLength(init.body, "utf8") }),
          },
          agent: false,
          lookup: pinnedTo(pinned),
        })
        request.on("error", (error) =>
          fail(
            new OutboundHttpError(
              `${target.label} failed: ${safeNetworkCode(error)}`,
              true
            )
          )
        )
        request.once("socket", (socket) => {
          socket.once(target.secure ? "secureConnect" : "connect", () =>
            clearTimeout(connectTimer)
          )
        })
        request.once("response", (answer) => {
          response = answer
          // Handle errors even while the consumer is paused at a yield.
          answer.on("error", () => {})
          clearTimeout(connectTimer)
          resolveHeaders(answer)
        })
        if (init.signal?.aborted) onAbort()
        else request.end(init.body)
      } catch {
        fail(
          new OutboundHttpError(
            `${target.label} is refused: its request options are invalid`,
            false
          )
        )
      }
      response = await headers
      const status = response.statusCode ?? 0
      if (status >= 300 && status < 400) {
        throw new OutboundHttpError(
          `${target.label} is refused: it answered ${status}, and redirects are not followed`,
          false,
          { status }
        )
      }
      if (status < 200 || status >= 300) {
        // Provider bodies may echo prompts or credentials. Classification
        // needs only the status and delay, so never retain a streamed error.
        throw new OutboundHttpError(
          `${target.label} answered ${status}`,
          status >= 500 ||
            outboundHttpConfig.retryableStatuses.includes(status),
          { status, retryAfterMs: retryAfter(response, limits.maxRetryAfterMs) }
        )
      }
      const overCap = () =>
        new OutboundHttpError(
          `${target.label} is refused: its answer is over the ${limits.streamMaxResponseBytes} byte cap`,
          false,
          { status }
        )
      const declared = Number(response.headers["content-length"])
      if (
        Number.isFinite(declared) &&
        declared > limits.streamMaxResponseBytes
      ) {
        throw overCap()
      }
      let bytes = 0
      for await (const chunk of response as AsyncIterable<Buffer>) {
        if (failure) throw failure
        bytes += chunk.byteLength
        if (bytes > limits.streamMaxResponseBytes) throw overCap()
        yield chunk
      }
      if (failure) throw failure
      if (!response.complete) {
        throw new OutboundHttpError(
          `${target.label} failed: the answer ended early`,
          true,
          { status }
        )
      }
      this.logger.debug(
        {
          method: target.method,
          host: target.host,
          status,
          duration_ms: Date.now() - clock.startedAt,
          bytes,
        },
        "outbound stream"
      )
    } catch (error) {
      if (failure) throw failure
      if (error instanceof OutboundHttpError) throw error
      throw new OutboundHttpError(
        `${target.label} failed: ${safeNetworkCode(error)}`,
        true,
        { status: response?.statusCode }
      )
    } finally {
      timers.forEach(clearTimeout)
      init.signal?.removeEventListener("abort", onAbort)
      response?.destroy()
      request?.destroy()
    }
  }

  /**
   * One request on a fresh socket to the pinned addresses. Settles once: the
   * first of an answer, a refusal, a failure or a timer wins, and anything
   * but an answer destroys the request.
   */
  private exchange(
    target: Target,
    pinned: Pinned,
    init: OutboundRequest,
    clock: Clock
  ): Promise<OutboundResponse> {
    const { limits } = this.policy
    const { startedAt, totalMs } = clock

    return new Promise<OutboundResponse>((resolve, reject) => {
      let settled = false
      const timers: NodeJS.Timeout[] = []
      let destroy = () => {}
      const settle = (outcome: OutboundResponse | OutboundHttpError) => {
        if (settled) return
        settled = true
        timers.forEach(clearTimeout)
        if (outcome instanceof OutboundHttpError) {
          destroy()
          reject(outcome)
        } else {
          resolve(outcome)
        }
      }
      const failed = (error: unknown) =>
        settle(
          new OutboundHttpError(
            `${target.label} failed: ${describe(error)}`,
            true
          )
        )
      // The total first: when both fall due together, it names the limit.
      const totalTimer = setTimeout(
        () =>
          settle(
            new OutboundHttpError(
              `${target.label} failed: no complete answer within ${totalMs} ms`,
              true,
              { timedOut: true }
            )
          ),
        totalBudget(clock)
      )
      const connectTimer = setTimeout(
        () =>
          settle(
            new OutboundHttpError(
              `${target.label} failed: no connection within ${limits.connectTimeoutMs} ms`,
              true,
              { timedOut: true }
            )
          ),
        this.connectBudget(startedAt)
      )
      timers.push(totalTimer, connectTimer)

      const send = target.secure ? httpsRequest : httpRequest
      let request: ReturnType<typeof send>
      try {
        request = send({
          protocol: target.url.protocol,
          hostname: target.hostname,
          port: target.url.port || undefined,
          path: `${target.url.pathname}${target.url.search}`,
          method: target.method,
          headers: {
            ...init.headers,
            ...(init.body === undefined
              ? {}
              : { "content-length": Buffer.byteLength(init.body, "utf8") }),
          },
          // A fresh socket per call, connected to an address `pin` checked.
          agent: false,
          lookup: pinnedTo(pinned),
        })
      } catch (error) {
        // Node refuses a malformed header before any I/O.
        settle(
          new OutboundHttpError(
            `${target.label} is refused: ${describe(error)}`,
            false
          )
        )
        return
      }
      destroy = () => request.destroy()

      request.on("error", failed)
      request.once("socket", (socket) => {
        socket.once(target.secure ? "secureConnect" : "connect", () =>
          clearTimeout(connectTimer)
        )
      })
      request.once("response", (response: IncomingMessage) => {
        clearTimeout(connectTimer)
        this.read(target, response, startedAt, settle)
        response.on("error", failed)
      })
      request.end(init.body)
    })
  }

  /**
   * Reads the answer within the size cap and settles with it. A success
   * over the cap is refused, not truncated — half a JSON body is not an
   * answer, and a peer that oversends will oversend again. A failure over
   * the cap is its status all the same, with the head of what was read.
   */
  private read(
    target: Target,
    response: IncomingMessage,
    startedAt: number,
    settle: (outcome: OutboundResponse | OutboundHttpError) => void
  ): void {
    const { limits } = this.policy
    const status = response.statusCode ?? 0
    const succeeded = status >= 200 && status < 300
    if (status >= 300 && status < 400) {
      response.destroy()
      settle(
        new OutboundHttpError(
          `${target.label} is refused: it answered ${status}, and redirects are not followed`,
          false,
          { status }
        )
      )
      return
    }
    const failedWith = (body: Buffer) =>
      new OutboundHttpError(
        `${target.label} answered ${status}`,
        status >= 500 || outboundHttpConfig.retryableStatuses.includes(status),
        {
          status,
          body: body.subarray(0, limits.maxErrorBodyBytes).toString("utf8"),
          retryAfterMs: retryAfter(response, limits.maxRetryAfterMs),
        }
      )
    const overCap = (head: Buffer) => {
      response.destroy()
      settle(
        succeeded
          ? new OutboundHttpError(
              `${target.label} is refused: its answer is over the ${limits.maxResponseBytes} byte cap`,
              false,
              { status }
            )
          : failedWith(head)
      )
    }

    const declared = Number(response.headers["content-length"])
    if (Number.isFinite(declared) && declared > limits.maxResponseBytes) {
      overCap(Buffer.alloc(0))
      return
    }
    const chunks: Buffer[] = []
    let bytes = 0
    response.on("data", (chunk: Buffer) => {
      bytes += chunk.byteLength
      if (bytes > limits.maxResponseBytes) {
        overCap(Buffer.concat([...chunks, chunk]))
        return
      }
      chunks.push(chunk)
    })
    response.once("end", () => {
      const body = Buffer.concat(chunks)
      if (!succeeded) {
        settle(failedWith(body))
        return
      }
      settle({
        status,
        headers: response.headers,
        body: body.toString("utf8"),
        host: target.host,
        bytes,
        durationMs: Date.now() - startedAt,
      })
    })
    response.once("close", () => {
      if (!response.complete) {
        settle(
          new OutboundHttpError(
            `${target.label} failed: the answer ended early`,
            true,
            { status }
          )
        )
      }
    })
  }
}

/**
 * The socket's lookup, answering with the addresses that were checked
 * whatever it is asked, so Node never resolves the name a second time. Node
 * asks for every address (`all`) when it may try several, and then tries
 * each in turn until one connects; asked for one, it gets the first.
 */
function pinnedTo(pinned: Pinned): LookupFunction {
  const [first] = pinned
  return (_hostname, options, callback) => {
    if (options.all) callback(null, pinned)
    else callback(null, first.address, first.family)
  }
}

/** What is left of the call's total since it began. */
function totalBudget({ startedAt, totalMs }: Clock): number {
  return Math.max(0, totalMs - (Date.now() - startedAt))
}

function aborted(target: Target): OutboundHttpError {
  return new OutboundHttpError(`${target.label} was cancelled`, false, {
    aborted: true,
  })
}

/** Network error messages can contain peer-controlled text; keep only a code. */
function safeNetworkCode(error: unknown): string {
  if (!(error instanceof Error)) return "network error"
  const code = (error as NodeJS.ErrnoException).code
  return code && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : "network error"
}

/** Retry-After is either nonnegative integer seconds or an HTTP date. */
function retryAfter(
  response: IncomingMessage,
  maximumMs: number
): number | undefined {
  if (![403, 429, 503].includes(response.statusCode ?? 0)) return undefined
  if (response.headers["x-ratelimit-remaining"] === "0") {
    const reset = response.headers["x-ratelimit-reset"]
    if (typeof reset === "string" && /^\d{1,13}$/.test(reset))
      return Math.min(Math.max(0, Number(reset) * 1000 - Date.now()), maximumMs)
  }
  const raw = response.headers["retry-after"]
  if (typeof raw !== "string" || raw.length > 128) return undefined
  const value = raw.trim()
  if (/^\d+$/.test(value)) {
    const seconds = Number(value)
    return Number.isFinite(seconds)
      ? Math.min(seconds * 1_000, maximumMs)
      : undefined
  }
  if (
    !/^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/.test(
      value
    )
  ) {
    return undefined
  }
  const date = Date.parse(value)
  return Number.isFinite(date)
    ? Math.min(Math.max(0, date - Date.now()), maximumMs)
    : undefined
}

/** A socket error's code and message, without the stack. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error)
  const code = (error as NodeJS.ErrnoException).code
  return code && !error.message.includes(code)
    ? `${code}: ${error.message}`
    : error.message
}
