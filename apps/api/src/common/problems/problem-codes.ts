import {
  type PlanLimitReached,
  PROBLEM_CODES,
  PROBLEM_TYPE_BASE,
  type ProblemCode,
} from "@acme/shared/types/problem"

/**
 * Every failure this API can name, and the HTTP status it is rendered with
 * (RFC 9457). The `code` is the stable part of the contract: clients branch on
 * it, never on the status or on `detail`, and a new failure mode means a new
 * code rather than a new shape of body.
 *
 * The catalogue itself lives in `@acme/shared/types/problem` and is only
 * re-exported here: the web app switches on the same codes this API raises, so
 * one list is the contract and a second copy could only disagree with it. Add
 * a code there, then give it a title in `problem.exception.ts`.
 */
export { PROBLEM_CODES, PROBLEM_TYPE_BASE, type ProblemCode }

/** One invalid field, or one reason a request could not be satisfied. */
export interface ProblemError {
  path?: string
  message: string
  code?: string
}

/**
 * The RFC 9457 extension members a problem may carry beyond `errors`: one
 * code's worth today, `plan_limit_reached`'s (`Problems.planLimit`).
 */
export type ProblemExtensions = PlanLimitReached

/**
 * The RFC 9457 body, with the two members we add to every one — `code` and
 * `request_id` — and the extension members of the codes that have them.
 */
export type ProblemDetails = {
  type: string
  title: string
  status: number
  detail: string
  code: ProblemCode
  request_id: string
  errors?: ProblemError[]
} & Partial<ProblemExtensions>
