import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Put,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { CustomerAddressIdSchema } from '@spareparts/contracts/customer';
import { generateULID } from '@spareparts/contracts';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import type { AuthContext } from '../../prisma/auth-context.extension';
import { CustomerService } from './customer.service';
import { GuestConversionService } from './guest-conversion.service';

/**
 * Authenticated customer profile and saved-address endpoints.
 *
 * @remarks
 * These routes intentionally use `AuthGuard`, not the cart guest-context
 * guard. A guest possession token is not an identity and can never create
 * persistent profile data. Cookie transport is supported by `AuthGuard`;
 * unsafe cookie mutations are protected by the globally registered customer
 * CSRF guard.
 */
@Controller('customer')
@UseGuards(AuthGuard, ScopesGuard)
export class CustomerController {
  /**
   * Creates the customer controller.
   *
   * @param service - Customer authority service.
   * @param guestConversion - Guest conversion authority service.
   */
  constructor(
    private readonly service: CustomerService,
    private readonly guestConversion: GuestConversionService,
  ) {}

  /**
   * Merges every active cart owned by the token-resolved guest into the
   * authenticated customer's carts. The request body is intentionally empty:
   * account and guest ownership are credential-derived, never client-selected.
   *
   * @param body - Strict empty conversion payload.
   * @param request - HTTP request carrying customer auth and guest possession credentials.
   * @returns Contract-validated merge result.
   */
  @Post('guest-conversion/cart-merge')
  @HttpCode(HttpStatus.OK)
  @Scopes('customer')
  async mergeGuestCart(@Body() body: unknown, @Req() request: Request & { auth?: AuthContext }) {
    return await this.guestConversion.mergeGuestCart(
      body ?? {},
      requireCustomerAccount(request),
      requireGuestSessionToken(request),
      conversionCorrelationId(request),
    );
  }

  /**
   * Claims the bounded server-selected set of eligible orders owned by the
   * token-resolved guest. Email evidence and verified-email requirements are
   * enforced inside the database conversion authority.
   *
   * @param body - Strict empty conversion payload.
   * @param request - HTTP request carrying customer auth and guest possession credentials.
   * @returns Contract-validated claim result.
   */
  @Post('guest-conversion/order-claim')
  @HttpCode(HttpStatus.OK)
  @Scopes('customer')
  async claimGuestOrders(@Body() body: unknown, @Req() request: Request & { auth?: AuthContext }) {
    return await this.guestConversion.claimGuestOrders(
      body ?? {},
      requireCustomerAccount(request),
      requireGuestSessionToken(request),
      conversionCorrelationId(request),
    );
  }

  /**
   * Returns the verified customer's profile, or null before first use.
   *
   * @param request - HTTP request carrying verified auth context.
   * @returns Profile response envelope.
   */
  @Get('profile')
  @Scopes('customer')
  async getProfile(@Req() request: Request & { auth?: AuthContext }) {
    return await this.service.getProfile(requireCustomerAccount(request));
  }

  /**
   * Replaces mutable customer contact preference fields.
   *
   * @param body - Untrusted replacement payload.
   * @param request - HTTP request carrying verified auth context.
   * @returns Profile response envelope.
   */
  @Put('profile')
  @Scopes('customer')
  async upsertProfile(@Body() body: unknown, @Req() request: Request & { auth?: AuthContext }) {
    return await this.service.upsertProfile(body, requireCustomerAccount(request));
  }

  /**
   * Lists active saved addresses owned by the authenticated customer.
   *
   * @param request - HTTP request carrying verified auth context.
   * @returns Address list response envelope.
   */
  @Get('addresses')
  @Scopes('customer')
  async listAddresses(@Req() request: Request & { auth?: AuthContext }) {
    return await this.service.listAddresses(requireCustomerAccount(request));
  }

  /**
   * Creates a saved delivery address for the authenticated customer.
   *
   * @param body - Untrusted creation payload.
   * @param request - HTTP request carrying verified auth context.
   * @returns Address response envelope.
   */
  @Post('addresses')
  @Scopes('customer')
  async createAddress(@Body() body: unknown, @Req() request: Request & { auth?: AuthContext }) {
    return await this.service.createAddress(body, requireCustomerAccount(request));
  }

  /**
   * Updates mutable fields on one owned active saved address.
   *
   * @param addressId - Untrusted route identifier.
   * @param body - Untrusted patch payload.
   * @param request - HTTP request carrying verified auth context.
   * @returns Address response envelope.
   */
  @Patch('addresses/:addressId')
  @Scopes('customer')
  async updateAddress(
    @Param('addressId') addressId: string,
    @Body() body: unknown,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.updateAddress(
      parseAddressId(addressId),
      body,
      requireCustomerAccount(request),
    );
  }

  /**
   * Archives one owned active address; physical deletion is unavailable.
   *
   * @param addressId - Untrusted route identifier.
   * @param request - HTTP request carrying verified auth context.
   * @returns Archival success response envelope.
   */
  @Delete('addresses/:addressId')
  @HttpCode(HttpStatus.OK)
  @Scopes('customer')
  async archiveAddress(
    @Param('addressId') addressId: string,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.archiveAddress(
      parseAddressId(addressId),
      requireCustomerAccount(request),
    );
  }

  /**
   * Makes one owned active address the customer's single default.
   *
   * @param addressId - Untrusted route identifier.
   * @param request - HTTP request carrying verified auth context.
   * @returns Profile response envelope.
   */
  @Post('addresses/:addressId/default')
  @HttpCode(HttpStatus.OK)
  @Scopes('customer')
  async setDefaultAddress(
    @Param('addressId') addressId: string,
    @Req() request: Request & { auth?: AuthContext },
  ) {
    return await this.service.setDefaultAddress(
      parseAddressId(addressId),
      requireCustomerAccount(request),
    );
  }
}

function requireGuestSessionToken(request: Request): string {
  const header = request.headers['x-cart-session'];
  const token = Array.isArray(header) ? header[0] : header;
  if (!token || typeof token !== 'string') {
    throw new UnauthorizedException('A guest cart-session token is required for conversion');
  }
  return token;
}

function conversionCorrelationId(request: Request): string {
  const header = request.headers['x-correlation-id'];
  const value = Array.isArray(header) ? header[0] : header;
  return typeof value === 'string' && value.length > 0 && value.length <= 120
    ? value
    : generateULID();
}

function requireCustomerAccount(request: Request & { auth?: AuthContext }): AuthContext {
  const auth = request.auth;
  if (!auth || auth.scope !== 'customer' || auth.tenantId) {
    throw new ForbiddenException('Customer account context is unavailable');
  }
  return auth;
}

function parseAddressId(value: string): string {
  const parsed = CustomerAddressIdSchema.safeParse(value);
  if (!parsed.success) throw new BadRequestException('Invalid address identifier');
  return parsed.data;
}
