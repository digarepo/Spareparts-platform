import { Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { PrismaModule } from '../prisma/prisma.module';
import { MailModule } from '../mail/mail.module';
import { TenancyModule } from '../tenancy/tenancy.module';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { TokenService } from '../infrastructure/token.service';
import { PasswordService } from '../infrastructure/password.service';
import { AuthGuard } from './guards/auth.guard';
import { OptionalAuthGuard } from './guards/optional-auth.guard';
import { AuditService } from './audit.service';
import { AuthContextInterceptor } from './interceptors/auth-context.interceptor';
import { PermissionsGuard } from './guards/permissions.guard';
import { ActiveTenantGuard } from './guards/active-tenant.guard';

/**
 * Authentication module for IAM functionality.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** Domain services and contracts
 * - **Invariants:** Identity-only authentication, no authorization embeding
 * - **RLS Integration:** Includes Prisma extension for database context
 */
@Module({
  imports: [PrismaModule, TenancyModule, MailModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    TokenService,
    PasswordService,
    AuditService,
    AuthGuard,
    OptionalAuthGuard,
    AuthContextInterceptor,
    PermissionsGuard,
    ActiveTenantGuard,
    // Registered here — not only in AppModule — because AuthGuard's
    // enterWith cannot propagate through the lazy Observable pipeline on
    // its own. Any composition that uses the guard (including test harnesses
    // that boot feature modules without AppModule) must bind request.auth
    // into the ALS scope, or every authenticated query fails closed with
    // AUTH_CONTEXT_REQUIRED. APP_INTERCEPTOR registration is global once
    // the module joins the graph, so production behavior is unchanged.
    { provide: APP_INTERCEPTOR, useClass: AuthContextInterceptor },
  ],
  exports: [
    AuthService,
    TokenService,
    PasswordService,
    AuditService,
    AuthGuard,
    OptionalAuthGuard,
    AuthContextInterceptor,
    PermissionsGuard,
    ActiveTenantGuard,
  ],
})
export class AuthModule {}
