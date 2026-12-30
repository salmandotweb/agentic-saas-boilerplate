import {
  type MiddlewareConsumer,
  Module,
  type NestModule,
  RequestMethod,
} from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { LoggerModule as PinoLoggerModule } from "nestjs-pino"

import type { Env } from "../config/env.js"

import { requestContextMiddleware } from "./log-context.js"
import { requestLogOptions } from "./request-log.js"
import { serviceName } from "./service.js"

/**
 * Structured logging for both entrypoints. `nestjs-pino`'s module is global,
 * so `new Logger(Context)` anywhere writes JSON once `app.useLogger()` has
 * run; in the HTTP app it also mounts the access log. The worker has no
 * middleware and builds the same root logger on first use.
 *
 * In the HTTP app it also holds each request's id for the request's whole
 * async chain (`requestContextMiddleware`), which is where a producer reads
 * it to carry it into the job it enqueues (`currentRequestId()`).
 *
 * OpenTelemetry tracing and metrics are not part of this module yet.
 */
@Module({
  imports: [
    PinoLoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const nodeEnv = config.get("NODE_ENV", { infer: true })
        return {
          pinoHttp: requestLogOptions(
            serviceName(),
            nodeEnv,
            nodeEnv === "development"
          ),
        }
      },
    }),
  ],
})
export class LoggerModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    // `nestjs-pino`'s own pattern, so the prefix root is matched too.
    consumer
      .apply(requestContextMiddleware)
      .forRoutes({ path: "{/*splat}", method: RequestMethod.ALL })
  }
}
