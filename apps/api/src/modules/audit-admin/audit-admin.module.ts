import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuditAdminController } from './audit-admin.controller';
import { AuditAdminService } from './audit-admin.service';

/**
 * Read-only platform audit explorer boundary.
 *
 * @remarks Normalizes existing append-only audit sources into one filtered
 * feed; saved views and export records are the only writes and remain
 * owner-scoped and append-only respectively.
 */
@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [AuditAdminController],
  providers: [AuditAdminService],
})
export class AuditAdminModule {}
