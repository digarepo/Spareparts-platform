import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuthModule } from '../../auth/auth.module';
import { SearchModule } from '../search/search.module';
import { SearchAdminController } from './search-admin.controller';
import { SearchAdminService } from './search-admin.service';
import { SearchProjectionSyncService } from './search-projection-sync.service';
import { SearchProjectionSyncScheduler } from './search-projection-sync.scheduler';

@Module({
  imports: [PrismaModule, AuthModule, SearchModule],
  controllers: [SearchAdminController],
  providers: [SearchAdminService, SearchProjectionSyncService, SearchProjectionSyncScheduler],
})
export class SearchAdminModule {}
