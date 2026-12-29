import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
  BadRequestException,
} from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { ulid } from 'ulid';
import {
  PrismaClient,
  Prisma,
  Order,
  OrderItem,
  OrderStatusHistory,
  PaymentCoverageProjection,
  OrderPaymentCollection,
} from '@prisma/client';
import { decimalStringToMinorUnits } from '@spareparts/contracts/payments';
import {
  ORDER_EVENT_SCHEMA_VERSION,
  OrderEventPayloadSchema,
  type OrderEventType,
} from '@spareparts/contracts/checkout';
import type { RecordOrderCollectionRequest } from '@spareparts/contracts/checkout';
import { ORDER_RESERVATION_HOLD_MS } from '../../../policy/operational-policies';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  cartQuoteFingerprint,
  computeOrderTotals,
  getCheckoutFinancialPolicy,
} from '../services/order-totals';
import { AuthContextManager } from '../../../prisma/auth-context.extension';

/**
 * Order repository with transaction support, VAT calculations, and Ethiopia-specific features.
 *
 * @remarks
 * - **Scope:** Order data access layer with comprehensive business logic
 * - **Authority:** Database operations for order management with RLS enforcement
 * - **Invariants:** All operations maintain data integrity and financial precision
 * - **Security:** Tenant isolation enforced at database level via RLS policies
 * - **VAT Handling:** Ethiopia 15% VAT with price context awareness
 * - **Shipping:** External delivery provider integration with tracking
 */
@Injectable()
export class OrderRepository {
  private readonly logger = new Logger(OrderRepository.name);

  /**
   * Accesses the shared auth-context-extended Prisma client.
   *
   * @remarks Every query must carry the request's RLS context — a raw
   * `PrismaClient` would execute with no `app.*` session variables and
   * silently fail closed under FORCE RLS.
   */
  constructor(private readonly prismaService: PrismaService) {}

  private get prisma(): PrismaClient {
    return this.prismaService.db;
  }

  /**
   * Creates a new order from cart with comprehensive business logic.
   *
   * @param data - Order creation data with cart conversion context
   * @param tx - Optional transaction client for atomic operations
   * @returns Promise<Order & { items: OrderItem[] }> Created order with items and calculated totals
   * @throws {NotFoundException} When cart or items not found
   * @throws {ConflictException} When cart is not in valid state for conversion
   */
  async createOrderFromCart(
    data: CreateOrderFromCartData,
    tx?: Prisma.TransactionClient,
  ): Promise<Order & { items: OrderItem[] }> {
    if (tx) {
      return this.createOrderFromCartInTransaction(data, tx);
    }

    return this.prisma.$transaction(async (transaction) => {
      await this.applyTransactionAuthContext(transaction);
      return this.createOrderFromCartInTransaction(data, transaction);
    });
  }

  /**
   * Applies the active request actor context to a transaction connection.
   *
   * @remarks Prisma transaction clients do not pass back through the auth-context
   * extension. The context is therefore applied once with transaction-local
   * settings before any cart/order write. Missing or empty customer context
   * remains fail-closed through the cart/order RLS predicates.
   */
  private async applyTransactionAuthContext(tx: Prisma.TransactionClient): Promise<void> {
    const context = this.prismaService.getAuthContext?.();
    if (!context || 'isPreAuth' in context || 'isPublicRead' in context) {
      return;
    }

    const tenantId = context.tenantId ?? '';
    await tx.$executeRaw`SELECT set_config('app.actor_kind', ${context.scope}, true)`;
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
    await tx.$executeRaw`SELECT set_config('app.account_id', ${context.accountId}, true)`;
    await tx.$executeRaw`SELECT set_config('app.current_customer_id', ${context.scope === 'customer' ? context.accountId : ''}, true)`;
  }

  /**
   * Appends the minimal transactional order event inside an already-open
   * order mutation transaction. The database trigger independently verifies
   * the transition reference, aggregate version, exact payload shape, and
   * actor boundary before allowing the row.
   */
  private async recordOrderEventInTransaction(
    client: Prisma.TransactionClient,
    input: {
      tenantId: string;
      orderId: string;
      aggregateVersion: number;
      transitionId: string;
      eventType: OrderEventType;
      previousStatus: string | null;
      newStatus: string;
    },
  ): Promise<void> {
    const payload = OrderEventPayloadSchema.parse({
      previousStatus: input.previousStatus,
      newStatus: input.newStatus,
    });
    // occurred_at is written in the same clock authority that evaluates it:
    // delivery due-times anchor to it, due scans predicate on NOW(), and
    // latency metrics subtract it from NOW()-written completions. A
    // host-clock value can strand fresh deliveries behind a lagging
    // database clock or skew percentile evidence across clock domains.
    await client.$executeRaw`
      INSERT INTO order_events (
        id,
        tenant_id,
        aggregate_type,
        aggregate_id,
        aggregate_version,
        transition_id,
        event_type,
        schema_version,
        payload,
        occurred_at
      ) VALUES (
        ${this.generateULID()},
        ${input.tenantId},
        'order',
        ${input.orderId},
        ${input.aggregateVersion},
        ${input.transitionId},
        ${input.eventType},
        ${ORDER_EVENT_SCHEMA_VERSION},
        ${JSON.stringify(payload)}::jsonb,
        NOW()
      )
    `;
  }

  private async createOrderFromCartInTransaction(
    data: CreateOrderFromCartData,
    client: Prisma.TransactionClient,
  ): Promise<Order & { items: OrderItem[] }> {
    this.logger.log(`Creating order from cart: ${data.cartId} for customer: ${data.customerId}`);

    // Validate cart exists and belongs to customer
    const cart = await client.cart.findFirst({
      where: {
        id: data.cartId,
        customerId: data.customerId,
        tenantId: data.tenantId,
        status: 'active', // Only active carts can be converted
      },
      include: {
        items: true,
      },
    });

    if (!cart) {
      throw new NotFoundException(`Cart not found or invalid for conversion: ${data.cartId}`);
    }

    if (cart.items.length === 0) {
      throw new ConflictException(`Cannot create order from empty cart: ${data.cartId}`);
    }

    const financialPolicy = getCheckoutFinancialPolicy();
    const quoteLines = cart.items.map((item) => ({
      id: item.id,
      variantId: item.catalogVariantId,
      quantity: item.quantity,
      unitPrice: item.observedUnitPrice,
    }));

    if (!data.quoteFingerprint) {
      throw new BadRequestException(
        'Review and confirm the checkout quote before placing the order.',
      );
    }
    const actualFingerprint = cartQuoteFingerprint(
      {
        cartId: cart.id,
        tenantId: cart.tenantId,
        items: quoteLines,
      },
      financialPolicy,
    );
    if (actualFingerprint !== data.quoteFingerprint) {
      throw new ConflictException(
        'Checkout amounts changed. Review the updated quote and confirm it again.',
      );
    }

    // Calculate order totals through the same authority used for customer review.
    const orderTotals = computeOrderTotals(quoteLines, financialPolicy);

    // Create order with transaction safety
    const order = await client.order.create({
      data: {
        id: this.generateULID(),
        customerId: data.customerId,
        tenantId: data.tenantId,
        status: 'pending',
        currency: 'ETB', // Ethiopia context
        subtotalAmount: orderTotals.subtotalAmount,
        taxAmount: orderTotals.taxAmount,
        shippingAmount: orderTotals.shippingAmount,
        totalAmount: orderTotals.totalAmount,
        totalItems: orderTotals.totalItems,
        shippingAddress: data.shippingAddress as Prisma.InputJsonValue,
        billingAddress: data.billingAddress as Prisma.InputJsonValue,
        metadata: {
          ...(data.metadata || {}),
          sourceCartId: data.cartId,
          vatIncluded: orderTotals.vatIncluded,
          priceTaxTreatment: financialPolicy.priceTaxTreatment,
          originalVatRate: financialPolicy.vatRate,
          checkoutQuoteFingerprint: data.quoteFingerprint,
          conversionTimestamp: new Date().toISOString(),
        },
      },
    });

    // Create order items with pricing snapshots and real inventory reservations.
    // Each reservation is written in the same transaction as the order; any
    // stock failure rolls back the complete conversion rather than producing
    // an order without stock backing.
    const orderItems: OrderItem[] = [];
    for (const cartItem of cart.items) {
      const orderItemId = this.generateULID();
      const inventoryRows = await client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        UPDATE inventory_items
        SET reserved_quantity = reserved_quantity + ${cartItem.quantity},
            updated_at = NOW()
        WHERE tenant_id = ${data.tenantId}
          AND catalog_variant_id = ${cartItem.catalogVariantId}
          AND is_active = TRUE
          AND is_sellable = TRUE
          AND on_hand_quantity - reserved_quantity - allocated_quantity >= ${cartItem.quantity}
        RETURNING id
      `);

      if (inventoryRows.length !== 1) {
        throw new ConflictException(
          `Insufficient sellable inventory for variant ${cartItem.catalogVariantId}`,
        );
      }

      const inventoryId = inventoryRows[0]?.id;
      if (!inventoryId) {
        throw new ConflictException(
          `Inventory reservation failed for variant ${cartItem.catalogVariantId}`,
        );
      }

      const reservationId = this.generateULID();
      await client.inventoryReservation.create({
        data: {
          id: reservationId,
          tenantId: data.tenantId,
          inventoryId,
          quantity: cartItem.quantity,
          purpose: 'order',
          status: 'active',
          referenceId: orderItemId,
          // Unconfirmed orders may hold stock only for the operational hold
          // window; the expiry sweep cancels abandoned pending orders and
          // releases this backing. Conversion at fulfillment creation or
          // order confirmation takes the reservation out of the expiry path.
          expiresAt: new Date(Date.now() + ORDER_RESERVATION_HOLD_MS),
        },
      });

      await client.stockMovement.create({
        data: {
          id: this.generateULID(),
          inventoryId,
          tenantId: data.tenantId,
          movementType: 'reservation',
          quantity: cartItem.quantity,
          reason: 'Order checkout reservation',
          referenceId: orderItemId,
          initiatedBy: data.customerId,
        },
      });

      orderItems.push(
        await client.orderItem.create({
          data: {
            id: orderItemId,
            orderId: order.id,
            customerId: data.customerId,
            tenantId: data.tenantId,
            catalogVariantId: cartItem.catalogVariantId,
            inventoryReservationId: reservationId,
            quantity: cartItem.quantity,
            unitPrice: cartItem.observedUnitPrice, // Verified price from cart
            totalPrice: this.calculateItemTotal(cartItem.quantity, cartItem.observedUnitPrice),
            productName: cartItem.productName,
            variantName: cartItem.variantName,
            variantAttributes: cartItem.metadata ? cartItem.metadata : undefined,
            pricingMetadata: {
              originalCartItemId: cartItem.id,
              priceVerified: true,
              vatIncluded: orderTotals.vatIncluded,
              priceCapturedAt: cartItem.priceCapturedAt,
              lineTotal: cartItem.lineTotal,
            },
            createdAt: new Date(),
          },
        }),
      );
    }

    // Update cart status to converted
    await client.cart.update({
      where: { id: data.cartId },
      data: {
        status: 'converted',
        updatedAt: new Date(),
      },
    });

    // Create initial status history entry and its transactional outbox fact.
    const creationStatusHistoryId = this.generateULID();
    await client.orderStatusHistory.create({
      data: {
        id: creationStatusHistoryId,
        orderId: order.id,
        tenantId: data.tenantId,
        previousStatus: null,
        newStatus: 'pending',
        changedBy: 'system',
        actorType: 'system',
        reason: 'Order created from cart',
      },
    });
    await this.recordOrderEventInTransaction(client, {
      tenantId: data.tenantId,
      orderId: order.id,
      aggregateVersion: order.version,
      transitionId: creationStatusHistoryId,
      eventType: 'order_created',
      previousStatus: null,
      newStatus: 'pending',
    });

    this.logger.log(`Successfully created order: ${order.id} from cart: ${data.cartId}`);

    // Return complete order with items
    return Object.assign(order, { items: orderItems });
  }

  /**
   * Finds an order by ID with comprehensive validation and tenant isolation.
   *
   * @param id - Order identifier
   * @param tenantId - Tenant identifier for isolation
   * @param customerId - Optional customer ID for ownership verification
   * @param tx - Optional transaction client
   * @returns Promise<(Order & { items: OrderItem[] }) | null> Order with items or null
   */
  async findById(
    id: string,
    tenantId: string,
    customerId?: string,
    tx?: PrismaClient,
  ): Promise<OrderWithCustomerTruth | null> {
    const client = tx || this.prisma;

    const whereClause: Prisma.OrderWhereInput = {
      id,
      tenantId,
    };

    if (customerId) {
      whereClause.customerId = customerId;
    }

    const order = await client.order.findFirst({
      where: whereClause,
      include: {
        items: {
          orderBy: {
            createdAt: 'asc',
          },
        },
        statusHistory: {
          select: { newStatus: true, changedAt: true },
          orderBy: { changedAt: 'asc' },
        },
        paymentCoverageProjection: true,
        paymentCollections: { orderBy: { createdAt: 'desc' }, take: 1 },
      },
    });

    if (!order) {
      this.logger.debug(`Order not found: ${id} in tenant: ${tenantId}`);
      return null;
    }

    this.logger.debug(`Found order: ${id} in tenant: ${tenantId}`);
    return Object.assign(order, {
      items: order.items || [],
      statusHistory: order.statusHistory || [],
    });
  }

  /**
   * Finds orders by customer ID with pagination and filtering.
   *
   * @param customerId - Customer identifier
   * @param tenantId - Tenant identifier for isolation
   * @param options - Query options for pagination and filtering
   * @returns Promise<OrderListResult> Paginated order list with metadata
   */
  async findByCustomerId(
    customerId: string,
    tenantId: string,
    options: {
      status?: string;
      dateFrom?: Date;
      dateTo?: Date;
      page?: number;
      limit?: number;
    } = {},
  ): Promise<OrderListResult> {
    this.logger.debug(`Finding orders for customer: ${customerId} in tenant: ${tenantId}`);

    const page = options.page || 1;
    const limit = Math.min(options.limit || 20, 100); // Max 100 per page
    const skip = (page - 1) * limit;

    const whereClause: Prisma.OrderWhereInput = {
      customerId,
      tenantId,
    };

    if (options.status) {
      whereClause.status = options.status;
    }

    if (options.dateFrom || options.dateTo) {
      whereClause.createdAt = {};
      if (options.dateFrom) {
        whereClause.createdAt.gte = options.dateFrom;
      }
      if (options.dateTo) {
        whereClause.createdAt.lte = options.dateTo;
      }
    }

    // Page contents and total read inside one RLS transaction so both come
    // from a single consistent snapshot under the caller's actor context.
    const [orders, total] = await AuthContextManager.withRlsTransaction(
      this.prisma,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        // Sequential within the transaction: interactive transactions ride
        // one connection, and concurrent dispatch trips the pg driver's
        // single-query-at-a-time contract.
        const orders = await tx.order.findMany({
          where: whereClause,
          include: {
            items: {
              orderBy: {
                createdAt: 'asc',
              },
            },
            statusHistory: {
              select: { newStatus: true, changedAt: true },
              orderBy: { changedAt: 'asc' },
            },
            paymentCoverageProjection: true,
            paymentCollections: { orderBy: { createdAt: 'desc' }, take: 1 },
          },
          orderBy: {
            createdAt: 'desc',
          },
          skip,
          take: limit,
        });
        const total = await tx.order.count({ where: whereClause });
        return [orders, total];
      },
    );

    const totalPages = Math.ceil(total / limit);

    this.logger.debug(
      `Found ${orders.length} orders for customer: ${customerId} (page ${page}/${totalPages})`,
    );

    const ordersWithItems = orders.map((order) => ({
      ...order,
      items: order.items ?? [],
      statusHistory: order.statusHistory ?? [],
    }));

    return {
      orders: ordersWithItems,
      pagination: {
        page,
        limit,
        total,
        totalPages,
        hasNext: page < totalPages,
        hasPrev: page > 1,
      },
    };
  }

  /**
   * Updates order status with comprehensive validation and audit trail.
   *
   * @param data - Status update data with audit information
   * @param tx - Optional transaction client
   * @returns Promise<Order> Updated order
   * @throws {NotFoundException} When order not found
   * @throws {ConflictException} When status transition is invalid
   */
  async updateOrderStatus(
    data: UpdateOrderStatusData,
    tx?: Prisma.TransactionClient,
  ): Promise<Order & { items: OrderItem[] }> {
    if (tx) {
      return this.updateOrderStatusInTransaction(data, tx);
    }
    return this.prisma.$transaction(async (transaction) => {
      await this.applyTransactionAuthContext(transaction);
      return this.updateOrderStatusInTransaction(data, transaction);
    });
  }

  private async updateOrderStatusInTransaction(
    data: UpdateOrderStatusData,
    client: Prisma.TransactionClient,
  ): Promise<Order & { items: OrderItem[] }> {
    this.logger.log(`Updating order status: ${data.orderId} to ${data.newStatus}`);

    const order = await client.order.findFirst({
      where: {
        id: data.orderId,
        tenantId: data.tenantId,
      },
      include: { items: true },
    });

    if (!order) {
      throw new NotFoundException(`Order not found: ${data.orderId}`);
    }

    this.validateStatusTransition(order.status, data.newStatus);
    const nextVersion = order.version + 1;
    const updatedAt = new Date();
    const nextMetadata = {
      ...((order.metadata as Record<string, unknown>) || {}),
      lastStatusUpdate: {
        previousStatus: order.status,
        newStatus: data.newStatus,
        changedBy: data.changedBy,
        reason: data.reason,
        timestamp: updatedAt.toISOString(),
      },
    } as Prisma.InputJsonValue;
    const guarded = await client.order.updateMany({
      where: {
        id: data.orderId,
        tenantId: data.tenantId,
        status: order.status,
        version: order.version,
      },
      data: {
        status: data.newStatus,
        version: nextVersion,
        updatedAt,
        metadata: nextMetadata,
      },
    });
    if (guarded.count !== 1) {
      throw new ConflictException(
        `Order ${data.orderId} changed concurrently; status update not applied`,
      );
    }

    const statusHistoryId = this.generateULID();
    await client.orderStatusHistory.create({
      data: {
        id: statusHistoryId,
        orderId: data.orderId,
        tenantId: data.tenantId,
        previousStatus: order.status,
        newStatus: data.newStatus,
        changedBy: data.changedBy,
        actorType: data.actorType || 'user',
        reason: data.reason,
      },
    });
    await this.recordOrderEventInTransaction(client, {
      tenantId: data.tenantId,
      orderId: data.orderId,
      aggregateVersion: nextVersion,
      transitionId: statusHistoryId,
      eventType: 'order_status_changed',
      previousStatus: order.status,
      newStatus: data.newStatus,
    });

    this.logger.log(`Successfully updated order status: ${data.orderId} to ${data.newStatus}`);
    return Object.assign({}, order, {
      status: data.newStatus,
      version: nextVersion,
      updatedAt,
      metadata: nextMetadata,
      items: order.items,
    });
  }

  /**
   * Cancels an order and releases its active inventory reservations atomically.
   *
   * @remarks The status transition, reservation release, inventory decrement,
   * audit movement, and status history share one transaction. If any release
   * fails, the order is not cancelled and stock remains consistently reserved.
   */
  async cancelOrderAndReleaseReservations(
    data: CancelOrderData,
    tx?: Prisma.TransactionClient,
  ): Promise<Order & { items: OrderItem[] }> {
    if (tx) {
      return this.cancelOrderAndReleaseReservationsInTransaction(data, tx);
    }

    return this.prisma.$transaction(async (transaction) => {
      await this.applyTransactionAuthContext(transaction);
      return this.cancelOrderAndReleaseReservationsInTransaction(data, transaction);
    });
  }

  private async cancelOrderAndReleaseReservationsInTransaction(
    data: CancelOrderData,
    client: Prisma.TransactionClient,
  ): Promise<Order & { items: OrderItem[] }> {
    this.logger.log(`Cancelling order with inventory release: ${data.orderId}`);

    const order = await client.order.findFirst({
      where: {
        id: data.orderId,
        tenantId: data.tenantId,
        customerId: data.customerId,
      },
      include: { items: true },
    });

    if (!order) {
      throw new NotFoundException(`Order not found: ${data.orderId}`);
    }

    if (data.requireStatus && order.status !== data.requireStatus) {
      throw new ConflictException(
        `Order ${data.orderId} is no longer in status ${data.requireStatus}; cancellation skipped`,
      );
    }

    this.validateStatusTransition(order.status, 'cancelled');

    // Active fulfillment work holds allocated stock. Cancelling underneath it
    // would strand that allocation permanently, because the release below only
    // covers reservations never committed to a fulfillment. The fulfillment is
    // cancelled first so its reversal returns allocations honestly. This holds
    // for customer cancels, merchant cancels and automated expiry alike: an
    // order in active preparation is never silently voided.
    const activeFulfillmentCount = await client.fulfillment.count({
      where: {
        orderId: order.id,
        tenantId: data.tenantId,
        status: { notIn: ['cancelled', 'completed'] },
      },
    });
    if (activeFulfillmentCount > 0) {
      throw new ConflictException(
        'This order has active preparation work. Cancel the fulfillment first so allocated stock returns, then cancel the order.',
      );
    }

    // Guarded write: cancellation commits only if the order is still in the
    // validated state, so a concurrent confirmation cannot be overwritten.
    const nextVersion = order.version + 1;
    const updatedAt = new Date();
    const nextMetadata = {
      ...((order.metadata as Record<string, unknown>) || {}),
      lastStatusUpdate: {
        previousStatus: order.status,
        newStatus: 'cancelled',
        changedBy: data.changedBy,
        reason: data.reason,
        timestamp: updatedAt.toISOString(),
      },
    } as Prisma.InputJsonValue;
    const guarded = await client.order.updateMany({
      where: {
        id: data.orderId,
        tenantId: data.tenantId,
        status: order.status,
        version: order.version,
      },
      data: {
        status: 'cancelled',
        version: nextVersion,
        updatedAt,
        metadata: nextMetadata,
      },
    });
    if (guarded.count !== 1) {
      throw new ConflictException(
        `Order ${data.orderId} changed concurrently; cancellation not applied`,
      );
    }
    const updatedOrder = Object.assign({}, order, {
      status: 'cancelled',
      version: nextVersion,
      updatedAt,
      metadata: nextMetadata,
    });

    const statusHistoryId = this.generateULID();
    await client.orderStatusHistory.create({
      data: {
        id: statusHistoryId,
        orderId: data.orderId,
        tenantId: data.tenantId,
        previousStatus: order.status,
        newStatus: 'cancelled',
        changedBy: data.changedBy,
        actorType: data.actorType || 'user',
        reason: data.reason,
      },
    });
    await this.recordOrderEventInTransaction(client, {
      tenantId: data.tenantId,
      orderId: data.orderId,
      aggregateVersion: nextVersion,
      transitionId: statusHistoryId,
      eventType: 'order_status_changed',
      previousStatus: order.status,
      newStatus: 'cancelled',
    });

    for (const item of order.items) {
      if (!item.inventoryReservationId) {
        continue;
      }

      const reservation = await client.inventoryReservation.findFirst({
        where: {
          id: item.inventoryReservationId,
          tenantId: data.tenantId,
          status: 'active',
        },
      });

      if (!reservation) {
        continue;
      }

      const releasedRows = await client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
        UPDATE inventory_items
        SET reserved_quantity = reserved_quantity - ${reservation.quantity},
            updated_at = NOW()
        WHERE id = ${reservation.inventoryId}
          AND tenant_id = ${data.tenantId}
          AND reserved_quantity >= ${reservation.quantity}
        RETURNING id
      `);

      if (releasedRows.length !== 1) {
        throw new ConflictException(
          `Unable to release inventory reservation ${reservation.id} without corrupting stock`,
        );
      }

      await client.inventoryReservation.update({
        where: { id: reservation.id },
        data: {
          status: 'released',
          releasedAt: new Date(),
        },
      });

      await client.stockMovement.create({
        data: {
          id: this.generateULID(),
          inventoryId: reservation.inventoryId,
          tenantId: data.tenantId,
          movementType: 'release',
          quantity: reservation.quantity,
          reason: data.reason || 'Order cancellation inventory release',
          referenceId: item.id,
          initiatedBy: data.changedBy,
        },
      });
    }

    this.logger.log(`Successfully cancelled order and released inventory: ${data.orderId}`);
    return Object.assign(updatedOrder, { items: order.items });
  }

  /** Finds tenant-visible orders with payment and fulfillment projections. */
  async findTenantOrders(
    tenantId: string,
    options: {
      status?: string;
      dateFrom?: Date;
      dateTo?: Date;
      search?: string;
      page?: number;
      limit?: number;
      viewerAccountId?: string;
    } = {},
  ): Promise<{
    orders: any[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
  }> {
    const page = Math.max(1, options.page ?? 1);
    const limit = Math.min(100, Math.max(1, options.limit ?? 20));
    const where: Prisma.OrderWhereInput = { tenantId };
    if (options.status) where.status = options.status;
    if (options.search) where.id = { contains: options.search, mode: 'insensitive' };
    if (options.dateFrom || options.dateTo) {
      where.createdAt = {};
      if (options.dateFrom) where.createdAt.gte = options.dateFrom;
      if (options.dateTo) where.createdAt.lte = options.dateTo;
    }

    // Page contents and total read inside one RLS transaction so both come
    // from a single consistent snapshot under the caller's actor context.
    const [orders, total] = await AuthContextManager.withRlsTransaction(
      this.prisma,
      async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        // Sequential within the transaction: interactive transactions ride
        // one connection, and concurrent dispatch trips the pg driver's
        // single-query-at-a-time contract.
        const orders = await tx.order.findMany({
          where,
          include: {
            items: { orderBy: { createdAt: 'asc' } },
            payments: { orderBy: { createdAt: 'desc' }, take: 1 },
            paymentCoverageProjection: true,
            paymentCollections: { orderBy: { createdAt: 'desc' }, take: 1 },
            fulfillments: {
              where: { status: { not: 'cancelled' } },
              orderBy: { createdAt: 'desc' },
              include: { items: true },
            },
            // Filtered view-evidence include: only the requesting staff
            // member's row, never another account's. RLS enforces the same
            // boundary, so this filter is for projection shape, not security.
            merchantOrderViews: options.viewerAccountId
              ? {
                  where: { accountId: options.viewerAccountId },
                  select: { lastViewedAt: true },
                }
              : false,
          },
          orderBy: { createdAt: 'desc' },
          skip: (page - 1) * limit,
          take: limit,
        });
        const total = await tx.order.count({ where });
        return [orders, total];
      },
    );

    return { orders, pagination: { page, limit, total, totalPages: Math.ceil(total / limit) } };
  }

  /** Finds one tenant-visible order with operational detail and append-only timeline. */
  async findTenantOrder(
    id: string,
    tenantId: string,
    viewerAccountId?: string,
  ): Promise<any | null> {
    return this.prisma.order.findFirst({
      where: { id, tenantId },
      include: {
        items: { orderBy: { createdAt: 'asc' } },
        payments: { orderBy: { createdAt: 'desc' }, take: 1 },
        paymentCoverageProjection: true,
        paymentCollections: { orderBy: { createdAt: 'desc' }, take: 1 },
        fulfillments: {
          orderBy: { createdAt: 'desc' },
          include: { items: true },
        },
        statusHistory: { orderBy: { changedAt: 'desc' } },
        merchantOrderViews: viewerAccountId
          ? {
              where: { accountId: viewerAccountId },
              select: { lastViewedAt: true },
            }
          : false,
      },
    });
  }

  /**
   * Records that the requesting staff account opened an order's authorized
   * detail. Append-mostly: the (order, account) row is created once and only
   * lastViewedAt advances on repeat opens. Runs inside the caller's RLS
   * transaction so the row can only ever carry the caller's own account_id.
   * Never throws — view evidence must not fail an order read; failures are
   * logged and the read proceeds with the order treated as unviewed.
   */
  async recordOrderView(
    orderId: string,
    tenantId: string,
    accountId: string,
  ): Promise<Date | null> {
    const viewedAt = new Date();
    try {
      await AuthContextManager.withRlsTransaction(this.prisma, async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        await tx.merchantOrderView.upsert({
          where: { orderId_accountId: { orderId, accountId } },
          create: { tenantId, orderId, accountId, lastViewedAt: viewedAt },
          update: { lastViewedAt: viewedAt },
        });
      });
      return viewedAt;
    } catch (error) {
      this.logger.warn(
        `Failed to record order view for order ${orderId}: ${(error as Error).message}`,
      );
      return null;
    }
  }

  /** Returns the most recent collection record for a tenant-scoped order. */
  async findOrderCollection(
    orderId: string,
    tenantId: string,
  ): Promise<OrderPaymentCollection | null> {
    return this.prisma.orderPaymentCollection.findFirst({
      where: { orderId, tenantId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Bounded newest-first collection history for merchant audit visibility. */
  async findOrderCollectionHistory(
    orderId: string,
    tenantId: string,
  ): Promise<OrderPaymentCollection[]> {
    return this.prisma.orderPaymentCollection.findMany({
      where: { orderId, tenantId },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
  }

  /**
   * Executes a bounded tenant order transition atomically.
   *
   * Cancellation releases active inventory reservations in the same transaction.
   * The returned status-history identifier is the durable audit reference.
   */
  async transitionTenantOrder(data: {
    orderId: string;
    tenantId: string;
    targetStatus: 'confirmed' | 'cancelled' | 'in_progress' | 'shipped' | 'completed' | 'failed';
    changedBy: string;
    reason: string;
    correlationId: string;
  }): Promise<{
    order: any;
    previousStatus: string;
    statusHistoryId: string;
    transitionAuditId: string;
  }> {
    return this.prisma.$transaction(async (client) => {
      await this.applyTransactionAuthContext(client);
      const order = await client.order.findFirst({
        where: { id: data.orderId, tenantId: data.tenantId },
        include: { items: true, paymentCoverageProjection: true },
      });
      if (!order) throw new NotFoundException(`Order not found: ${data.orderId}`);
      this.validateStatusTransition(order.status, data.targetStatus);
      if (data.targetStatus === 'completed') {
        await this.assertCollectionRecordedForCompletion(client, order);
      }
      if (data.targetStatus === 'cancelled') {
        // Active fulfillment work holds allocated stock. Cancelling the order
        // underneath it would strand that allocation permanently, because the
        // reservation release below only covers stock never committed to a
        // fulfillment. The operator cancels the fulfillments first; their
        // reversal path returns allocations honestly.
        const activeFulfillmentCount = await client.fulfillment.count({
          where: {
            orderId: order.id,
            tenantId: data.tenantId,
            status: { notIn: ['cancelled', 'completed'] },
          },
        });
        if (activeFulfillmentCount > 0) {
          throw new ConflictException(
            'This order has active preparation work. Cancel the fulfillment first so allocated stock returns, then cancel the order.',
          );
        }
      }

      const statusHistoryId = this.generateULID();
      const nextVersion = order.version + 1;
      const updatedAt = new Date();
      // Guarded write: the transition commits only if the order is still in
      // the state this transaction validated. Concurrent transitions fail
      // closed instead of silently overwriting each other.
      const nextMetadata = {
        ...((order.metadata as Record<string, unknown>) || {}),
        lastStatusUpdate: {
          previousStatus: order.status,
          newStatus: data.targetStatus,
          changedBy: data.changedBy,
          reason: data.reason,
          timestamp: updatedAt.toISOString(),
        },
      } as Prisma.InputJsonValue;
      const guarded = await client.order.updateMany({
        where: {
          id: order.id,
          tenantId: data.tenantId,
          status: order.status,
          version: order.version,
        },
        data: {
          status: data.targetStatus,
          version: nextVersion,
          updatedAt,
          metadata: nextMetadata,
        },
      });
      if (guarded.count !== 1) {
        throw new ConflictException(
          `Order ${data.orderId} changed concurrently; retry the explicit transition`,
        );
      }
      const updatedOrder = Object.assign({}, order, {
        status: data.targetStatus,
        version: nextVersion,
        updatedAt,
        metadata: nextMetadata,
      });

      await client.orderStatusHistory.create({
        data: {
          id: statusHistoryId,
          orderId: order.id,
          tenantId: data.tenantId,
          previousStatus: order.status,
          newStatus: data.targetStatus,
          changedBy: data.changedBy,
          actorType: 'tenant',
          reason: data.reason,
        },
      });
      await this.recordOrderEventInTransaction(client, {
        tenantId: data.tenantId,
        orderId: order.id,
        aggregateVersion: nextVersion,
        transitionId: statusHistoryId,
        eventType: 'order_status_changed',
        previousStatus: order.status,
        newStatus: data.targetStatus,
      });

      if (data.targetStatus === 'cancelled') {
        for (const item of order.items) {
          if (!item.inventoryReservationId) continue;
          const reservation = await client.inventoryReservation.findFirst({
            where: { id: item.inventoryReservationId, tenantId: data.tenantId, status: 'active' },
          });
          if (!reservation) continue;
          const releasedRows = await client.$queryRaw<Array<{ id: string }>>(Prisma.sql`
            UPDATE inventory_items
            SET reserved_quantity = reserved_quantity - ${reservation.quantity},
                updated_at = NOW()
            WHERE id = ${reservation.inventoryId}
              AND tenant_id = ${data.tenantId}
              AND reserved_quantity >= ${reservation.quantity}
            RETURNING id
          `);
          if (releasedRows.length !== 1) {
            throw new ConflictException(
              `Unable to release inventory reservation ${reservation.id} without corrupting stock`,
            );
          }
          await client.inventoryReservation.update({
            where: { id: reservation.id },
            data: { status: 'released', releasedAt: new Date() },
          });
          await client.stockMovement.create({
            data: {
              id: this.generateULID(),
              inventoryId: reservation.inventoryId,
              tenantId: data.tenantId,
              movementType: 'release',
              quantity: reservation.quantity,
              reason: data.reason,
              referenceId: item.id,
              initiatedBy: data.changedBy,
            },
          });
        }
      }

      const transitionAuditId = this.generateULID();
      await client.orderTransitionAudit.create({
        data: {
          id: transitionAuditId,
          tenantId: data.tenantId,
          orderId: order.id,
          targetStatus: data.targetStatus,
          previousStatus: order.status,
          newStatus: data.targetStatus,
          outcome: 'success',
          actorAccountId: data.changedBy,
          actorScope: 'tenant',
          actorType: 'tenant',
          reason: data.reason,
          statusHistoryId,
          correlationId: data.correlationId,
        },
      });

      return {
        order: updatedOrder,
        previousStatus: order.status,
        statusHistoryId,
        transitionAuditId,
      };
    });
  }

  /**
   * Updates shipping information with delivery provider tracking.
   *
   * @param data - Shipping update data with tracking information
   * @param tx - Optional transaction client
   * @returns Promise<Order> Updated order with shipping info
   * @throws {NotFoundException} When order not found
   */
  async updateShippingInfo(
    data: UpdateShippingData,
    tx?: PrismaClient,
  ): Promise<Order & { items: OrderItem[] }> {
    const client = tx || this.prisma;
    this.logger.log(`Updating shipping info for order: ${data.orderId}`);

    const order = await client.order.findFirst({
      where: {
        id: data.orderId,
        tenantId: data.tenantId,
      },
    });

    if (!order) {
      throw new NotFoundException(`Order not found: ${data.orderId}`);
    }

    const updatedOrder = await client.order.update({
      where: { id: data.orderId },
      data: {
        shippingAddress: data.shippingAddress
          ? (data.shippingAddress as Prisma.InputJsonValue)
          : order.shippingAddress || undefined,
        metadata: {
          ...((order.metadata as Record<string, unknown>) || {}),
          shipping: {
            provider: data.provider,
            trackingNumber: data.trackingNumber,
            estimatedDelivery: data.estimatedDelivery,
            shippedAt: data.shippedAt,
            deliveryNotes: data.deliveryNotes,
            lastUpdate: new Date().toISOString(),
          },
        },
        updatedAt: new Date(),
      },
      include: { items: true },
    });

    this.logger.log(`Successfully updated shipping info for order: ${data.orderId}`);

    return updatedOrder;
  }

  /**
   * Calculates item total with precision.
   *
   * @param quantity - Item quantity
   * @param unitPrice - Unit price as string
   * @returns string Total price as string with 2 decimal places
   * @private
   */
  private calculateItemTotal(quantity: number, unitPrice: string): string {
    const unitPriceDecimal = new Decimal(unitPrice);
    const total = unitPriceDecimal.times(quantity);
    return total.toFixed(2);
  }

  /**
   * Validates order status transitions according to business rules.
   *
   * @param currentStatus - Current order status
   * @param newStatus - Desired new status
   * @throws {ConflictException} When transition is invalid
   * @private
   */
  private validateStatusTransition(currentStatus: string, newStatus: string): void {
    const validTransitions: Record<string, string[]> = {
      pending: ['confirmed', 'cancelled'],
      confirmed: ['in_progress', 'cancelled'],
      in_progress: ['shipped', 'cancelled', 'failed'],
      shipped: ['completed', 'failed'],
      completed: [], // Terminal state
      cancelled: [], // Terminal state
      failed: ['pending'], // Can retry failed orders
    };

    const allowedTransitions = validTransitions[currentStatus] || [];

    if (!allowedTransitions.includes(newStatus)) {
      throw new ConflictException(
        `Invalid status transition from ${currentStatus} to ${newStatus}. ` +
          `Allowed transitions: ${allowedTransitions.join(', ')}`,
      );
    }
  }

  /**
   * Generates a ULID for new entities.
   *
   * @returns string Generated ULID
   * @private
   */
  private generateULID(): string {
    return ulid();
  }

  /**
   * Whether the operator explicitly disabled online payment providers
   * (`PAYMENT_PROVIDER_DRIVER=disabled`). Mirrors the provider registry's
   * deployment fact; it is never inferred from order or payment rows.
   */
  private paymentsDisabled(): boolean {
    return process.env.PAYMENT_PROVIDER_DRIVER === 'disabled';
  }

  /**
   * Whether an order obligation requires a recorded cash collection before
   * normal financial completion.
   *
   * @remarks The collected method is authoritative when the checkout recorded
   * `cash_on_delivery`. When online providers are disabled for the
   * deployment, every order without complete online coverage is a cash
   * obligation and must not complete without a recorded collection (Domain S:
   * payments satisfy the obligation the order defines). A failed or
   * undelivered shipment state never substitutes for recorded collection.
   */
  private requiresRecordedCollection(order: {
    metadata: unknown;
    paymentCoverageProjection?: { coverageStatus: string } | null;
  }): boolean {
    const metadata = order.metadata as Record<string, unknown> | null;
    const method = metadata?.paymentMethodId;
    if (method === 'cash_on_delivery') return true;
    // Legacy compatibility policy: orders persisted before paymentMethodId
    // capture carry no method. When online providers are explicitly disabled
    // for the deployment they cannot be settled online, so completion still
    // requires a recorded collection — unless already covered by a complete
    // online coverage projection. An order whose persisted contract names a
    // non-COD method is NEVER cash-gated; disabling a provider can never
    // redefine it as a cash obligation.
    if (
      method == null &&
      this.paymentsDisabled() &&
      order.paymentCoverageProjection?.coverageStatus !== 'complete'
    ) {
      return true;
    }
    return false;
  }

  /**
   * Completion gate: `completed` is normal financial completion and requires
   * an active recorded collection for cash-obligation orders.
   */
  private async assertCollectionRecordedForCompletion(
    client: Prisma.TransactionClient,
    order: {
      id: string;
      metadata: unknown;
      paymentCoverageProjection?: { coverageStatus: string } | null;
    },
  ): Promise<void> {
    if (!this.requiresRecordedCollection(order)) return;
    const collection = await client.orderPaymentCollection.findFirst({
      where: { orderId: order.id, status: 'recorded' },
      select: { id: true },
    });
    if (!collection) {
      throw new ConflictException(
        'ORDER_REQUIRES_RECORDED_COLLECTION: cash-on-delivery collection must be recorded before the order can be completed',
      );
    }
  }

  /**
   * Records an explicit full cash collection for an order obligation.
   *
   * @remarks Server-authoritative: the expected amount is the persisted order
   * total converted to integer minor units. Partial collection and
   * overpayment are rejected. Replay returns the existing active record
   * (idempotent), and the partial unique index enforces exactly one active
   * collection under concurrency. No provider payment, intent, or reference
   * is created; merchant collection is distinct from platform settlement.
   */
  async recordOrderCollection(data: {
    orderId: string;
    tenantId: string;
    actorAccountId: string;
    request: RecordOrderCollectionRequest;
    correlationId: string;
  }): Promise<{ collection: OrderPaymentCollection; alreadyRecorded: boolean }> {
    return this.prisma.$transaction(async (client) => {
      await this.applyTransactionAuthContext(client);
      const order = await client.order.findFirst({
        where: { id: data.orderId, tenantId: data.tenantId },
        select: {
          id: true,
          tenantId: true,
          customerId: true,
          status: true,
          currency: true,
          totalAmount: true,
          metadata: true,
          paymentCoverageProjection: { select: { coverageStatus: true } },
        },
      });
      if (!order) throw new NotFoundException(`Order not found: ${data.orderId}`);

      // Full-collection-only policy: cash is collected once the entire order
      // obligation is physically out the door (`shipped`) or already
      // `completed` (post-delivery cash reconciliation, e.g. re-recording
      // after a governed reversal). Collecting earlier — including while a
      // split shipment still has undispatched lines — would record cash
      // against undelivered goods.
      const collectibleStatuses = ['shipped', 'completed'];
      if (!collectibleStatuses.includes(order.status)) {
        throw new ConflictException(
          `Order cannot accept collection in status: ${order.status}; collection is recorded once the order is fully shipped`,
        );
      }

      // An obligation with any online payment coverage can never be cash
      // collected: complete coverage is already settled, and partial coverage
      // would make a full-amount cash collection an overpayment. Mixed
      // payment is not part of the full-collection-only policy.
      const coverage = order.paymentCoverageProjection?.coverageStatus;
      if (coverage === 'complete' || coverage === 'partial') {
        throw new ConflictException(
          'Order obligation already has online payment coverage; cash collection is not applicable',
        );
      }

      const metadata = order.metadata as Record<string, unknown> | null;
      const method = metadata?.paymentMethodId;
      const isCashObligation =
        method === 'cash_on_delivery' || (method == null && this.paymentsDisabled());
      if (!isCashObligation) {
        throw new ConflictException(
          'Order is not a cash-on-delivery obligation; its persisted payment method governs it',
        );
      }

      const expectedMinor = decimalStringToMinorUnits(order.totalAmount, order.currency);
      let collectedMinor: number;
      try {
        collectedMinor = decimalStringToMinorUnits(data.request.collectedAmount, order.currency);
      } catch (error) {
        throw new BadRequestException(
          `Invalid collectedAmount: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (collectedMinor !== expectedMinor) {
        throw new ConflictException(
          `Collection must be the full order amount ${expectedMinor} minor ${order.currency}; partial collection and overpayment are not supported`,
        );
      }

      const existing = await client.orderPaymentCollection.findFirst({
        where: { orderId: order.id, status: 'recorded' },
      });
      if (existing) return { collection: existing, alreadyRecorded: true };

      const collectedAt = data.request.collectedAt
        ? new Date(data.request.collectedAt)
        : new Date();
      try {
        const collection = await client.orderPaymentCollection.create({
          data: {
            id: this.generateULID(),
            orderId: order.id,
            tenantId: order.tenantId,
            customerId: order.customerId,
            currency: order.currency,
            expectedAmountMinor: expectedMinor,
            collectedAmountMinor: collectedMinor,
            status: 'recorded',
            collectedAt,
            receiptReference: data.request.receiptReference,
            recordedByAccountId: data.actorAccountId,
            actorType: 'tenant',
            reason: data.request.reason,
            correlationId: data.correlationId,
          },
        });
        return { collection, alreadyRecorded: false };
      } catch (error) {
        // Concurrent recording raced the partial unique index; the winner's
        // record is the idempotent answer.
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          const winner = await client.orderPaymentCollection.findFirst({
            where: { orderId: order.id, status: 'recorded' },
          });
          if (winner) return { collection: winner, alreadyRecorded: true };
        }
        throw error;
      }
    });
  }

  /**
   * Reverses an active collection as a governed, non-destructive correction.
   * The original record is preserved with reversal evidence; nothing is
   * deleted or rewritten (Domain S additive-correction rule).
   */
  async reverseOrderCollection(data: {
    orderId: string;
    tenantId: string;
    actorAccountId: string;
    reversalReason: string;
    correlationId: string;
  }): Promise<OrderPaymentCollection> {
    return this.prisma.$transaction(async (client) => {
      await this.applyTransactionAuthContext(client);
      const order = await client.order.findFirst({
        where: { id: data.orderId, tenantId: data.tenantId },
        select: { id: true },
      });
      if (!order) throw new NotFoundException(`Order not found: ${data.orderId}`);

      const active = await client.orderPaymentCollection.findFirst({
        where: { orderId: order.id, status: 'recorded' },
      });
      if (!active) {
        throw new ConflictException('Order has no active collection to reverse');
      }

      // Guarded write: the reversal commits only while the record is still
      // the active one; concurrent reversals fail closed.
      const reversedAt = new Date();
      const updated = await client.orderPaymentCollection.updateMany({
        where: { id: active.id, status: 'recorded' },
        data: {
          status: 'reversed',
          reversedAt,
          reversedByAccountId: data.actorAccountId,
          reversalReason: data.reversalReason,
          correlationId: data.correlationId,
        },
      });
      if (updated.count !== 1) {
        throw new ConflictException('Collection is no longer active');
      }
      const reversed = await client.orderPaymentCollection.findUniqueOrThrow({
        where: { id: active.id },
      });
      return reversed;
    });
  }
}

// Type definitions for the repository
interface CreateOrderFromCartData {
  cartId: string;
  customerId: string;
  tenantId: string;
  shippingAddress: Record<string, unknown>;
  billingAddress: Record<string, unknown>;
  quoteFingerprint: string;
  metadata?: Record<string, unknown>;
}

interface UpdateOrderStatusData {
  orderId: string;
  tenantId: string;
  newStatus: string;
  changedBy: string;
  actorType?: 'user' | 'system' | 'admin';
  reason?: string;
}

interface CancelOrderData extends UpdateOrderStatusData {
  customerId: string;
  /** When set, cancellation applies only while the order remains in this status. */
  requireStatus?: string;
}

interface UpdateShippingData {
  orderId: string;
  tenantId: string;
  provider?: string;
  trackingNumber?: string;
  estimatedDelivery?: Date;
  shippedAt?: Date;
  deliveryNotes?: string;
  shippingAddress?: Record<string, unknown>;
}

/**
 * Customer-facing order truth relations.
 *
 * @remarks Status history is the authoritative state-transition evidence;
 * the coverage projection is the reconstructable payment-coverage fact.
 * Both are readable by the owning customer under RLS and are safe to
 * project into customer responses after actor/reason stripping.
 */
export type OrderWithCustomerTruth = Order & {
  items: OrderItem[];
  statusHistory: Pick<OrderStatusHistory, 'newStatus' | 'changedAt'>[];
  paymentCoverageProjection?: PaymentCoverageProjection | null;
  paymentCollections?: OrderPaymentCollection[];
};

interface OrderListResult {
  orders: OrderWithCustomerTruth[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
    hasNext: boolean;
    hasPrev: boolean;
  };
}
