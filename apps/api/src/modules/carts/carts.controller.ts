import {
  Controller,
  Post,
  Get,
  Put,
  Body,
  UseGuards,
  Request,
  UnauthorizedException,
  BadRequestException,
  HttpCode,
  HttpStatus,
} from '@nestjs/common';
import type { Request as ExpressRequest } from 'express';
import { TokenService } from '../../infrastructure/token.service';
import { CartsService, CartLineInput } from './carts.service';
import { GuestSessionService } from './guest-session.service';
import { CustomerContextGuard } from './customer-context.guard';

type AuthedRequest = ExpressRequest;

/**
 * Server cart endpoints for the storefront.
 *
 * @remarks
 * - **Scope:** customer context (customer JWT or guest cart session).
 * - **Authority:** The server cart is authoritative for checkout; the
 *   client cart is intent reconciled through `PUT /carts/lines`.
 * - **Endpoints:**
 *   - `POST /carts/session` — mint a guest possession token (anonymous),
 *     or identify an authenticated customer.
 *   - `GET /carts` — all active carts grouped per tenant.
 *   - `PUT /carts/lines` — full-sync of client lines to the server cart.
 *   - `GET /carts/validate` — per-line drift report, never mutates.
 */
@Controller('carts')
export class CartsController {
  constructor(
    private readonly carts: CartsService,
    private readonly guestSessions: GuestSessionService,
    private readonly tokenService: TokenService,
  ) {}

  /**
   * Establishes a cart identity. Anonymous callers receive a guest
   * possession token; authenticated customers are recognized directly.
   */
  @Post('session')
  @HttpCode(HttpStatus.OK)
  async createSession(@Request() request: ExpressRequest) {
    const authHeader = request.headers.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      try {
        const payload = await this.tokenService.validateAccessToken(authHeader.substring(7));
        if (payload.scope === 'customer') {
          return { type: 'customer' as const };
        }
      } catch {
        // Fall through to guest minting — a bad/expired JWT must not
        // block the guest path.
      }
    }

    const session = await this.guestSessions.createSession();
    return {
      type: 'guest' as const,
      sessionToken: session.token,
      expiresAt: session.expiresAt,
    };
  }

  @Get()
  @UseGuards(CustomerContextGuard)
  async getCarts(@Request() request: AuthedRequest) {
    return this.carts.getCarts(this.customerId(request));
  }

  @Put('lines')
  @UseGuards(CustomerContextGuard)
  async syncLines(
    @Request() request: AuthedRequest,
    @Body() body: { lines?: CartLineInput[] },
  ) {
    if (!body || !Array.isArray(body.lines)) {
      throw new BadRequestException('Request body must include a lines array');
    }
    return this.carts.syncLines(this.customerId(request), body.lines);
  }

  @Get('validate')
  @UseGuards(CustomerContextGuard)
  async validateCart(@Request() request: AuthedRequest) {
    return this.carts.validateCart(this.customerId(request));
  }

  private customerId(request: AuthedRequest): string {
    const sub = request.user?.sub;
    if (!sub) {
      throw new UnauthorizedException('Customer context required');
    }
    return sub;
  }
}
