import { Module } from '@nestjs/common';

import { AuthModule } from '../../auth/auth.module';
import { PrismaModule } from '../../prisma/prisma.module';
import { RolesAdminController } from './roles-admin.controller';
import { RolesAdminService } from './roles-admin.service';

/** Platform roles-and-permissions module. */
@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [RolesAdminController],
  providers: [RolesAdminService],
})
export class RolesAdminModule {}
