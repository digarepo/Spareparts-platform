import { Module } from '@nestjs/common';

import { PrismaModule } from '../../prisma/prisma.module';
import { AuthModule } from '../../auth/auth.module';
import { MailModule } from '../../mail/mail.module';
import { TenantStaffController } from './tenant-staff.controller';
import { TenantStaffService } from './tenant-staff.service';

/** Tenant staff governance boundary (directory, invitations, roles, lifecycle). */
@Module({
  imports: [PrismaModule, AuthModule, MailModule],
  controllers: [TenantStaffController],
  providers: [TenantStaffService],
})
export class TenantStaffModule {}
