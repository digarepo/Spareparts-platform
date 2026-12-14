import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuthModule } from '../../auth/auth.module';
import { ProfileAdminController } from './profile-admin.controller';
import { ProfileAdminService } from './profile-admin.service';

@Module({
  imports: [PrismaModule, AuthModule],
  controllers: [ProfileAdminController],
  providers: [ProfileAdminService],
})
export class ProfileAdminModule {}
