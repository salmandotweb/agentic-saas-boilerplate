import { Module } from "@nestjs/common"

import { MailService } from "./mail.service.js"

/**
 * Producer side of email: import this wherever something needs to send mail.
 * Delivery lives in `MailWorkerModule`, which only the worker loads.
 */
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
