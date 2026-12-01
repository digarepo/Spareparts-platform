import {
  Body,
  Controller,
  ForbiddenException,
  Get,
  Param,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import type { RequestContext } from '@spareparts/contracts';

import { Scopes } from '../../auth/decorators/scopes.decorator';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { CurrentRequest } from '../../http/decorators/tenant-context.decorator';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { StaffAdminService } from './staff-admin.service';

/** Platform-governed staff administration endpoints. */
@Controller('admin/staff')
@UseGuards(AuthGuard, ScopesGuard)
export class StaffAdminController {
  /**
   * Creates the staff-administration controller.
   *
   * @param service - Read-only staff-directory application service.
   */
  constructor(private readonly service: StaffAdminService) {}

  /**
   * Lists platform staff accounts with bounded filters and pagination.
   *
   * @param query - Raw HTTP query-string parameters.
   * @param request - HTTP request carrying the verified auth context.
   * @returns A contract-validated staff-directory response.
   */
  @Get()
  @Scopes('platform')
  async listStaff(
    @Query() query: Record<string, unknown>,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.listStaff(query, requirePlatformAuth(request));
  }

  /**
   * Invites one new platform staff account with a generated temporary password.
   *
   * @param body - Raw JSON mutation body.
   * @param request - HTTP request carrying the verified auth context.
   * @param context - Request trust-boundary context carrying the correlation ID.
   * @returns The created staff account, one-time temporary password, and audit reference.
   */
  @Post()
  @Scopes('platform')
  async inviteStaff(
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.inviteStaff(body, requirePlatformAuth(request), context);
  }

  /**
   * Returns one platform staff account with role assignments and bounded access history.
   *
   * @param staffId - Staff account identifier path parameter.
   * @param request - HTTP request carrying the verified auth context.
   * @returns A contract-validated staff detail response.
   */
  @Get(':staffId')
  @Scopes('platform')
  async getStaffDetail(
    @Param('staffId') staffId: string,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.getStaffDetail(staffId, requirePlatformAuth(request));
  }

  /**
   * Lists one staff account's platform access events with bounded filters and pagination.
   *
   * @param staffId - Staff account identifier path parameter.
   * @param query - Raw HTTP query-string parameters.
   * @param request - HTTP request carrying the verified auth context.
   * @returns A contract-validated paginated access-events response.
   */
  @Get(':staffId/access-events')
  @Scopes('platform')
  async listStaffAccessEvents(
    @Param('staffId') staffId: string,
    @Query() query: Record<string, unknown>,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.listStaffAccessEvents(staffId, query, requirePlatformAuth(request));
  }

  /**
   * Applies one platform-governed role assignment transition to a staff account.
   *
   * @param staffId - Staff account identifier path parameter.
   * @param body - Raw JSON mutation body.
   * @param request - HTTP request carrying the verified auth context.
   * @param context - Request trust-boundary context carrying the correlation ID.
   * @returns Updated role assignments plus a durable audit reference.
   */
  @Post(':staffId/roles')
  @Scopes('platform')
  async updateStaffRole(
    @Param('staffId') staffId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.updateStaffRole(staffId, body, requirePlatformAuth(request), context);
  }

  /**
   * Applies a platform-governed lifecycle transition to a staff account.
   *
   * @param staffId - Staff account identifier path parameter.
   * @param body - Raw JSON mutation body.
   * @param request - HTTP request carrying the verified auth context.
   * @param context - Request trust-boundary context carrying the correlation ID.
   * @returns The updated staff account plus a durable audit reference.
   */
  @Post(':staffId/status')
  @Scopes('platform')
  async updateStaffStatus(
    @Param('staffId') staffId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.updateStaffStatus(
      staffId,
      body,
      requirePlatformAuth(request),
      context,
    );
  }

  /**
   * Revokes every active platform session owned by a staff account.
   *
   * @param staffId - Staff account identifier path parameter.
   * @param body - Raw JSON mutation body.
   * @param request - HTTP request carrying the verified auth context.
   * @param context - Request trust-boundary context carrying the correlation ID.
   * @returns The revoked-session count plus a durable audit reference.
   */
  @Post(':staffId/sessions/revoke')
  @Scopes('platform')
  async revokeStaffSessions(
    @Param('staffId') staffId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.revokeStaffSessions(
      staffId,
      body,
      requirePlatformAuth(request),
      context,
    );
  }

  /**
   * Resets one staff account's password and revokes its sessions.
   *
   * @param staffId - Staff account identifier path parameter.
   * @param body - Raw JSON mutation body carrying the required reason.
   * @param request - HTTP request carrying the verified auth context.
   * @param context - Request trust-boundary context carrying the correlation ID.
   * @returns The one-time temporary password plus a durable audit reference.
   */
  @Post(':staffId/password/reset')
  @Scopes('platform')
  async resetStaffPassword(
    @Param('staffId') staffId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.resetStaffPassword(
      staffId,
      body,
      requirePlatformAuth(request),
      context,
    );
  }

  /**
   * Resets a staff member's MFA enrollment after lost-authenticator recovery.
   *
   * @param staffId - Staff account identifier supplied in the route.
   * @param body - Raw JSON body carrying typed email confirmation and reason.
   * @param request - HTTP request carrying the verified auth context.
   * @param context - Request trust-boundary context carrying the correlation ID.
   * @returns Whether MFA was active plus a durable audit reference.
   */
  @Post(':staffId/mfa/reset')
  @Scopes('platform')
  async resetStaffMfa(
    @Param('staffId') staffId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
    @CurrentRequest() context: RequestContext,
  ) {
    return await this.service.resetStaffMfa(
      staffId,
      body,
      requirePlatformAuth(request),
      context,
    );
  }
}

function requirePlatformAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth || request.auth.scope !== 'platform') {
    throw new ForbiddenException('Platform staff administration context is unavailable');
  }
  return request.auth;
}
