import { Module } from '@nestjs/common';

import { AuthModule } from '../../auth/auth.module';
import { TenantAuditController } from './tenant-audit.controller';
import { AuditExportService } from './audit-export.service';
import { TenantAuditService } from './tenant-audit.service';

@Module({
  imports: [AuthModule],
  controllers: [TenantAuditController],
  providers: [TenantAuditService, AuditExportService],
})
export class TenantAuditModule {}
