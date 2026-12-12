import {
  Controller,
  Post,
  Get,
  Body,
  Request,
  Response,
  HttpCode,
  HttpStatus,
  BadRequestException,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import { decodeJwt } from 'jose';
import type { Response as ExpressResponse } from 'express';
import { AuthService } from './auth.service';
import { AuthGuard } from './guards/auth.guard';
import {
  PasswordAuthRequestSchema,
  CustomerRegisterRequestSchema,
  type CustomerRegisterRequest,
  TenantRegistrationRequestSchema,
  RefreshTokenRequestSchema,
  LogoutRequestSchema,
  ChangePasswordRequestSchema,
  MfaVerifyRequestSchema,
  InviteAcceptRequestSchema,
  PasswordResetRequestSchema,
  PasswordResetConfirmRequestSchema,
  EmailVerificationConfirmRequestSchema,
  type AuthResponse,
  type CookieAuthResponse,
  type CredentialTransport,
  type MfaChallengeResponse,
  type PasswordAuthRequest,
  type RefreshTokenRequest,
  type LogoutRequest,
} from '@spareparts/contracts/iam';
import { AuthContext } from '../prisma/auth-context.extension';
import {
  clearCustomerSessionCookies,
  extractCustomerCsrfCookie,
  extractCustomerRefreshCookie,
  generateCsrfToken,
  reissueCustomerCsrfCookie,
  rotateCustomerCredentialCookies,
  setCustomerSessionCookies,
} from './customer-session-cookies';

/**
 * Extended Request interface with auth context.
 */
interface AuthRequest {
  auth?: AuthContext;
  ip?: string;
  headers: Record<string, string | string[] | undefined>;
  cookies?: Record<string, string | undefined>;
  accessTokenExpiresAtMs?: number;
}

/**
 * Issues the cookie transport for a customer-scope authentication result.
 *
 * @remarks
 * - The CSRF token is stable for the session lifetime: an existing cookie
 *   is echoed and reissued with a fresh lifetime rather than rotated, so
 *   concurrent tabs can never invalidate each other's double-submit value.
 * - The response body carries only non-secret metadata — credentials exist
 *   exclusively inside HttpOnly cookies from this point on.
 */
function issueCookieTransport(
  res: ExpressResponse,
  req: AuthRequest,
  result: AuthResponse,
): CookieAuthResponse {
  const existingCsrf = extractCustomerCsrfCookie(req);
  const csrfToken = existingCsrf ?? generateCsrfToken();
  if (existingCsrf) {
    rotateCustomerCredentialCookies(res, {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
    });
    reissueCustomerCsrfCookie(res, csrfToken);
  } else {
    setCustomerSessionCookies(res, {
      accessToken: result.accessToken,
      refreshToken: result.refreshToken,
      csrfToken,
    });
  }

  let accessTokenExpiresAt = Date.now() + result.expiresIn * 1000;
  try {
    const claims = decodeJwt(result.accessToken);
    if (typeof claims.exp === 'number') accessTokenExpiresAt = claims.exp * 1000;
  } catch {
    // The token was just minted server-side; the fallback stays correct.
  }

  return {
    credentialTransport: 'cookie',
    tokenType: 'Bearer',
    expiresIn: result.expiresIn,
    refreshExpires: result.refreshExpires,
    accessTokenExpiresAt,
    csrfToken,
    user: result.user,
  };
}

/**
 * Enforces the cookie-transport scope boundary.
 *
 * @remarks Cookie transport exists for customer browser sessions only.
 * Merchant and platform dashboards keep the bearer transport so their
 * threat model (and token storage posture) is unchanged.
 */
function assertCookieTransportScope(scopeCode: string): void {
  if (scopeCode !== 'customer') {
    throw new BadRequestException('Cookie credential transport is only available to customers');
  }
}

/**
 * Authentication controller for IAM endpoints.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** Contracts validation and domain services
 * - **Invariants:** Identity-only authentication, comprehensive audit trail
 */
@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  /**
   * Registers a new identity and account.
   *
   * @param body - Registration request with credentials and scope
   * @param req - Express request for IP and user agent
   * @returns Authentication response with tokens and session
   *
   * @remarks
   * - Validates request using contract schema
   * - Creates identity and account in transaction
   * - Issues initial tokens for immediate access
   * - Records comprehensive audit trail
   */
  @Post('register')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Register new identity and account' })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'Identity and account created successfully',
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: 'Email already exists',
  })
  async register(
    @Body() body: CustomerRegisterRequest,
    @Request() req: AuthRequest,
    @Response({ passthrough: true }) res: ExpressResponse,
  ): Promise<AuthResponse | CookieAuthResponse> {
    // Validate request using contract schema
    const validatedBody = CustomerRegisterRequestSchema.parse(body);
    const transport = validatedBody.credentialTransport ?? 'bearer';
    if (transport === 'cookie') assertCookieTransportScope(validatedBody.scopeCode);

    const result = await this.authService.register({
      email: validatedBody.email,
      password: validatedBody.password,
      scope: validatedBody.scopeCode,
      tenantId: validatedBody.tenantId,
      displayName: validatedBody.displayName,
      phone: validatedBody.phone,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] as string,
    });

    if (transport === 'cookie') return issueCookieTransport(res, req, result);
    return result;
  }

  /**
   * Registers a prospective merchant tenant and its owner.
   *
   * @remarks
   * - Pre-auth endpoint: the tenant starts `pending` and no session is
   *   issued; access begins only after platform approval
   * - The atomic write runs exclusively inside the SECURITY DEFINER
   *   bootstrap function; anonymous callers hold no table INSERT grants
   */
  @Post('register/tenant')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Register a merchant tenant and owner (pending approval)' })
  @ApiResponse({ status: HttpStatus.CREATED, description: 'Tenant registered, pending approval' })
  @ApiResponse({ status: HttpStatus.CONFLICT, description: 'Email already exists' })
  async registerTenant(@Body() body: unknown, @Request() req: AuthRequest) {
    const validatedBody = TenantRegistrationRequestSchema.parse(body);
    return await this.authService.registerTenant({
      tenantName: validatedBody.tenantName,
      email: validatedBody.email,
      password: validatedBody.password,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] as string,
    });
  }

  /**
   * Authenticates credentials and issues tokens.
   *
   * @param body - Login request with credentials
   * @param req - Express request for IP and user agent
   * @returns Authentication response with tokens and session
   *
   * @remarks
   * - Validates credentials using domain authentication
   * - Supports multi-scope login (platform/tenant/customer)
   * - Implements secure token issuance
   * - Records authentication attempt for security
   */
  @Post('login')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Authenticate and receive tokens' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Authentication successful',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Invalid credentials',
  })
  async login(
    @Body() body: PasswordAuthRequest,
    @Request() req: AuthRequest,
    @Response({ passthrough: true }) res: ExpressResponse,
  ): Promise<AuthResponse | CookieAuthResponse | MfaChallengeResponse> {
    // Validate request using contract schema
    const validatedBody = PasswordAuthRequestSchema.parse(body);
    const transport = validatedBody.credentialTransport ?? 'bearer';
    if (transport === 'cookie') assertCookieTransportScope(validatedBody.scopeCode);

    const result = await this.authService.login({
      email: validatedBody.email,
      password: validatedBody.password,
      scope: validatedBody.scopeCode,
      tenantId: validatedBody.tenantId,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] as string,
    });

    // An MFA challenge defers all credential issuance; cookies are only
    // set once a real session exists.
    if ('mfaRequired' in result) return result;
    if (transport === 'cookie') return issueCookieTransport(res, req, result);
    return result;
  }

  /**
   * Completes an MFA-challenged sign-in.
   *
   * @param body - Challenge ticket plus authenticator or recovery code
   * @param req - Express request for IP and user agent
   * @returns Authentication response with tokens and session
   *
   * @remarks
   * - Accepts a 6-digit TOTP code or a single-use recovery code
   * - The challenge ticket expires after 5 minutes
   * - Recovery codes are consumed on use
   */
  @Post('mfa/verify')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify an MFA challenge and receive tokens' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Verification successful',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Invalid or expired challenge or code',
  })
  async verifyMfa(@Body() body: unknown, @Request() req: AuthRequest): Promise<AuthResponse> {
    const validatedBody = MfaVerifyRequestSchema.parse(body);

    return await this.authService.verifyMfa({
      mfaTicket: validatedBody.mfaTicket,
      code: validatedBody.code,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] as string,
    });
  }

  /**
   * Completes a staff invitation acceptance.
   *
   * @param body - Bearer token and chosen password
   * @param req - Express request for IP and user agent
   * @returns Acceptance confirmation
   *
   * @remarks
   * - Pre-auth endpoint: the invitation token itself is the credential
   * - Tokens are single-use and expire after 7 days
   * - The invitee sets their own password; no temporary credential exists
   */
  @Post('invite/accept')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Accept a staff invitation and set a password' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Invitation accepted' })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Invalid, expired, or already-used invitation token',
  })
  async acceptInvite(@Body() body: unknown, @Request() req: AuthRequest) {
    const validatedBody = InviteAcceptRequestSchema.parse(body);

    return await this.authService.acceptInvite({
      token: validatedBody.token,
      password: validatedBody.password,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] as string,
    });
  }

  /**
   * Refreshes access and refresh tokens.
   *
   * @param body - Refresh token request
   * @param req - Express request for IP and user agent
   * @returns Authentication response with rotated tokens
   *
   * @remarks
   * - Implements secure token rotation strategy
   * - Revokes previous refresh token on use
   * - Prevents token replay attacks
   * - Maintains session continuity
   */
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Refresh access token' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Tokens refreshed successfully',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Invalid or expired refresh token',
  })
  async refreshToken(
    @Body() body: RefreshTokenRequest,
    @Request() req: AuthRequest,
    @Response({ passthrough: true }) res: ExpressResponse,
  ): Promise<AuthResponse | CookieAuthResponse> {
    // Validate request using contract schema
    const validatedBody = RefreshTokenRequestSchema.parse(body ?? {});

    // Dual transport: the credential comes from the body for bearer
    // clients or from the HttpOnly refresh cookie for browser sessions.
    // A body token always claims the request; the cookie is only consulted
    // when no body token exists.
    const cookieToken = extractCustomerRefreshCookie(req);
    const refreshToken = validatedBody.refreshToken ?? cookieToken ?? undefined;
    if (!refreshToken) {
      throw new BadRequestException('Refresh token required');
    }
    const transport: CredentialTransport = validatedBody.refreshToken
      ? (validatedBody.credentialTransport ?? 'bearer')
      : 'cookie';

    let result: AuthResponse;
    try {
      result = await this.authService.refreshToken({
        refreshToken,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'] as string,
      });
    } catch (error) {
      // A definitively rejected cookie credential (invalid, expired, or
      // security-revoked) is terminal for the browser session: expire the
      // cookie jar so later page loads do not repeatedly retry a dead
      // chain. The catch-all 'Token refresh failed' message covers
      // transient infrastructure failures and deliberately does not clear,
      // so an outage cannot sign out every browser session.
      if (
        transport === 'cookie' &&
        error instanceof UnauthorizedException &&
        error.message === 'Invalid or expired refresh token'
      ) {
        clearCustomerSessionCookies(res);
      }
      throw error;
    }

    if (transport !== 'cookie') return result;

    // The scope boundary is only knowable after validation. Fail closed
    // without issuing anything; the rotation that already happened is
    // worthless to a non-customer caller because no credential is revealed.
    assertCookieTransportScope(result.user.scopeCode);
    return issueCookieTransport(res, req, result);
  }

  /**
   * Logs out by revoking the session.
   *
   * @param body - Logout request with refresh token
   * @param req - Express request for IP and user agent
   *
   * @remarks
   * - Revokes all active sessions for identity
   * - Invalidates refresh tokens
   * - Records logout for audit trail
   * - Supports immediate session termination
   */
  @Post('logout')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Logout and revoke session' })
  @ApiResponse({
    status: HttpStatus.NO_CONTENT,
    description: 'Logout successful',
  })
  async logout(
    @Body() body: LogoutRequest,
    @Request() req: AuthRequest,
    @Response({ passthrough: true }) res: ExpressResponse,
  ): Promise<{ success: boolean; message: string }> {
    // Validate request using contract schema. Empty bodies are valid for
    // cookie-transport browser sessions.
    const validatedBody = LogoutRequestSchema.parse(body ?? {});

    // Dual transport: bearer clients name their token in the body, browser
    // sessions are resolved through the HttpOnly refresh cookie.
    const refreshToken = validatedBody.refreshToken ?? extractCustomerRefreshCookie(req);

    if (refreshToken) {
      await this.authService.logout({
        refreshToken,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'] as string,
      });
    }

    // Cookie clearing is unconditional and harmless for bearer clients:
    // expiring absent cookies is a no-op, and any stale browser state dies
    // here even when the credential itself was already invalid.
    clearCustomerSessionCookies(res);

    return {
      success: true,
      message: 'Logout successful',
    };
  }

  /** Requests a customer password-reset email without revealing account existence. */
  @Post('password/reset')
  @HttpCode(HttpStatus.ACCEPTED)
  async requestPasswordReset(@Body() body: unknown, @Request() req: AuthRequest) {
    const validatedBody = PasswordResetRequestSchema.parse(body);
    return await this.authService.requestPasswordReset({
      email: validatedBody.email,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] as string,
    });
  }

  /** Completes a customer password reset using the single-use emailed bearer token. */
  @Post('password/reset/confirm')
  @HttpCode(HttpStatus.OK)
  async completePasswordReset(@Body() body: unknown, @Request() req: AuthRequest) {
    const validatedBody = PasswordResetConfirmRequestSchema.parse(body);
    return await this.authService.completePasswordReset({
      token: validatedBody.token,
      password: validatedBody.password,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] as string,
    });
  }

  /**
   * Sends another verification link to the authenticated customer.
   *
   * @remarks Authenticated resend is deliberately safer than an email-based
   * public endpoint: it reveals nothing about account existence and cannot be
   * aimed at another customer's mailbox.
   */
  @Post('email/verification/resend')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.ACCEPTED)
  async resendEmailVerification(@Request() req: AuthRequest) {
    if (!req.auth) throw new UnauthorizedException('Authentication required');
    return await this.authService.resendEmailVerification({
      auth: {
        accountId: req.auth.accountId,
        identityId: req.auth.identityId,
        scope: req.auth.scope,
      },
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] as string,
    });
  }

  /** Completes customer email verification using the single-use emailed bearer token. */
  @Post('email/verification/confirm')
  @HttpCode(HttpStatus.OK)
  async confirmEmailVerification(@Body() body: unknown, @Request() req: AuthRequest) {
    const validatedBody = EmailVerificationConfirmRequestSchema.parse(body);
    return await this.authService.confirmEmailVerification({
      token: validatedBody.token,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] as string,
    });
  }

  /**
   * Changes the authenticated identity's password.
   *
   * @remarks
   * - Requires the current password as a step-up check
   * - Rejects reuse of previous password hashes
   * - Revokes all sessions for the account; clients must sign in again
   */
  @Post('password/change')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Change password for the authenticated identity' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Password changed' })
  @ApiResponse({ status: HttpStatus.UNAUTHORIZED, description: 'Invalid current password' })
  @ApiResponse({ status: HttpStatus.BAD_REQUEST, description: 'Password reused or invalid' })
  async changePassword(
    @Body() body: unknown,
    @Request() req: AuthRequest,
  ): Promise<{ success: true }> {
    if (!req.auth) throw new UnauthorizedException('Authentication required');
    const validated = ChangePasswordRequestSchema.parse(body);
    return await this.authService.changePassword({
      auth: {
        accountId: req.auth.accountId,
        identityId: req.auth.identityId,
        scope: req.auth.scope,
      },
      currentPassword: validated.currentPassword,
      newPassword: validated.newPassword,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] as string,
    });
  }

  /**
   * Validates current authentication token.
   *
   * @param req - Express request with authentication context
   * @returns Validation result with identity information
   *
   * @remarks
   * - Provides token validation endpoint
   * - Returns current authentication context
   * - Useful for client-side token validation
   * - Supports session health checks
   */
  @Get('validate')
  @UseGuards(AuthGuard)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Validate current authentication' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Token is valid',
  })
  async validate(@Request() req: AuthRequest): Promise<{
    valid: boolean;
    accessTokenExpiresAt?: number;
    user?: AuthContext & {
      roles: string[];
      permissions: string[];
      mustChangePassword?: boolean;
      mustEnrollMfa?: boolean;
      mustCompleteProfile?: boolean;
      emailVerified?: boolean;
      email?: string;
    };
  }> {
    if (!req.auth) return { valid: false };

    const [authorization, mustChangePassword, emailStatus] = await Promise.all([
      this.authService.getAuthorizationContext(req.auth.accountId),
      this.authService.getMustChangePassword(req.auth.identityId),
      this.authService.getEmailStatus(req.auth.identityId),
    ]);
    // Staff-onboarding gates are platform-only concepts; customer and tenant
    // contexts may not read MFA enrollment or staff profile models at all.
    const [mustEnrollMfa, mustCompleteProfile] =
      req.auth.scope === 'platform'
        ? await Promise.all([
            this.authService.getMustEnrollMfa(req.auth.identityId, authorization.permissions),
            this.authService.getMustCompleteProfile(req.auth.accountId),
          ])
        : [false, false];
    return {
      valid: true,
      // Non-secret expiry metadata so cookie-transport clients can schedule
      // proactive refresh after a page reload without reading credentials.
      ...(req.accessTokenExpiresAtMs !== undefined
        ? { accessTokenExpiresAt: req.accessTokenExpiresAtMs }
        : {}),
      user: {
        ...req.auth,
        ...authorization,
        mustChangePassword,
        mustEnrollMfa,
        mustCompleteProfile,
        emailVerified: emailStatus.emailVerified,
        // Customers see their own sign-in email so checkout can prefill it after a reload.
        ...(req.auth.scope === 'customer' && emailStatus.email ? { email: emailStatus.email } : {}),
      },
    };
  }
}
