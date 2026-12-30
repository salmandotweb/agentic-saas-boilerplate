import { Module } from "@nestjs/common"
import { ConfigService } from "@nestjs/config"

import { OutboundHttp } from "../../common/http/outbound-http.js"
import { OutboundHttpModule } from "../../common/http/outbound-http.module.js"
import type { Env } from "../../config/env.js"
import { MailProcessor } from "./mail.processor.js"
import {
  LogTransport,
  MAIL_TRANSPORT,
  type MailTransport,
  ResendTransport,
} from "./mail.transport.js"

/**
 * Which transport is live, decided once from the presence of
 * `RESEND_API_KEY`: with it, `ResendTransport` sends through `OutboundHttp`;
 * without it, the log transport, so a fresh checkout sends nothing and fails
 * nothing — and in development logs each mail's link, which is how a local
 * sign-up is verified or an invitation accepted. `test` and `production`
 * never log a link (architecture 07 § Logging and redaction), which
 * `test/log-redaction.e2e-spec.ts` holds this decision to.
 */
export function mailTransportFor(
  config: ConfigService<Env, true>,
  http: OutboundHttp
): MailTransport {
  const apiKey = config.get("RESEND_API_KEY", { infer: true })
  const appUrl = config.get("APP_URL", { infer: true })
  return apiKey
    ? new ResendTransport(http, { apiKey, appUrl })
    : new LogTransport({
        appUrl,
        showLinks: config.get("NODE_ENV", { infer: true }) === "development",
      })
}

/** Imported by `worker.module.ts` only. */
@Module({
  imports: [OutboundHttpModule],
  providers: [
    MailProcessor,
    {
      provide: MAIL_TRANSPORT,
      inject: [ConfigService, OutboundHttp],
      useFactory: mailTransportFor,
    },
  ],
})
export class MailWorkerModule {}
