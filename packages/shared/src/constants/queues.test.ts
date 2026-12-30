import { describe, expect, it } from "vitest"

import { JOBS, QUEUE_NAMES, QUEUES } from "./queues.js"

describe("QUEUES", () => {
  // A queue with no processor behind it is a place work goes to die, so a
  // name joins this list in the change that registers its processor.
  it("declares the mail, AI, billing, chat and maintenance queues, each with a processor", () => {
    expect(Object.values(QUEUES)).toEqual([
      "mail",
      "ai",
      "billing",
      "chat",
      "maintenance",
    ])
  })

  it("spells the mail queue the way the bullmq schema does", () => {
    expect(QUEUES.MAIL).toBe("mail")
    expect(Object.values(QUEUES)).not.toContain("email")
  })

  it("lists the same queues in QUEUE_NAMES", () => {
    expect([...QUEUE_NAMES]).toEqual(Object.values(QUEUES))
  })
})

describe("JOBS", () => {
  it("names only the jobs a producer or a Job Scheduler actually adds", () => {
    expect(Object.values(JOBS)).toEqual([
      "send-mail",
      "generate",
      "apply-billing-event",
      "reply",
      "sweep-stuck-replies",
      "prune-idempotency-keys",
      "prune-auth-records",
    ])
  })

  it("names each job once", () => {
    expect(new Set(Object.values(JOBS)).size).toBe(Object.values(JOBS).length)
  })
})
