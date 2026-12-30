import { PLAN_LIMITS } from "@acme/shared/constants/plans"

import { storageRefusal } from "./storage-quota.js"

const MB = 1024 * 1024
const FREE = PLAN_LIMITS.free.storageMb

describe("storageRefusal", () => {
  it("has a limit to hold Free to, and none on Enterprise", () => {
    expect(FREE).toBeGreaterThan(0)
    expect(PLAN_LIMITS.enterprise.storageMb).toBeNull()
  })

  it("lets a file in up to the last byte of the plan's storage", () => {
    const limit = FREE! * MB
    expect(storageRefusal("free", 0, 1)).toBeNull()
    expect(storageRefusal("free", 0, limit)).toBeNull()
    expect(storageRefusal("free", limit - 1, 1)).toBeNull()
  })

  it("refuses the byte past it, naming the limit, what is stored and the plan that lifts it", () => {
    const limit = FREE! * MB
    const refusal = storageRefusal("free", limit - 1, 2)
    expect(refusal).toMatchObject({
      value: FREE,
      // A byte under the limit is not room: it reads as full.
      current: FREE,
      upgradePath: "pro",
    })
    expect(refusal?.detail).toContain(`${FREE} MB of file storage`)
    expect(refusal?.detail).toContain("Upgrade to Pro")
  })

  it("counts what is stored in whole megabytes, rounded up, the refused file left out", () => {
    const limit = FREE! * MB
    expect(storageRefusal("free", 10 * MB + 1, limit)?.current).toBe(11)
    expect(storageRefusal("free", 0, limit + 1)?.current).toBe(0)
  })

  it("passes over a higher plan the file does not fit on either", () => {
    const pro = PLAN_LIMITS.pro.storageMb
    // Guarded so the case follows the table: only a limited Pro can refuse.
    if (pro !== null) {
      expect(storageRefusal("free", pro * MB, 1)?.upgradePath).toBe("enterprise")
      expect(storageRefusal("pro", pro * MB, 1)?.upgradePath).toBe("enterprise")
    }
  })

  it("never refuses a plan with no limit", () => {
    expect(
      storageRefusal("enterprise", Number.MAX_SAFE_INTEGER - 1, 1)
    ).toBeNull()
  })
})
