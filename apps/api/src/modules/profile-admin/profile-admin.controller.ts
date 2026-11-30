import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Patch,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { ProfileAdminService } from './profile-admin.service';

@Controller('admin/profile')
@UseGuards(AuthGuard, ScopesGuard)
export class ProfileAdminController {
  constructor(private readonly service: ProfileAdminService) {}

  @Get()
  @Scopes('platform')
  async getProfile(@Req() request: Request & { auth?: AuthContext }) {
    return await this.service.getProfile(requirePlatformAuth(request));
  }

  @Patch()
  @Scopes('platform')
  async updateProfile(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.updateProfile(body, requirePlatformAuth(request));
  }
}

function requirePlatformAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth || request.auth.scope !== 'platform') {
    throw new ForbiddenException('Platform profile context is unavailable');
  }
  return request.auth;
}
