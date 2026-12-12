import { Controller, ForbiddenException, Get, Req, UseGuards } from '@nestjs/common';
import type { Request } from 'express';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { SystemHealthService } from './system-health.service';

@Controller('admin/system')
@UseGuards(AuthGuard, ScopesGuard)
export class SystemHealthController {
  constructor(private readonly service: SystemHealthService) {}

  @Get('health')
  @Scopes('platform')
  async health(@Req() request: Request & { auth?: AuthContext }) {
    const auth = request.auth;
    if (!auth || auth.scope !== 'platform') {
      throw new ForbiddenException('Platform system health context is unavailable');
    }
    return await this.service.health(auth);
  }
}
