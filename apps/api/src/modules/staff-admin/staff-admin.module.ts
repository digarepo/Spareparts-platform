import { Module } from '@nestjs/common';

import { AuthModule } from '../../auth/auth.module';
import { MailModule } from '../../mail/mail.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { StaffAdminController } from './staff-admin.controller';
import { StaffAdminService } from './staff-admin.service';

/** Platform staff-administration module. */
@Module({
  imports: [PrismaModule, AuthModule, MailModule],
  controllers: [StaffAdminController],
  providers: [StaffAdminService],
})
export class StaffAdminModule {}
