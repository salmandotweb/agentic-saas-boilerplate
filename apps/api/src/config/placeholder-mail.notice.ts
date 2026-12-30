import { Injectable, Logger, type OnModuleInit } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import type { Env } from "./env.js"
import { placeholderMailNotice } from "./validate-boot.js"

/**
 * Says, once per process and at error level, that a production rehearsal is
 * running on the placeholder mail addresses (`validate-boot.ts`). A provider
 * rather than a line in `validateBoot`, which runs before the structured
 * logger exists.
 */
@Injectable()
export class PlaceholderMailNotice implements OnModuleInit {
  private readonly logger = new Logger("Config")

  constructor(private readonly config: ConfigService<Env, true>) {}

  onModuleInit(): void {
    const notice = placeholderMailNotice({
      NODE_ENV: this.config.get("NODE_ENV", { infer: true }),
      APP_URL: this.config.get("APP_URL", { infer: true }),
    })
    if (notice) this.logger.error(notice.fields, notice.message)
  }
}
