import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { RequestContext } from '@spareparts/contracts';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { CurrentRequest } from '../../http/decorators/tenant-context.decorator';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { SearchAdminService } from './search-admin.service';

@Controller('admin/search')
@UseGuards(AuthGuard, ScopesGuard)
export class SearchAdminController {
  constructor(private readonly service: SearchAdminService) {}

  @Post('synonyms')
  @Scopes('platform')
  async upsertSynonyms(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.upsertSynonyms(body, requirePlatformAuth(request), context);
  }

  @Post('weights')
  @Scopes('platform')
  async upsertWeights(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.upsertWeights(body, requirePlatformAuth(request), context);
  }

  @Post('reindex')
  @Scopes('platform')
  async reindex(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.reindex(body, requirePlatformAuth(request), context);
  }

  @Post('indexes/drop')
  @Scopes('platform')
  async dropIndex(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.dropIndex(body, requirePlatformAuth(request), context);
  }

  @Get('index-status')
  @Scopes('platform')
  async indexStatus(@Req() request: Request & { auth?: AuthContext }) {
    return await this.service.indexStatus(requirePlatformAuth(request));
  }

  @Get('configuration')
  @Scopes('platform')
  async configuration(@Query() query: unknown, @Req() request: Request & { auth?: AuthContext }) {
    return await this.service.listConfiguration(query, requirePlatformAuth(request));
  }
}

function requirePlatformAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth || request.auth.scope !== 'platform') {
    throw new ForbiddenException('Platform search governance context is unavailable');
  }
  return request.auth;
}
