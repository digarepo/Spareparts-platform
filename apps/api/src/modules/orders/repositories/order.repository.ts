import { Injectable, Logger, NotFoundException, ConflictException } from '@nestjs/common';
import { Decimal } from 'decimal.js';
import { ulid } from 'ulid';
import {
  PrismaClient,
  Prisma,
  Order,
  OrderItem,
  OrderStatusHistory,
  PaymentCoverageProjection,
  Cart,
  CartItem as PrismaCartItem,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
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

  // Ethiopia VAT rate (15%)
  private readonly ETHIOPIA_VAT_RATE = 0.15;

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

    // Calculate order totals with VAT logic
    const orderTotals = this.calculateOrderTotals(cart.items, data.vatIncluded);
    const totalOrderedUnits = cart.items.reduce((sum, item) => sum + item.quantity, 0);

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
        totalItems: totalOrderedUnits,
        shippingAddress: data.shippingAddress as Prisma.InputJsonValue,
        billingAddress: data.billingAddress as Prisma.InputJsonValue,
        metadata: {
          ...(data.metadata || {}),
          sourceCartId: data.cartId,
          vatIncluded: data.vatIncluded,
          originalVatRate: this.ETHIOPIA_VAT_RATE,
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
              vatIncluded: data.vatIncluded,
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

    // Create initial status history entry
    await client.orderStatusHistory.create({
      data: {
        id: this.generateULID(),
        orderId: order.id,
        tenantId: data.tenantId,
        previousStatus: null,
        newStatus: 'pending',
        changedBy: 'system',
        actorType: 'system',
        reason: 'Order created from cart',
      },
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
    tx?: PrismaClient,
  ): Promise<Order & { items: OrderItem[] }> {
    const client = tx || this.prisma;
    this.logger.log(`Updating order status: ${data.orderId} to ${data.newStatus}`);

    const order = await client.order.findFirst({
      where: {
        id: data.orderId,
        tenantId: data.tenantId,
      },
    });

    if (!order) {
      throw new NotFoundException(`Order not found: ${data.orderId}`);
    }

    // Validate status transition (business rule enforcement)
    this.validateStatusTransition(order.status, data.newStatus);

    // Update order status
    const updatedOrder = await client.order.update({
      where: { id: data.orderId },
      data: {
        status: data.newStatus,
        updatedAt: new Date(),
        metadata: {
          ...((order.metadata as Record<string, unknown>) || {}),
          lastStatusUpdate: {
            previousStatus: order.status,
            newStatus: data.newStatus,
            changedBy: data.changedBy,
            reason: data.reason,
            timestamp: new Date().toISOString(),
          },
        },
      },
      include: { items: true },
    });

    // Create status history entry
    await client.orderStatusHistory.create({
      data: {
        id: this.generateULID(),
        orderId: data.orderId,
        tenantId: data.tenantId,
        previousStatus: order.status,
        newStatus: data.newStatus,
        changedBy: data.changedBy,
        actorType: data.actorType || 'user',
        reason: data.reason,
      },
    });

    this.logger.log(`Successfully updated order status: ${data.orderId} to ${data.newStatus}`);

    return updatedOrder;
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

    this.validateStatusTransition(order.status, 'cancelled');

    const updatedOrder = await client.order.update({
      where: { id: data.orderId },
      data: {
        status: 'cancelled',
        updatedAt: new Date(),
        metadata: {
          ...((order.metadata as Record<string, unknown>) || {}),
          lastStatusUpdate: {
            previousStatus: order.status,
            newStatus: 'cancelled',
            changedBy: data.changedBy,
            reason: data.reason,
            timestamp: new Date().toISOString(),
          },
        },
      },
    });

    await client.orderStatusHistory.create({
      data: {
        id: this.generateULID(),
        orderId: data.orderId,
        tenantId: data.tenantId,
        previousStatus: order.status,
        newStatus: 'cancelled',
        changedBy: data.changedBy,
        actorType: data.actorType || 'user',
        reason: data.reason,
      },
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
            fulfillments: { orderBy: { createdAt: 'desc' }, take: 1 },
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
  async findTenantOrder(id: string, tenantId: string): Promise<any | null> {
    return this.prisma.order.findFirst({
      where: { id, tenantId },
      include: {
        items: { orderBy: { createdAt: 'asc' } },
        payments: { orderBy: { createdAt: 'desc' }, take: 1 },
        paymentCoverageProjection: true,
        fulfillments: { orderBy: { createdAt: 'desc' }, take: 1 },
        statusHistory: { orderBy: { changedAt: 'desc' } },
      },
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
    targetStatus: 'confirmed' | 'cancelled';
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
        include: { items: true },
      });
      if (!order) throw new NotFoundException(`Order not found: ${data.orderId}`);
      this.validateStatusTransition(order.status, data.targetStatus);

      const statusHistoryId = this.generateULID();
      const updatedOrder = await client.order.update({
        where: { id: order.id },
        data: {
          status: data.targetStatus,
          updatedAt: new Date(),
          metadata: {
            ...((order.metadata as Record<string, unknown>) || {}),
            lastStatusUpdate: {
              previousStatus: order.status,
              newStatus: data.targetStatus,
              changedBy: data.changedBy,
              reason: data.reason,
              timestamp: new Date().toISOString(),
            },
          },
        },
        include: { items: true },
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
   * Calculates order totals with Ethiopia VAT logic and shipping costs.
   *
   * @param items - Order items for subtotal calculation
   * @param vatIncluded - Whether item prices include VAT
   * @returns OrderTotals Calculated totals with proper VAT handling
   * @private
   */
  private calculateOrderTotals(items: PrismaCartItem[], vatIncluded: boolean): OrderTotals {
    // Calculate subtotal from items (using Decimal for precision)
    const subtotal = items.reduce((sum, item) => {
      const itemTotal = new Decimal(item.observedUnitPrice).times(item.quantity);
      return sum.plus(itemTotal);
    }, new Decimal(0));

    // Calculate VAT based on price context
    let taxAmount: Decimal;
    if (vatIncluded) {
      // Prices include VAT - extract VAT amount
      taxAmount = subtotal.div(1 + this.ETHIOPIA_VAT_RATE).times(this.ETHIOPIA_VAT_RATE);
    } else {
      // Prices exclude VAT - add VAT amount
      taxAmount = subtotal.times(this.ETHIOPIA_VAT_RATE);
    }

    // Calculate shipping (flat rate for now - can be enhanced with provider integration)
    const shippingAmount = this.calculateShippingCost(items, subtotal);

    // Calculate total
    const totalAmount = subtotal.plus(taxAmount).plus(shippingAmount);

    return {
      subtotalAmount: subtotal.toFixed(2),
      taxAmount: taxAmount.toFixed(2),
      shippingAmount: shippingAmount.toFixed(2),
      totalAmount: totalAmount.toFixed(2),
    };
  }

  /**
   * Calculates shipping cost based on items and order value.
   *
   * @param items - Order items
   * @param subtotal - Order subtotal
   * @returns Decimal Shipping cost
   * @private
   */
  private calculateShippingCost(items: PrismaCartItem[], subtotal: Decimal): Decimal {
    // Ethiopia-specific shipping logic
    // - Base rate: 50 ETB
    // - Free shipping for orders over 2000 ETB
    // - Additional cost for heavy items (> 5kg total)

    const baseShippingRate = new Decimal('50.00');
    const freeShippingThreshold = new Decimal('2000.00');

    // Check for free shipping eligibility
    if (subtotal.greaterThanOrEqualTo(freeShippingThreshold)) {
      return new Decimal('0.00');
    }

    // Calculate total weight (assuming average 1kg per item for now)
    const totalQuantity = items.reduce((sum, item) => sum + item.quantity, 0);
    const heavyItemSurcharge = totalQuantity > 5 ? new Decimal('25.00') : new Decimal('0.00');

    return baseShippingRate.plus(heavyItemSurcharge);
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
}

// Type definitions for the repository
interface CreateOrderFromCartData {
  cartId: string;
  customerId: string;
  tenantId: string;
  shippingAddress: Record<string, unknown>;
  billingAddress: Record<string, unknown>;
  vatIncluded: boolean; // Whether cart prices include VAT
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

interface OrderTotals {
  subtotalAmount: string;
  taxAmount: string;
  shippingAmount: string;
  totalAmount: string;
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
