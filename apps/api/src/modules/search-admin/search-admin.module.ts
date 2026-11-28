import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AuthModule } from '../../auth/auth.module';
import { SearchModule } from '../search/search.module';
import { SearchAdminController } from './search-admin.controller';
import { SearchAdminService } from './search-admin.service';

@Module({
  imports: [PrismaModule, AuthModule, SearchModule],
  controllers: [SearchAdminController],
  providers: [SearchAdminService],
})
export class SearchAdminModule {}
