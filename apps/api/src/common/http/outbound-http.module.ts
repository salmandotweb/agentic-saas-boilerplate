import { Module } from "@nestjs/common"

import { OutboundHttp } from "./outbound-http.js"

/**
 * The one outbound HTTP client (architecture 07 § Outbound requests),
 * imported by each module that calls out of the process — `MailWorkerModule`
 * for Resend, `AuthModule` for the OAuth exchanges and `AiProvidersModule`
 * for the model providers. Not global on purpose: the import says, in the
 * module graph, that a feature reaches outside.
 */
@Module({
  providers: [OutboundHttp],
  exports: [OutboundHttp],
})
export class OutboundHttpModule {}
