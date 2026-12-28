import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  BadRequestException,
  ForbiddenException,
} from '@nestjs/common';
import { OrderRepository } from '../repositories/order.repository';
import { PrismaService } from '../../../prisma/prisma.service';
import { PasswordService } from '../../../infrastructure/password.service';
import { verifyTotp } from '../../../infrastructure/totp';
import { AuthContextManager } from '../../../prisma/auth-context.extension';
import { ulid } from 'ulid';
import { CartRepository } from '../repositories/cart.repository';
import { ProductCatalogService } from '../../catalog/services/product-catalog.service';
import { CreateOrderCommand } from '../dto/commands/create-order.command';
import { EthiopiaAddressCommand } from '../dto/commands/create-order.command';
import { GetOrderQuery, GetCustomerOrdersQuery } from '../dto/queries/get-order.query';
import { OrderResponseDto } from '../dto/responses/order-response.dto';
import {
  TenantOrderDetailResponseSchema,
  TenantOrderListResponseSchema,
  type TenantOrderDetailResponse,
  type TenantOrderListResponse,
  type TenantOrderTransitionResponse,
  type OrderCollectionView,
  type RecordOrderCollectionRequest,
  type ReverseOrderCollectionRequest,
  OrderCollectionViewSchema,
} from '@spareparts/contracts/checkout';
import { currencyMinorUnits } from '@spareparts/contracts/payments';
import { ListOrdersResponseDto } from '../dto/responses/list-orders-response.dto';
import { Decimal } from 'decimal.js';
import { EthiopianPhoneSchema } from '@spareparts/contracts/checkout';
import { extractOrderFinancialTreatment, getCheckoutFinancialPolicy } from './order-totals';
import {
  Order,
  OrderItem,
  OrderStatusHistory,
  PaymentCoverageProjection,
  OrderPaymentCollection,
  CartItem as PrismaCartItem,
} from '@prisma/client';
import { Cart, CartItem as RepositoryCartItem } from '../repositories/cart.repository';

/**
 * Order service with comprehensive business logic.
 *
 * @remarks
 * - **Scope:** Order lifecycle management with cart-to-order conversion
 * - **Authority:** Customer order operations with tenant isolation
 * - **Invariants:** Financial precision with Ethiopia 15% VAT, proper state management
 * - **Security:** Customer ownership verification, tenant isolation, audit trails
 * - **Performance:** Optimized for high-volume order processing
 * - **VAT Handling:** Ethiopia 15% VAT with price context awareness (inclusive/exclusive)
 * - **Shipping:** External delivery provider integration with tracking capabilities
 */
@Injectable()
export class OrderService {
  private readonly logger = new Logger(OrderService.name);

  constructor(
    private readonly orderRepository: OrderRepository,
    private readonly cartRepository: CartRepository,
    private readonly productCatalogService: ProductCatalogService,
    private readonly prismaService: PrismaService,
    private readonly passwordService: PasswordService,
  ) {}

  /**
   * Creates an order from cart with comprehensive business validation and VAT calculations.
   *
   * @param command - Order creation command with all required fields
   * @returns Promise<OrderResponseDto> Created order with full details
   * @throws {NotFoundException} When cart or products not found
   * @throws {ConflictException} When cart is invalid or cannot be converted
   * @throws {BadRequestException} When validation fails
   */
  async createOrderFromCart(command: CreateOrderCommand): Promise<OrderResponseDto> {
    this.logger.log(
      `Creating order from cart: ${command.cartId} for customer: ${command.customerId}`,
    );

    // Validate cart exists and belongs to customer
    const cart = await this.validateCartForConversion(
      command.cartId,
      command.customerId,
      command.tenantId,
    );

    // Validate all products are still available at the exact reviewed prices.
    await this.validateCartItems(cart.items, command.tenantId);
    if (!command.quoteFingerprint) {
      throw new BadRequestException(
        'Review and confirm the checkout quote before placing the order.',
      );
    }
    const financialPolicy = getCheckoutFinancialPolicy();

    // Convert addresses to proper format
    const shippingAddress = this.convertAddress(command.shippingAddress);
    const billingAddress = this.convertAddress(command.billingAddress);

    // Create order using repository with transaction safety
    const order = await this.orderRepository.createOrderFromCart({
      cartId: command.cartId,
      customerId: command.customerId,
      tenantId: command.tenantId,
      shippingAddress,
      billingAddress,
      quoteFingerprint: command.quoteFingerprint,
      metadata: {
        ...command.metadata,
        ipAddress: command.ipAddress,
        paymentMethodId: command.paymentMethodId,
        vatContext: {
          included: financialPolicy.priceTaxTreatment === 'inclusive',
          treatment: financialPolicy.priceTaxTreatment,
          rate: financialPolicy.vatRate,
          source: 'deployment_policy',
          determinedAt: new Date().toISOString(),
        },
      },
    });

    this.logger.log(`Successfully created order: ${order.id} from cart: ${command.cartId}`);
    return this.mapToResponseDto(order);
  }

  /**
   * Retrieves an order by ID with comprehensive validation and security checks.
   *
   * @param query - Order retrieval query with identification fields
   * @returns Promise<OrderResponseDto> Order with full details
   * @throws {NotFoundException} When order not found or access denied
   */
  async getOrder(query: GetOrderQuery): Promise<OrderResponseDto> {
    this.logger.debug(`Retrieving order: ${query.orderId} for customer: ${query.customerId}`);

    const order = await this.orderRepository.findById(
      query.orderId,
      query.tenantId,
      query.customerId,
    );

    if (!order) {
      throw new NotFoundException(`Order not found: ${query.orderId}`);
    }

    this.logger.debug(`Successfully retrieved order: ${query.orderId}`);
    return this.mapToResponseDto(order);
  }

  /**
   * Retrieves customer orders with pagination, filtering, and Ethiopia-specific sorting.
   *
   * @param query - Customer orders query with filters and pagination
   * @returns Promise<ListOrdersResponseDto> Paginated order list with metadata
   */
  async getCustomerOrders(query: GetCustomerOrdersQuery): Promise<ListOrdersResponseDto> {
    this.logger.debug(`Retrieving orders for customer: ${query.customerId}`);

    const result = await this.orderRepository.findByCustomerId(query.customerId, query.tenantId, {
      status: query.statuses?.[0], // TODO: Handle multiple statuses in repository
      dateFrom: query.dateFrom ? new Date(query.dateFrom) : undefined,
      dateTo: query.dateTo ? new Date(query.dateTo) : undefined,
      page: query.page,
      limit: query.limit,
    });

    this.logger.debug(`Retrieved ${result.orders.length} orders for customer: ${query.customerId}`);
    return this.mapToListResponseDto(result);
  }

  /**
   * Updates order status with comprehensive validation and audit trail.
   *
   * @param orderId - Order identifier
   * @param newStatus - New status value
   * @param tenantId - Tenant identifier
   * @param customerId - Customer identifier for ownership verification
   * @param initiatedBy - Who initiated the status change
   * @param reason - Reason for status change
   * @returns Promise<OrderResponseDto> Updated order with new status
   * @throws {NotFoundException} When order not found
   * @throws {ConflictException} When status transition is invalid
   */
  async updateOrderStatus(
    orderId: string,
    newStatus: string,
    tenantId: string,
    customerId: string,
    initiatedBy: string,
    reason?: string,
  ): Promise<OrderResponseDto> {
    this.logger.log(`Updating order status: ${orderId} to ${newStatus} by ${initiatedBy}`);

    // Verify order ownership
    const order = await this.orderRepository.findById(orderId, tenantId, customerId);
    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    // Update status using repository
    const updatedOrder = await this.orderRepository.updateOrderStatus({
      orderId,
      tenantId,
      newStatus,
      changedBy: initiatedBy,
      actorType: 'user',
      reason,
    });

    this.logger.log(`Successfully updated order status: ${orderId} to ${newStatus}`);
    return this.mapToResponseDto(updatedOrder);
  }

  /**
   * Updates shipping information with delivery provider tracking.
   *
   * @param orderId - Order identifier
   * @param shippingData - Shipping update data with tracking information
   * @param tenantId - Tenant identifier
   * @param customerId - Customer identifier for ownership verification
   * @returns Promise<OrderResponseDto> Updated order with shipping info
   * @throws {NotFoundException} When order not found
   */
  async updateShippingInfo(
    orderId: string,
    shippingData: {
      provider?: string;
      trackingNumber?: string;
      estimatedDelivery?: Date;
      deliveryNotes?: string;
    },
    tenantId: string,
    customerId: string,
  ): Promise<OrderResponseDto> {
    this.logger.log(`Updating shipping info for order: ${orderId}`);

    // Verify order ownership
    const order = await this.orderRepository.findById(orderId, tenantId, customerId);
    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    // Update shipping information
    const updatedOrder = await this.orderRepository.updateShippingInfo({
      orderId,
      tenantId,
      ...shippingData,
      shippedAt: shippingData.trackingNumber ? new Date() : undefined,
    });

    this.logger.log(`Successfully updated shipping info for order: ${orderId}`);
    return this.mapToResponseDto(updatedOrder);
  }

  /**
   * Cancels an order with comprehensive validation and inventory release.
   *
   * @param orderId - Order identifier
   * @param tenantId - Tenant identifier
   * @param customerId - Customer identifier for ownership verification
   * @param reason - Cancellation reason
   * @param initiatedBy - Who initiated the cancellation
   * @returns Promise<OrderResponseDto> Cancelled order
   * @throws {NotFoundException} When order not found
   * @throws {ConflictException} When order cannot be cancelled
   */
  async cancelOrder(
    orderId: string,
    tenantId: string,
    customerId: string,
    reason: string,
    initiatedBy: string,
  ): Promise<OrderResponseDto> {
    this.logger.log(`Cancelling order: ${orderId} by ${initiatedBy}`);

    // Verify order ownership and validate cancellation
    const order = await this.orderRepository.findById(orderId, tenantId, customerId);
    if (!order) {
      throw new NotFoundException(`Order not found: ${orderId}`);
    }

    // Check if order can be cancelled (business rule)
    if (!this.canCancelOrder(order)) {
      throw new ConflictException(
        `Order ${orderId} cannot be cancelled in current status: ${order.status}`,
      );
    }

    // Cancel the order and release its stock backing atomically.
    const cancelledOrder = await this.orderRepository.cancelOrderAndReleaseReservations({
      orderId,
      tenantId,
      customerId,
      newStatus: 'cancelled',
      changedBy: initiatedBy,
      actorType: 'user',
      reason,
    });

    this.logger.log(`Successfully cancelled order: ${orderId}`);
    return this.mapToResponseDto(cancelledOrder);
  }

  /**
   * Validates cart for order conversion with comprehensive business rules.
   *
   * @param cartId - Cart identifier
   * @param customerId - Customer identifier
   * @param tenantId - Tenant identifier
   * @returns Promise<Cart> Validated cart
   * @throws {NotFoundException} When cart not found
   * @throws {ConflictException} When cart cannot be converted
   * @private
   */
  private async validateCartForConversion(
    cartId: string,
    customerId: string,
    tenantId: string,
  ): Promise<Cart> {
    const cart = await this.cartRepository.findById(cartId, tenantId);

    if (!cart) {
      throw new NotFoundException(`Cart not found: ${cartId}`);
    }

    if (cart.customerId !== customerId) {
      throw new NotFoundException(`Cart access denied for customer: ${customerId}`);
    }

    if (cart.statusId !== 'active') {
      throw new ConflictException(`Cannot convert cart with status: ${cart.statusId}`);
    }

    if (cart.items.length === 0) {
      throw new ConflictException(`Cannot create order from empty cart: ${cartId}`);
    }

    // Check if cart has expired
    if (cart.expiresAt && cart.expiresAt < new Date()) {
      throw new ConflictException(`Cart has expired: ${cartId}`);
    }

    return cart;
  }

  /**
   * Validates cart items against current catalog and inventory.
   *
   * @param items - Cart items to validate
   * @param tenantId - Tenant identifier
   * @returns Promise<ValidatedItem[]> Validated items with current pricing
   * @throws {NotFoundException} When products not found
   * @throws {ConflictException} When prices changed significantly
   * @private
   */
  private async validateCartItems(
    items: RepositoryCartItem[],
    tenantId: string,
  ): Promise<ValidatedItem[]> {
    const validatedItems: ValidatedItem[] = [];

    for (const item of items) {
      // Get current product information
      const productInfo = await this.productCatalogService.getVariantPrice(
        item.catalogVariantId,
        tenantId,
      );

      if (!productInfo) {
        throw new NotFoundException(`Product not found: ${item.catalogVariantId}`);
      }

      if (productInfo.price === null) {
        throw new ConflictException(
          `Product is no longer purchasable: ${productInfo.name}. ` +
            `Please remove it from your cart and try again.`,
        );
      }

      // The quote the customer reviewed is based on the server cart's captured
      // price. Any catalog drift requires an explicit cart re-synchronization
      // and a newly confirmed quote; silent tolerance would break quote/order agreement.
      const observedPrice = new Decimal(item.observedUnitPrice);
      const currentPrice = new Decimal(productInfo.price);

      if (!observedPrice.equals(currentPrice)) {
        this.logger.warn(
          `Price verification failed for variant ${item.catalogVariantId}: ` +
            `observed=${item.observedUnitPrice}, current=${productInfo.price}`,
        );

        throw new ConflictException(
          `Product price has changed for ${productInfo.name}. ` +
            `Please refresh your cart and review the updated checkout quote.`,
        );
      }

      validatedItems.push({
        ...item,
        currentPrice: productInfo.price,
        productName: productInfo.name,
        variantName: productInfo.variantName,
      });
    }

    return validatedItems;
  }

  /**
   * Converts address command to proper address format.
   *
   * @param addressCommand - Address command from request
   * @returns Record<string, unknown> Formatted address
   * @private
   */
  private convertAddress(addressCommand: EthiopiaAddressCommand): Record<string, unknown> {
    const phone = EthiopianPhoneSchema.safeParse(addressCommand.phoneNumber);
    const alternative = EthiopianPhoneSchema.optional().safeParse(
      addressCommand.alternativePhoneNumber,
    );
    if (!phone.success || !alternative.success) {
      throw new BadRequestException('Enter a valid Ethiopian mobile number.');
    }
    return {
      street: addressCommand.street,
      city: addressCommand.city,
      state: addressCommand.state,
      postalCode: addressCommand.postalCode,
      subCity: addressCommand.subCity,
      woreda: addressCommand.woreda,
      country: addressCommand.country,
      phoneNumber: phone.data,
      alternativePhoneNumber: alternative.data,
    };
  }

  /**
   * Checks if order can be cancelled based on business rules.
   *
   * @param order - Order entity
   * @returns boolean True if order can be cancelled
   * @private
   */
  /** Lists privacy-safe tenant order projections. */
  async getTenantOrders(
    tenantId: string,
    options: {
      status?: string;
      dateFrom?: string;
      dateTo?: string;
      search?: string;
      page?: number;
      limit?: number;
      viewerAccountId?: string;
    },
  ): Promise<TenantOrderListResponse> {
    const result = await this.orderRepository.findTenantOrders(tenantId, {
      ...options,
      dateFrom: options.dateFrom ? new Date(options.dateFrom) : undefined,
      dateTo: options.dateTo ? new Date(options.dateTo) : undefined,
    });
    return TenantOrderListResponseSchema.parse({
      orders: result.orders.map((order) => this.mapTenantOrderSummary(order)),
      pagination: result.pagination,
    });
  }

  /**
   * Returns privacy-safe tenant order detail. When the caller's account is
   * known, an authorized successful read also records the staff member's
   * view evidence (per-order, per-account); the response then reports the
   * just-recorded view time so list and detail agree immediately.
   */
  async getTenantOrder(
    orderId: string,
    tenantId: string,
    viewerAccountId?: string,
  ): Promise<TenantOrderDetailResponse> {
    const order = await this.orderRepository.findTenantOrder(orderId, tenantId, viewerAccountId);
    if (!order) throw new NotFoundException(`Order not found: ${orderId}`);
    // Record only after the authorized read succeeded: a 404 or failed load
    // must never fabricate view evidence for an order the staff member
    // never saw.
    const recordedViewAt = viewerAccountId
      ? await this.orderRepository.recordOrderView(orderId, tenantId, viewerAccountId)
      : null;
    const metadata = (order.metadata as Record<string, unknown> | null) ?? {};
    const { vatIncluded, priceTaxTreatment } = extractOrderFinancialTreatment(metadata);
    // Remaining fulfillable quantity is authoritative here: quantities
    // committed to non-cancelled fulfillments mirror the composition invariant
    // enforced by fulfillment creation. Cancelled fulfillments release their
    // lines back into the fulfillable remainder.
    const committedByLine = new Map<string, number>();
    for (const fulfillment of order.fulfillments ?? []) {
      if (fulfillment.status === 'cancelled') continue;
      for (const fulfillmentItem of fulfillment.items ?? []) {
        committedByLine.set(
          fulfillmentItem.orderItemId,
          (committedByLine.get(fulfillmentItem.orderItemId) ?? 0) + fulfillmentItem.quantity,
        );
      }
    }
    return TenantOrderDetailResponseSchema.parse({
      ...this.mapTenantOrderSummary(order),
      // The read just recorded a fresh view; report it so the response
      // reflects the order's post-open state rather than the pre-read row.
      ...(recordedViewAt ? { lastViewedAt: recordedViewAt.toISOString() } : {}),
      currency: order.currency ?? 'ETB',
      items: order.items.map((item: any) => ({
        id: item.id,
        catalogVariantId: item.catalogVariantId,
        productName: item.productName,
        variantName: item.variantName,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        totalPrice: item.totalPrice,
        fulfilledQuantity: committedByLine.get(item.id) ?? 0,
      })),
      fulfillments: (order.fulfillments ?? []).map((fulfillment: any) => ({
        id: fulfillment.id,
        method: fulfillment.fulfillmentMethod,
        status: fulfillment.status,
        itemCount: (fulfillment.items ?? []).length,
        createdAt: fulfillment.createdAt.toISOString(),
        updatedAt: fulfillment.updatedAt.toISOString(),
      })),
      subtotalAmount: order.subtotalAmount,
      taxAmount: order.taxAmount,
      shippingAmount: order.shippingAmount,
      ...(vatIncluded !== undefined ? { vatIncluded } : {}),
      ...(priceTaxTreatment ? { priceTaxTreatment } : {}),
      collection: order.paymentCollections?.[0]
        ? this.toOrderCollectionView(order.paymentCollections[0])
        : null,
      ...(typeof metadata.paymentMethodId === 'string'
        ? { paymentMethodId: metadata.paymentMethodId }
        : {}),
      timeline: (order.statusHistory ?? []).map((entry: any) => ({
        id: entry.id,
        previousStatus: entry.previousStatus ?? null,
        newStatus: entry.newStatus,
        actorType: entry.actorType,
        reason: entry.reason ?? null,
        changedAt: entry.changedAt.toISOString(),
      })),
    });
  }

  /** Executes a bounded, auditable tenant order transition. */
  async transitionTenantOrder(
    orderId: string,
    tenantId: string,
    targetStatus: 'confirmed' | 'cancelled' | 'in_progress' | 'shipped' | 'completed' | 'failed',
    reason: string,
    actorAccountId: string,
    correlationReference: string,
  ): Promise<TenantOrderTransitionResponse> {
    try {
      const result = await this.orderRepository.transitionTenantOrder({
        orderId,
        tenantId,
        targetStatus,
        reason,
        changedBy: actorAccountId,
        correlationId: correlationReference,
      });
      return {
        success: true,
        orderId,
        previousStatus: result.previousStatus,
        newStatus: targetStatus,
        auditReference: result.transitionAuditId,
        correlationReference,
      };
    } catch (error) {
      await this.recordTenantTransitionFailure({
        orderId,
        tenantId,
        targetStatus,
        reason,
        actorAccountId,
        correlationReference,
        error,
      });
      throw error;
    }
  }

  /**
   * Records a failed tenant transition attempt as durable audit evidence.
   *
   * Failure rows are written outside the rolled-back mutation transaction under
   * an internal system context. Failure detail is a sanitized classification,
   * never raw internals.
   */
  private async recordTenantTransitionFailure(data: {
    orderId: string;
    tenantId: string;
    targetStatus: string;
    reason: string;
    actorAccountId: string;
    correlationReference: string;
    error: unknown;
  }): Promise<void> {
    try {
      const failureReason = this.classifyTransitionFailure(data.error);
      await AuthContextManager.withInternalContext(
        'admin',
        data.actorAccountId,
        'Record denied tenant order transition attempt',
        async () => {
          await this.prismaService.db.orderTransitionAudit.create({
            data: {
              id: ulid(),
              tenantId: data.tenantId,
              orderId: data.orderId,
              targetStatus: data.targetStatus,
              outcome: 'failure',
              actorAccountId: data.actorAccountId,
              actorScope: 'tenant',
              actorType: 'tenant',
              reason: data.reason,
              failureReason,
              correlationId: data.correlationReference,
            },
          });
        },
      );
    } catch (auditError) {
      this.logger.error('Failed to persist order transition failure audit', {
        orderId: data.orderId,
        error: auditError instanceof Error ? auditError.message : String(auditError),
      });
    }
  }

  private classifyTransitionFailure(error: unknown): string {
    const status = (error as { status?: unknown })?.status;
    if (typeof status === 'number') return `http_${status}`;
    if (error instanceof NotFoundException) return 'http_404';
    if (error instanceof ConflictException) return 'http_409';
    if (error instanceof BadRequestException) return 'http_400';
    return 'internal_error';
  }

  /**
   * Records an explicit full cash collection for a cash-on-delivery order.
   *
   * @remarks Idempotent: replaying the recording returns the existing active
   * collection unchanged. The expected amount is the server-authoritative
   * order total; the request may only confirm the exact amount.
   */
  async recordOrderCollection(
    orderId: string,
    tenantId: string,
    actorAccountId: string,
    request: RecordOrderCollectionRequest,
  ): Promise<{ collection: OrderCollectionView; alreadyRecorded: boolean }> {
    const result = await this.orderRepository.recordOrderCollection({
      orderId,
      tenantId,
      actorAccountId,
      request,
      correlationId: ulid(),
    });
    return {
      collection: this.toOrderCollectionView(result.collection),
      alreadyRecorded: result.alreadyRecorded,
    };
  }

  /**
   * Reverses an active collection with a mandatory recorded reason.
   * Corrections are additive: the original record is preserved.
   */
  async reverseOrderCollection(
    orderId: string,
    tenantId: string,
    actorAccountId: string,
    request: ReverseOrderCollectionRequest,
  ): Promise<OrderCollectionView> {
    // Financial reversal requires fresh step-up proof of the actor's own
    // credentials before any mutation: current password always, plus a TOTP
    // code when the account holds an enabled MFA enrollment. The failure is
    // deliberately uniform so the response cannot oracle which factor failed.
    await this.assertCollectionStepUp(actorAccountId, request);
    const collection = await this.orderRepository.reverseOrderCollection({
      orderId,
      tenantId,
      actorAccountId,
      reversalReason: request.reason,
      correlationId: ulid(),
    });
    return this.toOrderCollectionView(collection);
  }

  /** Returns the latest collection state for a tenant-scoped order. */
  async getTenantOrderCollection(
    orderId: string,
    tenantId: string,
  ): Promise<{ collection: OrderCollectionView | null; history: OrderCollectionView[] }> {
    const order = await this.orderRepository.findTenantOrder(orderId, tenantId);
    if (!order) throw new NotFoundException(`Order not found: ${orderId}`);
    const rows = await this.orderRepository.findOrderCollectionHistory(orderId, tenantId);
    const history = rows.map((row) => this.toOrderCollectionView(row));
    return { collection: history[0] ?? null, history };
  }

  /**
   * Step-up authentication for collection reversal: the actor proves their
   * own current password, and additionally a fresh TOTP code when an enabled
   * enrollment exists. Secrets are compared in memory and never persisted or
   * logged.
   */
  private async assertCollectionStepUp(
    actorAccountId: string,
    request: ReverseOrderCollectionRequest,
  ): Promise<void> {
    const account = await this.prismaService.db.account.findUnique({
      where: { id: actorAccountId },
      select: {
        identity: {
          select: {
            passwordCredentials: { select: { passwordHash: true } },
            mfaEnrollments: { where: { status: 'enabled' }, select: { secret: true } },
          },
        },
      },
    });
    const hash = account?.identity?.passwordCredentials[0]?.passwordHash;
    const passwordOk =
      !!hash &&
      (await this.passwordService.verifyPassword(request.stepUpPassword, hash).catch(() => false));
    const mfaSecret = account?.identity?.mfaEnrollments[0]?.secret;
    const mfaOk =
      !mfaSecret || (!!request.stepUpMfaCode && verifyTotp(request.stepUpMfaCode, mfaSecret));
    if (!passwordOk || !mfaOk) {
      throw new ForbiddenException('Step-up authentication failed for collection reversal');
    }
  }

  /** Converts integer minor units to an exact decimal major-unit string. */
  private minorUnitsToDecimalString(minor: bigint | number, currency: string): string {
    const exponent = currencyMinorUnits(currency);
    const sign = BigInt(minor) < 0n ? '-' : '';
    const digits = BigInt(minor)
      .toString()
      .replace('-', '')
      .padStart(exponent + 1, '0');
    if (exponent === 0) return `${sign}${digits}`;
    return `${sign}${digits.slice(0, -exponent)}.${digits.slice(-exponent)}`;
  }

  /** Customer-safe collection summary: state and receipt, no actor internals. */
  private toCollectionSummary(row: OrderPaymentCollection): {
    status: string;
    currency: string;
    expectedAmount: string;
    collectedAmount: string;
    collectedAt: Date;
    receiptReference: string | null;
  } {
    return {
      status: row.status,
      currency: row.currency,
      expectedAmount: this.minorUnitsToDecimalString(row.expectedAmountMinor, row.currency),
      collectedAmount: this.minorUnitsToDecimalString(row.collectedAmountMinor, row.currency),
      collectedAt: row.collectedAt,
      receiptReference: row.receiptReference,
    };
  }

  /** Full collection view for authorized tenant/platform callers. */
  private toOrderCollectionView(row: OrderPaymentCollection): OrderCollectionView {
    return OrderCollectionViewSchema.parse({
      id: row.id,
      orderId: row.orderId,
      status: row.status,
      currency: row.currency,
      expectedAmount: this.minorUnitsToDecimalString(row.expectedAmountMinor, row.currency),
      collectedAmount: this.minorUnitsToDecimalString(row.collectedAmountMinor, row.currency),
      collectedAt: row.collectedAt.toISOString(),
      receiptReference: row.receiptReference ?? undefined,
      recordedBy: row.recordedByAccountId ?? undefined,
      recordedAt: row.createdAt.toISOString(),
      reason: row.reason ?? undefined,
      reversedAt: row.reversedAt?.toISOString(),
      reversedBy: row.reversedByAccountId ?? undefined,
      reversalReason: row.reversalReason ?? undefined,
    });
  }

  /**
   * Rolls every non-cancelled fulfillment up to one honest list chip.
   *
   * @remarks
   * - No live fulfillment rows: preparation has not started.
   * - Any live row short of completed: open preparation work exists.
   * - Every live row completed: coverage decides fulfilled versus partial.
   * Cancelled fulfillments never count; they are dead records by definition.
   */
  private rollupFulfillmentStatus(
    fulfillments: { status: string; items?: { quantity: number }[] }[] | undefined,
    orderedUnits: number,
  ): string {
    const live = (fulfillments ?? []).filter((fulfillment) => fulfillment.status !== 'cancelled');
    if (live.length === 0) return 'not_started';
    if (live.some((fulfillment) => fulfillment.status !== 'completed')) return 'in_progress';
    const fulfilledUnits = live.reduce(
      (sum, fulfillment) =>
        sum + (fulfillment.items ?? []).reduce((itemSum, item) => itemSum + item.quantity, 0),
      0,
    );
    return fulfilledUnits >= orderedUnits ? 'fulfilled' : 'partially_fulfilled';
  }

  private mapTenantOrderSummary(order: any) {
    const authoritativeItems = order.items as { quantity: number }[];
    const orderedUnits = authoritativeItems.reduce((sum, item) => sum + item.quantity, 0);
    const firstItem = authoritativeItems[0] as
      | { productName?: string; variantName?: string; quantity: number }
      | undefined;
    return {
      id: order.id,
      status: order.status,
      createdAt: order.createdAt.toISOString(),
      totalAmount: order.totalAmount,
      totalItems: orderedUnits,
      lineCount: authoritativeItems.length,
      firstLine:
        firstItem?.productName && firstItem.variantName
          ? {
              productName: firstItem.productName,
              variantName: firstItem.variantName,
              quantity: firstItem.quantity,
            }
          : null,
      paymentStatus:
        order.paymentCoverageProjection?.coverageStatus ??
        order.payments?.[0]?.status ??
        (order.paymentCollections?.[0]?.status === 'recorded'
          ? 'collected'
          : order.paymentCollections?.[0]?.status === 'reversed'
            ? 'collection_reversed'
            : 'not_recorded'),
      fulfillmentStatus: this.rollupFulfillmentStatus(order.fulfillments, orderedUnits),
      liveFulfillmentCount: ((order.fulfillments as { status: string }[] | undefined) ?? []).filter(
        (fulfillment) => fulfillment.status !== 'cancelled',
      ).length,
      // The filtered include returns at most one row — the requesting
      // account's own view evidence. Absent include or empty array means
      // unviewed.
      lastViewedAt:
        (order.merchantOrderViews as { lastViewedAt: Date }[] | undefined)?.[0]?.lastViewedAt.toISOString() ??
        null,
    };
  }

  private canCancelOrder(order: Order & { items: OrderItem[] }): boolean {
    const nonCancellableStatuses = ['shipped', 'completed', 'cancelled'];
    return !nonCancellableStatuses.includes(order.status);
  }

  /**
   * Maps order entity to response DTO with proper data transformation.
   *
   * @param order - Order entity from database
   * @returns OrderResponseDto Transformed order response
   * @private
   */
  private mapToResponseDto(
    order: Order & {
      items: OrderItem[];
      statusHistory?: Pick<OrderStatusHistory, 'newStatus' | 'changedAt'>[];
      paymentCoverageProjection?: PaymentCoverageProjection | null;
      paymentCollections?: OrderPaymentCollection[];
    },
  ): OrderResponseDto {
    const metadata = (order.metadata as Record<string, unknown>) || {};

    // Milestone timestamps derive from the append-only status history, the
    // authoritative state-transition evidence. `shippedAt`/`deliveredAt`
    // columns remain operational shipping facts and act as fallback truth
    // for orders shipped before history capture or through operational paths.
    const history = [...(order.statusHistory ?? [])].sort(
      (a, b) => a.changedAt.getTime() - b.changedAt.getTime(),
    );
    const firstReached = (status: string): Date | undefined =>
      history.find((entry) => entry.newStatus === status)?.changedAt;

    const projection = order.paymentCoverageProjection;
    const { vatIncluded, priceTaxTreatment } = extractOrderFinancialTreatment(metadata);

    return {
      id: order.id,
      customerId: order.customerId,
      statusId: order.status,
      statusLabel: this.getStatusLabel(order.status),
      totalItems: order.items.reduce((sum, item) => sum + item.quantity, 0),
      lineCount: order.items.length,
      items: order.items.map((item: OrderItem) => ({
        id: item.id,
        orderId: item.orderId,
        tenantId: item.tenantId,
        catalogVariantId: item.catalogVariantId,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        totalPrice: item.totalPrice,
        productName: item.productName,
        variantName: item.variantName,
        createdAt: item.createdAt,
        inventoryReservationId: item.inventoryReservationId,
        variantAttributes: item.variantAttributes as Record<string, unknown>,
        pricingMetadata: item.pricingMetadata as Record<string, unknown>,
      })),
      totals: {
        subtotalAmount: order.subtotalAmount,
        taxAmount: order.taxAmount,
        shippingAmount: order.shippingAmount,
        totalAmount: order.totalAmount,
        ...(vatIncluded !== undefined ? { vatIncluded } : {}),
        ...(priceTaxTreatment ? { priceTaxTreatment } : {}),
      },
      addresses: {
        shipping: order.shippingAddress as any,
        billing: order.billingAddress as any,
      },
      timestamps: {
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
        confirmedAt: firstReached('confirmed'),
        shippedAt: firstReached('shipped') ?? order.shippedAt ?? undefined,
        deliveredAt: order.deliveredAt ?? undefined,
        completedAt: firstReached('completed'),
        cancelledAt: firstReached('cancelled'),
        estimatedShipAt: order.estimatedShipAt ?? undefined,
      },
      // Customer-safe projection: actor references and tenant free-text
      // reasons are internal operational evidence and are stripped here.
      ...(order.statusHistory
        ? {
            statusHistory: history.map((entry) => ({
              status: entry.newStatus,
              changedAt: entry.changedAt,
            })),
          }
        : {}),
      // Coverage answers only whether the financial obligation is covered;
      // it never implies fulfillment or completion (Domain S).
      ...(projection
        ? {
            paymentCoverage: {
              coverageStatus: projection.coverageStatus as 'insufficient' | 'partial' | 'complete',
              amountDueMinor: Number(projection.amountDueMinor),
              amountCoveredMinor: Number(projection.amountCoveredMinor),
              currency: projection.currency,
              evaluatedAt: projection.evaluatedAt,
            },
          }
        : {}),
      // Collection state is customer-visible truth: whether the merchant has
      // recorded receiving the cash for this obligation.
      ...(order.paymentCollections?.[0]
        ? {
            collection: this.toCollectionSummary(order.paymentCollections[0]),
          }
        : {}),
      metadata,
    };
  }

  /**
   * Maps order list result to list response DTO.
   *
   * @param result - Order list result from repository
   * @returns ListOrdersResponseDto Transformed list response
   * @private
   */
  private mapToListResponseDto(result: OrderListResult): ListOrdersResponseDto {
    return {
      orders: result.orders.map((order) => this.mapToResponseDto(order)),
      pagination: {
        page: result.pagination.page,
        limit: result.pagination.limit,
        total: result.pagination.total,
        totalPages: result.pagination.totalPages,
        hasMore: result.pagination.hasNext,
      },
      filters: {}, // TODO: Return applied filters
      sort: {}, // TODO: Return applied sorting
    };
  }

  /**
   * Maps status ID to human-readable label.
   *
   * @param statusId - Status identifier
   * @returns string Human-readable status label
   * @private
   */
  private getStatusLabel(statusId: string): string {
    const statusMap: Record<string, string> = {
      pending: 'pending',
      confirmed: 'confirmed',
      in_progress: 'in_progress',
      shipped: 'shipped',
      completed: 'completed',
      cancelled: 'cancelled',
      failed: 'failed',
    };
    return statusMap[statusId] || statusId;
  }
}

// Type definitions for the service
interface ValidatedItem extends RepositoryCartItem {
  currentPrice: string;
  productName: string;
  variantName: string;
}

interface OrderListResult {
  orders: (Order & {
    items: OrderItem[];
    statusHistory?: Pick<OrderStatusHistory, 'newStatus' | 'changedAt'>[];
    paymentCoverageProjection?: PaymentCoverageProjection | null;
  })[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
}
