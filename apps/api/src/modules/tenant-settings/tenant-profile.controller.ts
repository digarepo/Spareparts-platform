import { Body, Controller, Get, Patch, Req, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { TenantProfileService } from './tenant-profile.service';

/**
 * Tenant staff self-service personal profile endpoints.
 *
 * @remarks
 * Reads and writes are owner-scoped: a member only ever sees and mutates the
 * profile row bound to their own account.
 */
@ApiTags('tenant-profile')
@Controller('tenant/profile')
@UseGuards(AuthGuard, ScopesGuard)
@Scopes('tenant')
export class TenantProfileController {
  constructor(private readonly service: TenantProfileService) {}

  @Get()
  @ApiOperation({ summary: 'Read the signed-in member profile' })
  @ApiResponse({ status: 200, description: 'Profile returned' })
  async getProfile(@Req() request: { auth: AuthContext }) {
    return await this.service.getProfile(request.auth);
  }

  @Patch()
  @ApiOperation({ summary: 'Update the signed-in member profile' })
  @ApiResponse({ status: 200, description: 'Profile updated' })
  async updateProfile(@Body() body: unknown, @Req() request: { auth: AuthContext }) {
    return await this.service.updateProfile(body, request.auth);
  }
}
