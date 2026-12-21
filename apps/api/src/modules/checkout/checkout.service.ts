import {
  Injectable,
  Logger,
  ConflictException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { OrderService } from '../orders/services/order.service';
import { CartRepository } from '../orders/repositories/cart.repository';
import { CreateOrderCommand } from '../orders/dto/commands/create-order.command';
import { IdempotencyService, IdempotencyState } from '../../shared/services/idempotency.service';
import { OrderResponseDto } from '../orders/dto/responses/order-response.dto';
import { MailService } from '../../mail/mail.service';
import { PaymentProviderRegistry } from '../payments/providers/payment-provider.registry';
import { MetricsHooks, safeObserve } from '../../infrastructure/observability';

/**
 * Checkout service with idempotent cart-to-order conversion.
 *
 * @remarks
 * - **Scope:** Explicit cart-to-order transition with idempotency
 * - **Authority:** Customer checkout with explicit intent confirmation
 * - **Invariants:** No duplicate orders, no ghost orders, financial integrity
 * - **Security:** Customer ownership verification, tenant isolation
 *
 * Features:
 * - Idempotent checkout with idempotency keys
 * - Cart validation and inventory verification
 * - Single-use checkout tokens
 * - Comprehensive audit logging
 * - Production-grade error handling
 */
@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);

  constructor(
    private readonly orderService: OrderService,
    private readonly cartRepository: CartRepository,
    private readonly idempotencyService: IdempotencyService,
    private readonly mailService: MailService,
    private readonly metrics: MetricsHooks,
    private readonly paymentProviders: PaymentProviderRegistry,
  ) {}

  /**
   * Process checkout with idempotency guarantees.
   *
   * @param cartId - Cart identifier to convert to order
   * @param customerId - Customer identifier
   * @param tenantId - Tenant identifier
   * @param idempotencyKey - Optional idempotency key for retry safety
   * @param checkoutData - Order creation data
   * @returns Promise<OrderResponseDto> Created order
   * @throws {NotFoundException} When cart not found or access denied
   * @throws {ConflictException} When cart cannot be checked out
   * @throws {BadRequestException} When idempotency key was already used
   */
  async processCheckout(
    cartId: string,
    customerId: string,
    checkoutData: CreateOrderCommand,
    clientIdempotencyKey?: string,
  ): Promise<OrderResponseDto> {
    this.assertPaymentMethodAvailable(checkoutData);
    // Tenant attribution is read from the cart row — never from the
    // client. Customer JWTs carry no tenant context.
    const cart = await this.cartRepository.findByIdForCustomer(cartId, customerId);
    if (!cart) {
      throw new NotFoundException(`Cart not found: ${cartId}`);
    }

    const tenantId = cart.tenantId;

    const operationKey = clientIdempotencyKey
      ? this.idempotencyService.generateCheckoutKey({
          tenantId,
          customerId,
          cartId,
          clientKey: clientIdempotencyKey,
        })
      : undefined;

    this.logger.log(`Processing checkout for cart: ${cartId}`, {
      customerId,
      tenantId,
      idempotencyKey: operationKey ? 'present' : 'absent',
    });

    // Handle idempotency with atomic operations
    if (operationKey) {
      let idempotencyResult = await this.idempotencyService.checkAndMarkProcessing(operationKey);

      // A failed conversion did not produce an order, so the same key may
      // be retried. Re-mark it atomically; concurrent retries still fail
      // closed as PROCESSING rather than duplicating conversion work.
      if (!idempotencyResult.isNew && idempotencyResult.result?.state === IdempotencyState.FAILED) {
        await this.idempotencyService.deleteKey(operationKey);
        idempotencyResult = await this.idempotencyService.checkAndMarkProcessing(operationKey);
      }

      if (!idempotencyResult.isNew) {
        // Key already exists - handle based on state
        const existingResult = idempotencyResult.result;

        if (existingResult?.state === IdempotencyState.SUCCESS) {
          this.logger.log(`Returning cached checkout success`, {
            cartId,
            customerId,
            tenantId,
            orderId: existingResult.reference?.id ?? (existingResult.data as OrderResponseDto)?.id,
          });

          if (existingResult.reference?.type === 'order') {
            return this.orderService.getOrder({
              orderId: existingResult.reference.id,
              customerId,
              tenantId,
            });
          }

          return existingResult.data as OrderResponseDto;
        }

        if (existingResult?.state === IdempotencyState.PROCESSING) {
          this.logger.log(`Checkout is still processing for the supplied idempotency key`, {
            cartId,
            customerId,
            tenantId,
          });

          throw new BadRequestException(
            'Checkout is currently being processed. Please wait a moment and try again.',
          );
        }

        if (existingResult?.state === IdempotencyState.FAILED) {
          this.logger.log(`Previous checkout failed for the supplied idempotency key`, {
            cartId,
            customerId,
            tenantId,
            error: existingResult.error,
          });

          throw new BadRequestException(
            `Previous checkout attempt failed: ${existingResult.error}. Please try again.`,
          );
        }

        // If no valid result, allow retry (might be corrupted data)
        this.logger.warn(`Invalid idempotency state; allowing retry`, {
          cartId,
          customerId,
          tenantId,
          state: existingResult?.state,
        });
      }
    }

    try {
      // Check if cart is already converted inside the failure-recording
      // boundary; otherwise this deterministic conflict would strand the
      // client's idempotency key as PROCESSING.
      if (cart.statusId === 'converted') {
        throw new ConflictException(`Cart already converted: ${cartId}`);
      }

      // Create order from cart using the existing order service
      checkoutData.tenantId = tenantId;
      const order = await this.orderService.createOrderFromCart(checkoutData);

      // Store the successful result for idempotency
      if (operationKey) {
        await this.idempotencyService.saveSuccessReference(operationKey, {
          type: 'order',
          id: order.id,
        });
      }

      const contactEmail = checkoutData.metadata?.['contactEmail'];
      if (typeof contactEmail === 'string' && contactEmail.includes('@')) {
        await this.mailService.send({
          template: 'order_confirmation',
          correlationId: order.id,
          message: {
            to: contactEmail,
            subject: `Order ${order.id} received`,
            text: [
              'Your order has been received.',
              '',
              `Order reference: ${order.id}`,
              `Total: ETB ${order.totals.totalAmount}`,
              '',
              'The seller will confirm availability and arrange delivery. Payment failure does not cancel this order.',
            ].join('\n'),
          },
        });
      }

      safeObserve('order_creation_metrics', () => {
        this.metrics.incrementCounter('order_creation_total', {
          route_class: 'checkout',
          result: 'success',
        });
      });

      this.logger.log(`Successfully processed checkout for cart: ${cartId}`, {
        orderId: order.id,
        customerId,
        tenantId,
        idempotencyKey: operationKey ? 'present' : 'absent',
      });

      return order;
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);

      safeObserve('order_creation_metrics', () => {
        this.metrics.incrementCounter('order_creation_total', {
          route_class: 'checkout',
          result: 'failure',
        });
      });

      // Save failure result for idempotency
      if (operationKey) {
        await this.idempotencyService.saveFailureResult(operationKey, errorMessage);
      }

      this.logger.error(`Checkout failed for cart: ${cartId}`, {
        customerId,
        tenantId,
        error: errorMessage,
        idempotencyKey: operationKey ? 'present' : 'absent',
      });

      // Re-throw known exceptions
      if (error instanceof NotFoundException || error instanceof ConflictException) {
        throw error;
      }

      // Wrap unknown errors
      throw new BadRequestException(`Checkout failed: ${errorMessage}`);
    }
  }

  /**
   * Validate checkout eligibility before processing.
   *
   * @param cartId - Cart identifier
   * @param customerId - Customer identifier
   * @param tenantId - Tenant identifier
   * @returns Promise<boolean> Whether cart is eligible for checkout
   */
  /**
   * Fails closed on explicit online payment method selections while payments
   * are disabled. Cash on delivery and an absent selection stay allowed;
   * the check runs before any order state is created.
   */
  private assertPaymentMethodAvailable(command: CreateOrderCommand): void {
    if (!this.paymentProviders.paymentsDisabled()) return;
    const requested = [command.paymentMethodId, command.metadata?.['paymentMethod']].filter(
      (value): value is string => typeof value === 'string' && value.length > 0,
    );
    if (requested.some((value) => value !== 'cash_on_delivery')) {
      throw new BadRequestException(
        'The selected payment method is unavailable on this deployment',
      );
    }
  }

  async validateCheckoutEligibility(cartId: string, customerId: string): Promise<boolean> {
    this.logger.debug(`Validating checkout eligibility for cart: ${cartId}`);

    try {
      const cart = await this.cartRepository.findByIdForCustomer(cartId, customerId);

      if (!cart) {
        this.logger.debug(`Cart not found: ${cartId}`);
        return false;
      }

      if (cart.customerId !== customerId) {
        this.logger.debug(`Cart access denied for customer: ${customerId}`);
        return false;
      }

      if (cart.statusId !== 'active') {
        this.logger.debug(`Cart not active: ${cartId}, status: ${cart.statusId}`);
        return false;
      }

      if (cart.items.length === 0) {
        this.logger.debug(`Cart is empty: ${cartId}`);
        return false;
      }

      // Check if cart has expired
      if (cart.expiresAt && cart.expiresAt < new Date()) {
        this.logger.debug(`Cart has expired: ${cartId}`);
        return false;
      }

      this.logger.debug(`Cart eligible for checkout: ${cartId}`);
      return true;
    } catch (error) {
      this.logger.error(`Error validating checkout eligibility for cart: ${cartId}`, {
        error: error instanceof Error ? error.message : String(error),
      });
      return false;
    }
  }

  /**
   * Get checkout status for a cart.
   *
   * @param cartId - Cart identifier
   * @param customerId - Customer identifier
   * @param tenantId - Tenant identifier
   * @returns Promise<CheckoutStatusDto> Checkout status information
   */
  async getCheckoutStatus(
    cartId: string,
    customerId: string,
  ): Promise<{
    cartId: string;
    status: 'eligible' | 'converted' | 'expired' | 'not_found' | 'access_denied';
    eligible: boolean;
    reasons?: string[];
  }> {
    this.logger.debug(`Getting checkout status for cart: ${cartId}`);

    const cart = await this.cartRepository.findByIdForCustomer(cartId, customerId);

    if (!cart) {
      return {
        cartId,
        status: 'not_found',
        eligible: false,
        reasons: ['Cart not found'],
      };
    }

    if (cart.customerId !== customerId) {
      return {
        cartId,
        status: 'access_denied',
        eligible: false,
        reasons: ['Access denied'],
      };
    }

    if (cart.statusId === 'converted') {
      return {
        cartId,
        status: 'converted',
        eligible: false,
        reasons: ['Cart already converted to order'],
      };
    }

    const reasons: string[] = [];

    if (cart.statusId !== 'active') {
      reasons.push(`Cart status is ${cart.statusId}, not active`);
    }

    if (cart.items.length === 0) {
      reasons.push('Cart is empty');
    }

    if (cart.expiresAt && cart.expiresAt < new Date()) {
      reasons.push('Cart has expired');
    }

    return {
      cartId,
      status: reasons.length === 0 ? 'eligible' : 'expired',
      eligible: reasons.length === 0,
      reasons: reasons.length > 0 ? reasons : undefined,
    };
  }
}
