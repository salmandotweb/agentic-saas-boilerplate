import { type INestApplicationContext, Logger } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"
import { NestFactory } from "@nestjs/core"
import type { NestExpressApplication } from "@nestjs/platform-express"
import helmet from "helmet"
import { Logger as PinoLoggerService } from "nestjs-pino"

import { configureApp } from "../app.setup.js"
import type { Env } from "../config/env.js"
import { WorkerHealthModule } from "../health/worker-health.module.js"
import { QUEUE_NAMES } from "../queue/queue.constants.js"
import { type ServiceName, setServiceName } from "../telemetry/service.js"
import { WorkerModule } from "../worker.module.js"

/**
 * Boots the queue worker with its health route alone. Combined development
 * retains a context without a listener, because the API already owns PORT.
 */
export async function startWorker(
  service: ServiceName = "worker"
): Promise<INestApplicationContext> {
  setServiceName(service)
  const worker = await NestFactory.createApplicationContext(WorkerModule, {
    bufferLogs: true,
  })
  worker.useLogger(worker.get(PinoLoggerService))
  const logger = new Logger("Bootstrap")

  if (service === "dev") {
    worker.enableShutdownHooks()
    logger.log({ queues: QUEUE_NAMES }, "Worker processing queues")
    return worker
  }

  let httpApp: NestExpressApplication | undefined
  try {
    httpApp = await NestFactory.create<NestExpressApplication>(
      WorkerHealthModule.forWorker(worker),
      { bufferLogs: true, abortOnError: false }
    )
    httpApp.useLogger(httpApp.get(PinoLoggerService))
    const config = worker.get<ConfigService<Env, true>>(ConfigService)
    httpApp.set(
      "trust proxy",
      config.get("TRUSTED_PROXY_HOPS", { infer: true })
    )
    httpApp.use(helmet())
    configureApp(httpApp)
    httpApp.enableShutdownHooks()
    await httpApp.listen(config.get("PORT", { infer: true }))
    logger.log({ queues: QUEUE_NAMES }, "Worker processing queues")
    return httpApp
  } catch (error) {
    if (httpApp) await httpApp.close()
    else await worker.close()
    throw error
  }
}
