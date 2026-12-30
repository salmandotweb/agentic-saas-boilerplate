import { PLAN, type Plan } from "@acme/shared/constants/enums"
import { PLAN_LIMITS } from "@acme/shared/constants/plans"

import { planLimitDetail } from "../../workspaces/core/plan-limits.js"

/**
 * The plan's limit on stored files (`PLAN_LIMITS[plan].storageMb`, scope
 * 06), decided in bytes: the limit is written in megabytes because that is
 * how a plan is sold and read, and a file is refused when it would take the
 * Workspace past it by a single byte.
 *
 * Pure: `UploadsService.start` holds the Workspace's row and sums what it
 * stores; this decides.
 */

const BYTES_PER_MB = 1024 * 1024

/** What a `plan_limit_reached` refusal carries (`Problems.planLimit`). */
export interface StorageRefusal {
  /** The plan's limit, in megabytes. */
  value: number
  /** Megabytes stored now, the refused file not counted, rounded up. */
  current: number
  /** The first plan above this one the file fits on; null when none. */
  upgradePath: Plan | null
  detail: string
}

function fits(plan: Plan, usedBytes: number, sizeBytes: number): boolean {
  const limit = PLAN_LIMITS[plan].storageMb
  return limit === null || usedBytes + sizeBytes <= limit * BYTES_PER_MB
}

/**
 * Why `sizeBytes` more cannot be stored on `plan` with `usedBytes` held, or
 * null when it fits. `current` is rounded up, so a Workspace a byte under
 * its limit reads as full rather than as having room it does not have.
 */
export function storageRefusal(
  plan: Plan,
  usedBytes: number,
  sizeBytes: number
): StorageRefusal | null {
  if (fits(plan, usedBytes, sizeBytes)) return null
  // `fits` returned false, so the plan has a limit.
  const value = PLAN_LIMITS[plan].storageMb ?? 0
  const current = Math.min(value, Math.ceil(usedBytes / BYTES_PER_MB))
  const upgradePath =
    PLAN.slice(PLAN.indexOf(plan) + 1).find((higher) =>
      fits(higher, usedBytes, sizeBytes)
    ) ?? null
  return {
    value,
    current,
    upgradePath,
    detail: planLimitDetail(plan, "storageMb", value, current, upgradePath),
  }
}
