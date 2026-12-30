import { type INestApplication, VersioningType } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import cookieParser from "cookie-parser"

import { API_PREFIX, API_VERSION } from "./common/api.constants.js"
import { registerBodyParsers } from "./common/body-parsers.js"
import type { Env } from "./config/env.js"
import { requestIdMiddleware } from "./telemetry/request-id.middleware.js"

/**
 * App-wide conventions: request ids, cookies, the `/api/v1` prefix and URI
 * versioning.
 *
 * Shared by `bootstrap/api.ts`, the OpenAPI generator and the e2e tests, so
 * all three run the same setup and a test cannot pass against a pipeline the
 * server does not have. The global guards, interceptor and problem filter are
 * providers of `CommonModule`.
 *
 * There is no global validation pipe: every body and query is validated
 * where it is bound, by `ZodBodyPipe` or `ZodQueryPipe` against its shared
 * schema, and every path id by `ParseIdPipe` (architecture 04). Each input
 * schema is a `z.strictObject`, so a field we do not know is a client that
 * believes something we do not implement, and `422` says so.
 */
export function configureApp<T extends INestApplication>(app: T): T {
  // Express resolves req.ip from this known deployment hop count. Never read
  // X-Forwarded-For directly or trust an arbitrary number of client-sent hops.
  app
    .getHttpAdapter()
    .getInstance()
    .set(
      "trust proxy",
      app
        .get<ConfigService<Env, true>>(ConfigService)
        .get("TRUSTED_PROXY_HOPS", { infer: true })
    )
  app.use(requestIdMiddleware)
  registerBodyParsers(app)
  app.use(cookieParser())
  app.setGlobalPrefix(API_PREFIX)
  app.enableVersioning({
    type: VersioningType.URI,
    defaultVersion: API_VERSION,
  })
  return app
}
