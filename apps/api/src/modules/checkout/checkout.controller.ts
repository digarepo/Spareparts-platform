import {
  Controller,
  Post,
  Get,
  Param,
  Body,
  UseGuards,
  Request,
  HttpStatus,
  Logger,
  Header,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiParam, ApiHeader } from '@nestjs/swagger';
import { CustomerContextGuard } from '../carts/customer-context.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { CheckoutService } from './checkout.service';
import { CartsService } from '../carts/carts.service';
import { IdempotencyService, IdempotencyState } from '../../shared/services/idempotency.service';
import { buildRedisKey } from '../../redis/redis-keys';
import { CreateOrderCommand } from '../orders/dto/commands/create-order.command';
import { OrderResponseDto } from '../orders/dto/responses/order-response.dto';
import { AddressValidationPipe } from '../../shared/pipes/address-validation.pipe';
import { EthiopiaAddressDto } from '../../shared/dto/ethiopia-address.dto';
import type { AuthenticatedRequest, CheckoutRequestBody } from '../../types/request.types';
import { CheckoutQuoteResponseSchema } from '@spareparts/contracts/checkout';
import { buildCheckoutQuote, getCheckoutFinancialPolicy } from '../orders/services/order-totals';

/**
 * Checkout controller with idempotent cart-to-order conversion.
 *
 * @remarks
 * - **Scope:** Explicit checkout endpoints with idempotency guarantees
 * - **Authority:** Customer checkout with explicit intent confirmation
 * - **Security:** Customer ownership verification, tenant isolation, scope enforcement
 * - **Standards:** RESTful design, idempotency headers, comprehensive validation
 *
 * Endpoints:
 * - POST /checkout/:cartId - Process checkout with idempotency
 * - GET /checkout/:cartId/status - Get checkout eligibility status
 */
@ApiTags('checkout')
@Controller('checkout')
@UseGuards(CustomerContextGuard, ScopesGuard)
export class CheckoutController {
  private readonly logger = new Logger(CheckoutController.name);

  constructor(
    private readonly checkoutService: CheckoutService,
    private readonly cartsService: CartsService,
    private readonly idempotencyService: IdempotencyService,
  ) {}

  /**
   * Returns the server-authoritative payable quote for every non-empty active cart.
   *
   * @remarks
   * The quote is state-based rather than a bearer artifact. Its fingerprint
   * covers cart ownership, variants, quantities, captured prices and the
   * effective financial policy. Order placement re-computes it server-side;
   * a drifted fingerprint requires explicit customer reconfirmation.
   */
  @Get('quote')
  @Scopes('customer')
  @Header('Cache-Control', 'no-cache, no-store, must-revalidate')
  async getQuote(@Request() request: AuthenticatedRequest) {
    const customerId = request.user.sub;
    const view = await this.cartsService.getCarts(customerId);
    const quote = buildCheckoutQuote(view.carts, getCheckoutFinancialPolicy());
    return CheckoutQuoteResponseSchema.parse(quote);
  }

  /**
   * Checkout all of the customer's active carts — one order per tenant.
   *
   * @remarks
   * A marketplace cart is one `Cart` row per (customer, tenant); placing
   * an order converts every non-empty active cart, producing one order
   * per seller. Supports both customer JWT and guest session contexts.
   *
   * @param checkoutData - Shared checkout data (addresses, metadata)
   * @param request - HTTP request with customer context
   * @returns Created orders, one per tenant
   */
  @Post()
  @Scopes('customer')
  @Header('Cache-Control', 'no-cache, no-store, must-revalidate')
  async checkoutAll(
    @Body(new AddressValidationPipe())
    checkoutData: Omit<CreateOrderCommand, 'cartId' | 'customerId' | 'tenantId'>,
    @Request() request: AuthenticatedRequest,
  ): Promise<{ orders: OrderResponseDto[] }> {
    const customerId = request.user.sub;
    const clientKey = request.headers['idempotency-key'] as string | undefined;

    // Bulk-level idempotency is consulted before any cart-state reads:
    // after a successful first conversion the carts are no longer active,
    // so a replay would otherwise die as "Cart is empty" instead of
    // returning the original commitment (Domain AD).
    const bulkKey = clientKey
      ? buildRedisKey({
          feature: 'idempotency',
          scope: 'platform',
          parts: ['order_create_bulk', customerId, clientKey],
        })
      : undefined;

    if (bulkKey) {
      const existing = await this.idempotencyService.getResult(bulkKey);
      if (existing?.state === IdempotencyState.SUCCESS && existing.data) {
        this.logger.log('Returning cached bulk checkout success', { customerId });
        return existing.data as { orders: OrderResponseDto[] };
      }
      if (existing?.state === IdempotencyState.PROCESSING) {
        throw new BadRequestException(
          'Checkout is currently being processed. Please wait a moment and try again.',
        );
      }
      if (existing?.state === IdempotencyState.FAILED) {
        // A failed conversion did not produce a complete commitment, so
        // the same key may be retried; per-cart keys replay any carts that
        // did convert, converging instead of duplicating.
        await this.idempotencyService.deleteKey(bulkKey);
      }
    }

    const view = await this.cartsService.getCarts(customerId);
    const cartsWithItems = view.carts.filter((c) => c.items.length > 0);

    if (cartsWithItems.length === 0) {
      throw new BadRequestException('Cart is empty');
    }

    const quote = buildCheckoutQuote(view.carts, getCheckoutFinancialPolicy());
    if (!checkoutData.quoteFingerprint) {
      throw new BadRequestException(
        'Review and confirm the checkout quote before placing the order.',
      );
    }
    if (checkoutData.quoteFingerprint !== quote.quoteFingerprint) {
      throw new ConflictException(
        'Checkout amounts changed. Review the updated quote and confirm it again.',
      );
    }
    const cartQuoteFingerprints = new Map(
      quote.carts.map((cartQuote) => [cartQuote.cartId, cartQuote.quoteFingerprint]),
    );

    // Mark the bulk operation only after request validation succeeds. Quote
    // rejection, an empty cart, or malformed input must not poison the
    // client's retry key as permanently PROCESSING. The mark remains atomic,
    // so concurrent validated requests still fail closed here.
    if (bulkKey) {
      const marked = await this.idempotencyService.checkAndMarkProcessing(bulkKey);
      if (!marked.isNew) {
        if (marked.result?.state === IdempotencyState.SUCCESS && marked.result.data) {
          return marked.result.data as { orders: OrderResponseDto[] };
        }
        throw new BadRequestException(
          'Checkout is currently being processed. Please wait a moment and try again.',
        );
      }
    }

    this.logger.log(`Processing multi-cart checkout for customer: ${customerId}`, {
      cartCount: cartsWithItems.length,
      idempotencyKey: clientKey ? 'present' : 'absent',
    });

    try {
      const orders: OrderResponseDto[] = [];
      for (const cart of cartsWithItems) {
        const command = {
          ...checkoutData,
          cartId: cart.id,
          customerId,
          tenantId: cart.tenantId,
          quoteFingerprint: cartQuoteFingerprints.get(cart.id),
        } as CreateOrderCommand;

        orders.push(
          await this.checkoutService.processCheckout(cart.id, customerId, command, clientKey),
        );
      }

      this.logger.log(`Multi-cart checkout complete for customer: ${customerId}`, {
        orderCount: orders.length,
        orderIds: orders.map((o) => o.id),
      });

      if (bulkKey) {
        await this.idempotencyService.saveSuccessResult(bulkKey, { orders });
      }
      return { orders };
    } catch (error) {
      if (bulkKey) {
        await this.idempotencyService.saveFailureResult(
          bulkKey,
          error instanceof Error ? error.message : String(error),
        );
      }
      throw error;
    }
  }

  /**
   * Process checkout for a specific cart with idempotency guarantees.
   *
   * @param cartId - Cart identifier to convert to order
   * @param checkoutData - Order creation data
   * @param request - HTTP request with user context
   * @param tenantId - Tenant context from middleware
   * @returns Promise<OrderResponseDto> Created order
   */
  @Post(':cartId')
  @Scopes('customer')
  @ApiOperation({
    summary: 'Process checkout',
    description: 'Convert cart to order with idempotency guarantees',
  })
  @ApiParam({
    name: 'cartId',
    description: 'Cart identifier to checkout',
    example: '01J2QZK1X7Y8Z9A2B3C4D5E6F7',
  })
  @ApiHeader({
    name: 'Idempotency-Key',
    description: 'Optional idempotency key for retry safety',
    required: false,
    example: 'checkout-12345-unique-key',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description: 'Checkout processed successfully',
    type: OrderResponseDto,
  })
  @ApiResponse({
    status: HttpStatus.BAD_REQUEST,
    description: 'Invalid checkout data or cart not eligible',
  })
  @ApiResponse({
    status: HttpStatus.CONFLICT,
    description: 'Cart already converted or checkout conflict',
  })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Cart not found or access denied',
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required',
  })
  @Header('Cache-Control', 'no-cache, no-store, must-revalidate')
  async processCheckout(
    @Param('cartId') cartId: string,
    @Body(new AddressValidationPipe()) checkoutData: CreateOrderCommand,
    @Request() request: AuthenticatedRequest,
  ): Promise<OrderResponseDto> {
    this.logger.log(`Processing checkout for cart: ${cartId}`, {
      customerId: request.user.sub,
      idempotencyKey: request.headers['idempotency-key'] ? 'present' : 'absent',
    });

    // Extract idempotency key from headers
    const idempotencyKey = request.headers['idempotency-key'] as string;

    if (!checkoutData.quoteFingerprint) {
      throw new BadRequestException(
        'Review and confirm the checkout quote before placing the order.',
      );
    }

    // Set cart ID in checkout data — tenant is derived from the cart row
    // inside the service, never from the request.
    checkoutData.cartId = cartId;
    checkoutData.customerId = request.user.sub;

    // The review endpoint exposes both the aggregate fingerprint and one
    // fingerprint per seller cart. A single-cart checkout may confirm either
    // the cart fingerprint or, when it is the only quotable cart, the same
    // aggregate the customer reviewed. Either way conversion receives the
    // authoritative per-cart fingerprint recomputed on the server.
    const view = await this.cartsService.getCarts(request.user.sub);
    const quote = buildCheckoutQuote(view.carts, getCheckoutFinancialPolicy());
    const cartQuote = quote.carts.find((candidate) => candidate.cartId === cartId);
    if (!cartQuote) {
      throw new BadRequestException('Cart is empty');
    }
    const confirmedReviewedQuote =
      checkoutData.quoteFingerprint === cartQuote.quoteFingerprint ||
      (quote.carts.length === 1 && checkoutData.quoteFingerprint === quote.quoteFingerprint);
    if (!confirmedReviewedQuote) {
      throw new ConflictException(
        'Checkout amounts changed. Review the updated quote and confirm it again.',
      );
    }
    checkoutData.quoteFingerprint = cartQuote.quoteFingerprint;

    const order = await this.checkoutService.processCheckout(
      cartId,
      request.user.sub,
      checkoutData,
      idempotencyKey,
    );

    this.logger.log(`Successfully processed checkout for cart: ${cartId}`, {
      orderId: order.id,
      customerId: request.user.sub,
    });

    return order;
  }

  /**
   * Get checkout eligibility status for a cart.
   *
   * @param cartId - Cart identifier
   * @param request - HTTP request with user context
   * @param tenantId - Tenant context from middleware
   * @returns Promise<CheckoutStatusDto> Checkout status information
   */
  @Get(':cartId/status')
  @Scopes('customer')
  @ApiOperation({
    summary: 'Get checkout status',
    description: 'Check if cart is eligible for checkout',
  })
  @ApiParam({
    name: 'cartId',
    description: 'Cart identifier to check',
    example: '01J2QZK1X7Y8Z9A2B3C4D5E6F7',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Checkout status retrieved successfully',
    schema: {
      type: 'object',
      properties: {
        cartId: { type: 'string', example: '01J2QZK1X7Y8Z9A2B3C4D5E6F7' },
        status: {
          type: 'string',
          enum: ['eligible', 'converted', 'expired', 'not_found', 'access_denied'],
          example: 'eligible',
        },
        eligible: { type: 'boolean', example: true },
        reasons: {
          type: 'array',
          items: { type: 'string' },
          example: ['Cart is empty', 'Cart has expired'],
        },
      },
    },
  })
  @ApiResponse({
    status: HttpStatus.UNAUTHORIZED,
    description: 'Authentication required',
  })
  async getCheckoutStatus(
    @Param('cartId') cartId: string,
    @Request() request: AuthenticatedRequest,
  ): Promise<{
    cartId: string;
    status: 'eligible' | 'converted' | 'expired' | 'not_found' | 'access_denied';
    eligible: boolean;
    reasons?: string[];
  }> {
    this.logger.debug(`Getting checkout status for cart: ${cartId}`, {
      customerId: request.user.sub,
    });

    const status = await this.checkoutService.getCheckoutStatus(cartId, request.user.sub);

    this.logger.debug(`Checkout status retrieved for cart: ${cartId}`, {
      status: status.status,
      eligible: status.eligible,
    });

    return status;
  }
}
