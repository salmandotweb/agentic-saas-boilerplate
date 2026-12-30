import type { OutboundLimits } from "./outbound-http.config.js"

interface HostCircuit {
  /** Retryable failures in a row since the last answer. */
  failures: number
  /** When the circuit last opened; `null` while it is closed. */
  openedAt: number | null
  /** A trial call is in flight on a circuit whose wait has run out. */
  trying: boolean
}

/**
 * A circuit breaker per host (architecture 07 § Outbound requests), so one
 * host that is down — Resend, an OAuth provider, a model provider — fails
 * its calls at once instead of holding a worker for every timeout.
 *
 * Closed, a host's calls go through and its retryable failures are counted;
 * `circuitFailureThreshold` in a row open it. Open, every call is refused
 * until `circuitOpenMs` has passed; then one trial call goes through, and
 * its answer closes the circuit or opens it again. Any answer from the host
 * — a `4xx` included — counts as the host being up. In memory, per process:
 * each worker judges a host by what it has seen.
 */
export class HostCircuits {
  private readonly hosts = new Map<string, HostCircuit>()

  constructor(
    private readonly limits: Pick<
      OutboundLimits,
      "circuitFailureThreshold" | "circuitOpenMs"
    >,
    private readonly now: () => number = Date.now
  ) {}

  /** Whether a call to `host` may go ahead now. */
  admit(host: string): boolean {
    const circuit = this.hosts.get(host)
    if (!circuit || circuit.openedAt === null) return true
    if (circuit.trying) return false
    if (this.now() - circuit.openedAt < this.limits.circuitOpenMs) return false
    circuit.trying = true
    return true
  }

  /**
   * How long until a call to `host` may go ahead: what is left of an open
   * circuit's wait, or a whole wait while its trial call is in flight, since
   * that call either closes the circuit or opens it for as long again. Zero
   * on a closed circuit. A caller on a queue waits this long instead of
   * spending an attempt on a call that is never made.
   */
  retryAfter(host: string): number {
    const circuit = this.hosts.get(host)
    if (!circuit || circuit.openedAt === null) return 0
    if (circuit.trying) return this.limits.circuitOpenMs
    return Math.max(
      0,
      circuit.openedAt + this.limits.circuitOpenMs - this.now()
    )
  }

  /** The host answered: its circuit closes. */
  succeeded(host: string): void {
    this.hosts.delete(host)
  }

  /** Caller cancellation says nothing about host health; release a trial. */
  abandoned(host: string): void {
    const circuit = this.hosts.get(host)
    if (circuit) circuit.trying = false
  }

  /**
   * The host did not answer, or answered that it could not serve the call
   * now (a `5xx`, a `408` or a `429`): count it, and open the circuit at
   * the threshold or when a trial call fails.
   */
  failed(host: string): void {
    const circuit = this.hosts.get(host) ?? {
      failures: 0,
      openedAt: null,
      trying: false,
    }
    circuit.failures += 1
    if (
      circuit.trying ||
      circuit.failures >= this.limits.circuitFailureThreshold
    ) {
      circuit.openedAt = this.now()
      circuit.trying = false
    }
    this.hosts.set(host, circuit)
  }
}
