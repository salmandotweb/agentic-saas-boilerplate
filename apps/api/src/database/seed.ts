import "reflect-metadata"

import { ID_PREFIXES } from "@acme/shared/types/ids"
import { Logger } from "@nestjs/common"
import { NestFactory } from "@nestjs/core"
import { Logger as PinoLogger } from "nestjs-pino"

import { wireId } from "../common/http/wire-id.js"

import { demoSeedConfig } from "./demo-seed.config.js"
import { DemoSeedModule } from "./demo-seed.module.js"
import { DemoSeedService } from "./demo-seed.service.js"

// `pnpm db:seed`: the local demo Workspace (`DemoSeedService`). Sign in as
// any of `demoSeedConfig.people` with `demoSeedConfig.password`.
const app = await NestFactory.createApplicationContext(DemoSeedModule, {
  bufferLogs: true,
})
app.useLogger(app.get(PinoLogger))
try {
  const result = await app.get(DemoSeedService).seed()
  new Logger("DemoSeed").log(
    {
      created: result.created,
      workspace_id: wireId(ID_PREFIXES.workspace, result.workspaceId),
      accounts: demoSeedConfig.people.map(({ email, role }) => ({
        email,
        role,
      })),
    },
    result.created
      ? "Demo workspace created; the password is in the README"
      : "Demo workspace already there; nothing changed"
  )
} finally {
  await app.close()
}
