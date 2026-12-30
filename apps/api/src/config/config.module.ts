import { Module } from "@nestjs/common"
import { ConfigModule as NestConfigModule } from "@nestjs/config"

import { PlaceholderMailNotice } from "./placeholder-mail.notice.js"
import { validateBoot } from "./validate-boot.js"

/**
 * The environment, validated once at boot by the Zod schema in `env.ts` —
 * with, in production, the mail addresses this build would send under
 * (`validate-boot.ts`) — and read everywhere through
 * `ConfigService<Env, true>`:
 *
 * ```ts
 * constructor(private readonly config: ConfigService<Env, true>) {}
 * this.config.get("APP_URL", { infer: true })
 * ```
 *
 * Global, so no feature module imports it. `.env.local` wins over `.env`, and
 * both lose to a variable already present in the process environment, which is
 * how a container overrides a committed default.
 */
@Module({
  imports: [
    NestConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: [".env.local", ".env"],
      validate: validateBoot,
    }),
  ],
  providers: [PlaceholderMailNotice],
})
export class ConfigModule {}
