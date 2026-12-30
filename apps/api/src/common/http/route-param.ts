import type { Request } from "express"

/**
 * Read a single path parameter.
 *
 * Express types `req.params` values as `string | string[]` because a route
 * pattern may bind a parameter more than once. Ours never do, but the type is
 * honest and the guard has to narrow it somewhere — so it narrows here, once,
 * rather than with a cast at every call site. A repeated parameter takes the
 * first value, which is what Express itself would have matched.
 */
export function routeParam(request: Request, name: string): string | undefined {
  const value = request.params?.[name]
  if (Array.isArray(value)) return value[0]
  return value
}
