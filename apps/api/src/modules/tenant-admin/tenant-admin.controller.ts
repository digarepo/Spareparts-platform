import { Controller, Get, Query, UseGuards } from '@nestjs/common';

import { Scopes } from '../../auth/decorators/scopes.decorator';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { TenantAdminService } from './tenant-admin.service';

/** Platform-governed read-only tenant administration endpoints. */
@Controller('admin/tenants')
@UseGuards(AuthGuard, ScopesGuard)
export class TenantAdminController {
  /**
   * Creates the tenant-administration controller.
   *
   * @param service - Read-only tenant directory application service.
   */
  constructor(private readonly service: TenantAdminService) {}

  /**
   * Lists tenants with bounded platform-safe filters and pagination.
   *
   * @param query - Raw HTTP query-string parameters.
   * @returns A contract-validated tenant-list response.
   */
  @Get()
  @Scopes('platform')
  async listTenants(@Query() query: Record<string, unknown>) {
    return await this.service.listTenants(query);
  }
}
