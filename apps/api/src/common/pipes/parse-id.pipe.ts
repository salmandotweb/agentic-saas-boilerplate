import { Injectable, type PipeTransform } from "@nestjs/common"
import { isId, idToUuid } from "@acme/shared/types/ids"

import { Problems } from "../problems/problem.exception.js"

/**
 * A prefixed wire id in a path or query parameter (`proj_01j9…`, ADR-004),
 * turned into the UUID its column stores. A malformed id, or one of another
 * prefix — a `ws_` where a `proj_` belongs — is `422 validation_failed`
 * before any query runs (architecture 04), never a Postgres cast error and
 * never a `404` that would mean "looked, and it is not there".
 *
 * ```ts
 * @Get(":projectId")
 * get(@Param("projectId", new ParseIdPipe(ID_PREFIXES.project)) id: string) {}
 * ```
 */
@Injectable()
export class ParseIdPipe implements PipeTransform<unknown, string> {
  constructor(
    private readonly prefix: string,
    /** The parameter as the client named it, for the problem's `path`. */
    private readonly path = "id"
  ) {}

  transform(value: unknown): string {
    return uuidOfWireId(value, this.prefix, this.path)
  }
}

/**
 * The UUID behind a wire id, or `422` naming `path`. `AccessGuard` uses it for
 * the scoping id it reads before any pipe runs.
 */
export function uuidOfWireId(
  value: unknown,
  prefix: string,
  path: string
): string {
  if (!isId(value, prefix)) {
    throw Problems.validation([
      {
        path,
        message: `Enter a valid ${prefix}_ identifier.`,
        code: "invalid_format",
      },
    ])
  }
  return idToUuid(value, prefix)
}
