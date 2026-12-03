import {
  Controller,
  ForbiddenException,
  Get,
  Param,
  Query,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';

import { Scopes } from '../../auth/decorators/scopes.decorator';
import { RequiresPermission } from '../../auth/decorators/requires-permission.decorator';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { PermissionsGuard } from '../../auth/guards/permissions.guard';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { AuditExportService } from './audit-export.service';
import { TenantAuditService } from './tenant-audit.service';

function requireAuth(request: Request & { auth?: AuthContext }): AuthContext {
  if (!request.auth) {
    throw new ForbiddenException('A verified authentication context is required');
  }
  return request.auth;
}

/**
 * Read-only tenant audit visibility endpoints.
 *
 * @remarks Tenant callers see only their own tenant's audit evidence. The PDF
 * export is a rendering boundary, not a mutation: it reads the same immutable
 * audit evidence and produces a permission-locked document.
 */
@Controller('tenant/audit')
@UseGuards(AuthGuard, ScopesGuard, PermissionsGuard)
export class TenantAuditController {
  constructor(
    private readonly service: TenantAuditService,
    private readonly exportService: AuditExportService,
  ) {}

  @Get()
  @Scopes('tenant')
  @RequiresPermission('view:audit')
  async listEvents(
    @Query() query: Record<string, unknown>,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.listEvents(query, requireAuth(request));
  }

  @Get(':eventRef/export')
  @Scopes('tenant')
  @RequiresPermission('view:audit')
  async exportEventPdf(
    @Param('eventRef') eventRef: string,
    @Req() request: Request & { auth?: AuthContext },
    @Res() response: Response,
  ) {
    const { detail, tenantName } = await this.service.getEventForExport(
      eventRef,
      requireAuth(request),
    );
    const pdf = await this.exportService.renderEventPdf(detail, { tenantName });
    const safeRef = detail.ref.replace(/[^A-Za-z0-9_-]+/g, '-');
    response.set({
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="audit-evidence-${safeRef}.pdf"`,
      'Content-Length': String(pdf.length),
      'Cache-Control': 'no-store',
    });
    response.end(pdf);
  }

  @Get(':eventRef')
  @Scopes('tenant')
  @RequiresPermission('view:audit')
  async getEvent(
    @Param('eventRef') eventRef: string,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.getEvent(eventRef, requireAuth(request));
  }
}
