import { Module } from '@nestjs/common';

import { PrismaModule } from '../prisma/prisma.module';
import { LogMailProvider } from './log-mail.provider';
import { MAIL_PROVIDER, type MailProvider } from './mail.provider';
import { MailService } from './mail.service';
import { ResendMailProvider } from './resend-mail.provider';

/**
 * Outbound mail module.
 *
 * @remarks
 * `MAIL_PROVIDER` selects the transport: `resend` for delivery,
 * anything else defaults to the log provider so local dev needs no secrets.
 * Add SES later as another `MailProvider` implementation; call sites never
 * branch on vendors.
 */
@Module({
  imports: [PrismaModule],
  providers: [
    MailService,
    {
      provide: MAIL_PROVIDER,
      useFactory: (): MailProvider =>
        process.env.MAIL_PROVIDER === 'resend'
          ? new ResendMailProvider()
          : new LogMailProvider(),
    },
  ],
  exports: [MailService],
})
export class MailModule {}
