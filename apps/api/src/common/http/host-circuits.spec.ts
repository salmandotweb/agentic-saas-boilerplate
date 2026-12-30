import { HostCircuits } from "./host-circuits.js"

const LIMITS = { circuitFailureThreshold: 3, circuitOpenMs: 1_000 }
const HOST = "api.resend.com"

describe("HostCircuits", () => {
  let now = 0
  let circuits: HostCircuits

  beforeEach(() => {
    now = 0
    circuits = new HostCircuits(LIMITS, () => now)
  })

  const failTimes = (count: number) => {
    for (let index = 0; index < count; index += 1) circuits.failed(HOST)
  }

  it("admits a host it knows nothing about", () => {
    expect(circuits.admit(HOST)).toBe(true)
  })

  it("stays closed below the threshold", () => {
    failTimes(LIMITS.circuitFailureThreshold - 1)
    expect(circuits.admit(HOST)).toBe(true)
  })

  it("opens at the threshold and refuses until the wait has passed", () => {
    failTimes(LIMITS.circuitFailureThreshold)
    expect(circuits.admit(HOST)).toBe(false)
    now = LIMITS.circuitOpenMs - 1
    expect(circuits.admit(HOST)).toBe(false)
  })

  it("lets one trial through once the wait has passed, and only one", () => {
    failTimes(LIMITS.circuitFailureThreshold)
    now = LIMITS.circuitOpenMs
    expect(circuits.admit(HOST)).toBe(true)
    expect(circuits.admit(HOST)).toBe(false)
  })

  it("closes when the trial is answered", () => {
    failTimes(LIMITS.circuitFailureThreshold)
    now = LIMITS.circuitOpenMs
    circuits.admit(HOST)
    circuits.succeeded(HOST)
    expect(circuits.admit(HOST)).toBe(true)
    // The count starts again from nothing.
    failTimes(LIMITS.circuitFailureThreshold - 1)
    expect(circuits.admit(HOST)).toBe(true)
  })

  it("releases a cancelled trial without erasing earlier failures", () => {
    failTimes(LIMITS.circuitFailureThreshold)
    now = LIMITS.circuitOpenMs
    expect(circuits.admit(HOST)).toBe(true)
    circuits.abandoned(HOST)
    expect(circuits.admit(HOST)).toBe(true)
    expect(circuits.admit(HOST)).toBe(false)
    circuits.failed(HOST)
    expect(circuits.admit(HOST)).toBe(false)
  })

  it("does not reset a closed circuit's failures on cancellation", () => {
    failTimes(LIMITS.circuitFailureThreshold - 1)
    circuits.abandoned(HOST)
    circuits.failed(HOST)
    expect(circuits.admit(HOST)).toBe(false)
  })

  it("opens again for a full wait when the trial fails", () => {
    failTimes(LIMITS.circuitFailureThreshold)
    now = LIMITS.circuitOpenMs
    circuits.admit(HOST)
    circuits.failed(HOST)
    now = LIMITS.circuitOpenMs * 2 - 1
    expect(circuits.admit(HOST)).toBe(false)
    now = LIMITS.circuitOpenMs * 2
    expect(circuits.admit(HOST)).toBe(true)
  })

  it("forgets the failures before an answer", () => {
    failTimes(LIMITS.circuitFailureThreshold - 1)
    circuits.succeeded(HOST)
    failTimes(LIMITS.circuitFailureThreshold - 1)
    expect(circuits.admit(HOST)).toBe(true)
  })

  describe("how long a refused call should wait", () => {
    it("is nothing on a closed circuit", () => {
      expect(circuits.retryAfter(HOST)).toBe(0)
      failTimes(LIMITS.circuitFailureThreshold - 1)
      expect(circuits.retryAfter(HOST)).toBe(0)
    })

    it("is what is left of an open circuit's wait", () => {
      failTimes(LIMITS.circuitFailureThreshold)
      expect(circuits.retryAfter(HOST)).toBe(LIMITS.circuitOpenMs)
      now = 400
      expect(circuits.retryAfter(HOST)).toBe(LIMITS.circuitOpenMs - 400)
    })

    it("is a whole wait while the trial call is in flight", () => {
      failTimes(LIMITS.circuitFailureThreshold)
      now = LIMITS.circuitOpenMs + 5
      circuits.admit(HOST)
      expect(circuits.admit(HOST)).toBe(false)
      expect(circuits.retryAfter(HOST)).toBe(LIMITS.circuitOpenMs)
    })
  })

  it("keeps one host's circuit from another's", () => {
    failTimes(LIMITS.circuitFailureThreshold)
    expect(circuits.admit(HOST)).toBe(false)
    expect(circuits.admit("api.github.com")).toBe(true)
  })
})
