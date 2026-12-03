import { Module } from '@nestjs/common';

import { AuthModule } from '../../auth/auth.module';
import { TenantAuditController } from './tenant-audit.controller';
import { TenantAuditService } from './tenant-audit.service';

@Module({
  imports: [AuthModule],
  controllers: [TenantAuditController],
  providers: [TenantAuditService],
})
export class TenantAuditModule {}
