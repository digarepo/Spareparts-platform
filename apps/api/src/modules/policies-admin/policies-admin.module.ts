import { Module } from '@nestjs/common';
import { AuthModule } from '../../auth/auth.module';
import { PoliciesAdminController } from './policies-admin.controller';
import { PoliciesAdminService } from './policies-admin.service';

@Module({
  imports: [AuthModule],
  controllers: [PoliciesAdminController],
  providers: [PoliciesAdminService],
})
export class PoliciesAdminModule {}
