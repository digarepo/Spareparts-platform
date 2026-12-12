import { Module } from '@nestjs/common';

import { AuthModule } from '../../auth/auth.module';
import { MailModule } from '../../mail/mail.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { TenantAdminController } from './tenant-admin.controller';
import { TenantAdminService } from './tenant-admin.service';

/** Platform tenant-administration module. */
@Module({
  imports: [PrismaModule, AuthModule, MailModule],
  controllers: [TenantAdminController],
  providers: [TenantAdminService],
})
export class TenantAdminModule {}
