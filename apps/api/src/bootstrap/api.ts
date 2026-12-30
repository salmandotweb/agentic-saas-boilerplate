import { type INestApplication, Logger } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { NestFactory } from "@nestjs/core"
import type { NestExpressApplication } from "@nestjs/platform-express"
import helmet from "helmet"
import { Logger as PinoLoggerService } from "nestjs-pino"

import { AppModule } from "../app.module.js"
import { configureApp } from "../app.setup.js"
import {
  API_BASE_PATH,
  CORS_ALLOWED_HEADERS,
  CORS_EXPOSED_HEADERS,
  DOCS_PATH,
} from "../common/api.constants.js"
import type { Env } from "../config/env.js"
import { setupSwagger } from "../swagger.js"
import { type ServiceName, setServiceName } from "../telemetry/service.js"

/** Boots the HTTP API (`dist/main.js`); `dev.ts` passes its own service name. */
export async function startApi(
  service: ServiceName = "api"
): Promise<INestApplication> {
  setServiceName(service)
  // Buffered until `useLogger`, so the boot lines are JSON too.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  })
  app.useLogger(app.get(PinoLoggerService))
  const config = app.get<ConfigService<Env, true>>(ConfigService)
  const isProduction = config.get("NODE_ENV", { infer: true }) === "production"

  app.use(
    helmet({
      // Swagger UI needs inline scripts and styles; only enforce CSP in
      // production, where Swagger is not served at all.
      contentSecurityPolicy: isProduction ? undefined : false,
    })
  )
  app.enableCors({
    origin: config
      .get("CORS_ORIGIN", { infer: true })
      .split(",")
      .map((origin) => origin.trim()),
    credentials: true,
    allowedHeaders: [...CORS_ALLOWED_HEADERS],
    exposedHeaders: [...CORS_EXPOSED_HEADERS],
  })

  configureApp(app)
  if (!isProduction) {
    setupSwagger(app)
  }
  // Lets in-flight requests finish, and closes the pool, on SIGTERM.
  app.enableShutdownHooks()

  const port = config.get("PORT", { infer: true })
  await app.listen(port)

  const logger = new Logger("Bootstrap")
  logger.log(`API listening on http://localhost:${port}${API_BASE_PATH}`)
  if (!isProduction) {
    logger.log(`Swagger UI on   http://localhost:${port}/${DOCS_PATH}`)
  }
  return app
}
