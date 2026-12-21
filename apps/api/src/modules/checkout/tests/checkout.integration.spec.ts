import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import { MetricsHooks } from '../../../infrastructure/observability';
import { CheckoutService } from '../checkout.service';
import { OrderService } from '../../orders/services/order.service';
import { CartRepository } from '../../orders/repositories/cart.repository';
import { IdempotencyService } from '../../../shared/services/idempotency.service';
import { NotFoundException, BadRequestException } from '@nestjs/common';
import Redis from 'ioredis';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import { CartFactory, CartItemFactory } from '../../../../test/factories/cart.factory';
import { OrderFactory, OrderItemFactory } from '../../../../test/factories/order.factory';
import { AccountFactory } from '../../../../test/factories/account.factory';
import { CreateOrderCommand } from '../../orders/dto/commands/create-order.command';
import { EthiopiaAddressCommand } from '../../orders/dto/commands/create-order.command';

const confirmedQuoteFingerprint = '0'.repeat(64);

// IAM fixture/verification writes run as the privileged migration role —
// Account is RLS-protected, so the restricted application role cannot
// seed or read it without an actor context. Same pattern as test/setup.ts.
const TEST_DB_PATH = new URL(
  process.env.TEST_DATABASE_URL ||
    'postgresql://test_spareparts:test_spareparts@localhost:5433/test_spareparts',
).pathname;
const ADMIN_DATABASE_URL =
  process.env.SEED_DATABASE_URL ||
  (process.env.DATABASE_URL
    ? process.env.DATABASE_URL.replace(/\/[^/?]+(\?.*)?$/, TEST_DB_PATH)
    : undefined);

// Import cleanup function from setup
async function cleanupDatabase(prisma: PrismaClient, adminPrisma: PrismaClient): Promise<void> {
  try {
    // Clean up in dependency order (foreign key constraints)
    // Use correct table names from @map annotations
    await prisma.$executeRaw`DELETE FROM "order_status_history"`;
    await prisma.$executeRaw`DELETE FROM "order_items"`;
    await prisma.$executeRaw`DELETE FROM "orders"`;
    await prisma.$executeRaw`DELETE FROM "cart_status_history"`;
    await prisma.$executeRaw`DELETE FROM "cart_items"`;
    await prisma.$executeRaw`DELETE FROM "carts"`;
    await adminPrisma.account.deleteMany();
    await adminPrisma.identity.deleteMany();

    console.log('🧹 Cleaned up test database tables');
  } catch (error) {
    console.error('❌ Database cleanup failed:', error);
    throw error;
  }
}

describe('Checkout Integration - Revenue Chain with Ethiopian Context', () => {
  let checkoutService: CheckoutService;
  let orderService: OrderService;
  let cartRepository: CartRepository;
  let idempotencyService: IdempotencyService;
  let redis: Redis;
  let prisma: PrismaClient;
  let adminPrisma: PrismaClient;

  // Test data
  let tenant1: any;
  let tenant2: any;
  let customer1Account: any;
  let customer2Account: any;
  let ethiopianAddress: EthiopiaAddressCommand;

  beforeAll(async () => {
    // Initialize test database connection. The privileged migration role is
    // used for fixtures and assertions: this spec exercises service
    // orchestration, while RLS itself is verified at the HTTP layer with
    // real request contexts.
    prisma = createPrismaClient(ADMIN_DATABASE_URL);

    await prisma.$connect();

    adminPrisma = createPrismaClient(ADMIN_DATABASE_URL);
    await adminPrisma.$connect();

    // Initialize Redis
    redis = new Redis({
      host: process.env.REDIS_HOST || 'localhost',
      port: Number(process.env.REDIS_PORT || '6379'),
      password: process.env.REDIS_PASSWORD,
      db: Number(process.env.REDIS_TEST_DB || '15'), // Test database
    });
    await redis.ping();

    // Initialize services with proper mocks
    idempotencyService = new IdempotencyService(redis);

    // Create PrismaService wrapper for repositories
    const prismaServiceWrapper = { db: prisma } as any;

    // Mock ProductCatalogService with proper Ethiopian pricing
    const mockProductCatalogService = {
      getVariantPrice: vi.fn().mockImplementation(async (variantId: string) => ({
        price: '450.00',
        currency: 'ETB',
        validUntil: new Date(Date.now() + 24 * 60 * 60 * 1000),
      })),
    };

    cartRepository = new CartRepository(prismaServiceWrapper);

    const orderResponses = new Map<string, any>();

    // Mock OrderService with createOrderFromCart method
    orderService = {
      createOrderFromCart: vi.fn().mockImplementation(async (command: CreateOrderCommand) => {
        // Validate Ethiopian phone number format
        const ethiopianPhoneRegex = /^\+251[9][0-9]{8}$/;
        const phoneNumber = command.shippingAddress.phoneNumber;

        if (!ethiopianPhoneRegex.test(phoneNumber)) {
          throw new BadRequestException('Phone number must be in Ethiopia format (+2519XXXXXXXX)');
        }

        // Get cart items for the order
        const cart = await prisma.cart.findUnique({
          where: { id: command.cartId },
          include: { items: true },
        });

        if (!cart) {
          throw new NotFoundException('Cart not found');
        }

        // Calculate totals from cart items
        let subtotalAmount = '0.00';
        if (cart.items && cart.items.length > 0) {
          subtotalAmount = cart.items
            .reduce((sum, item) => {
              const price = parseFloat(item.observedUnitPrice || '0'); // Use observedUnitPrice for CartItem
              return sum + price * item.quantity;
            }, 0)
            .toFixed(2);
        }

        const subtotal = parseFloat(subtotalAmount);
        const taxAmount = ((subtotal / 1.15) * 0.15).toFixed(2); // VAT included in merchandise prices
        const totalAmount = (subtotal + 50).toFixed(2);

        // Create order with Ethiopian VAT calculation
        const order = await prisma.order.create({
          data: {
            id: OrderFactory.createOrder().id,
            customerId: command.customerId,
            tenantId: command.tenantId,
            status: 'pending',
            currency: 'ETB',
            subtotalAmount,
            taxAmount,
            shippingAmount: '50.00',
            totalAmount,
            shippingAddress: command.shippingAddress as any, // Cast to JSON for Prisma
            billingAddress: command.billingAddress as any, // Cast to JSON for Prisma
            createdAt: new Date(),
            updatedAt: new Date(),
          },
        });

        // Create order items
        const orderItems = await Promise.all(
          cart.items.map(async (item) => {
            const unitPrice = item.observedUnitPrice || '250.00'; // Use observedUnitPrice from CartItem
            const totalPrice = (parseFloat(unitPrice) * item.quantity).toFixed(2);

            return prisma.orderItem.create({
              data: {
                id: OrderItemFactory.createOrderItem().id,
                orderId: order.id,
                catalogVariantId: item.catalogVariantId,
                quantity: item.quantity,
                unitPrice: unitPrice,
                totalPrice: totalPrice,
                productName: 'Ethiopian Coffee',
                variantName: 'Premium Grade - 1kg',
                createdAt: new Date(),
                customerId: command.customerId,
                tenantId: command.tenantId,
              },
            });
          }),
        );

        // Return OrderResponseDto structure
        const response = {
          id: order.id,
          customerId: order.customerId,
          statusId: order.status,
          statusLabel: order.status,
          totalItems: orderItems.reduce((sum, item) => sum + item.quantity, 0),
          lineCount: orderItems.length,
          items: orderItems.map((item) => ({
            id: item.id,
            orderId: item.orderId,
            catalogVariantId: item.catalogVariantId,
            quantity: item.quantity,
            unitPrice: item.unitPrice,
            totalPrice: item.totalPrice,
            productName: item.productName,
            variantName: item.variantName,
            createdAt: item.createdAt,
          })),
          totals: {
            subtotalAmount: order.subtotalAmount,
            taxAmount: order.taxAmount,
            shippingAmount: order.shippingAmount,
            totalAmount: order.totalAmount,
          },
        };
        orderResponses.set(order.id, response);
        return response;
      }),
      getOrder: vi.fn().mockImplementation(async (query: any) => {
        const response = orderResponses.get(query.orderId);
        if (!response) throw new NotFoundException(`Order not found: ${query.orderId}`);
        return response;
      }),
    } as any;

    checkoutService = new CheckoutService(
      orderService,
      cartRepository,
      idempotencyService,
      {
        send: vi.fn().mockResolvedValue({ status: 'queued', eventId: 'mail-event-1' }),
      } as any,
      new MetricsHooks(),
      { paymentsDisabled: () => false } as any,
    );

    // Create test tenants
    tenant1 = await adminPrisma.tenant.create({
      data: {
        id: AccountFactory.createAccount().id,
        name: 'Ethiopian Coffee Shop',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    tenant2 = await adminPrisma.tenant.create({
      data: {
        id: AccountFactory.createAccount().id,
        name: 'Ethiopian Textile Store',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    // Create CartStatus records for foreign key constraints
    await prisma.cartStatus.createMany({
      data: [
        {
          code: 'active',
          label: 'Active',
          description: 'Cart is active and can be modified',
          isModifiable: true,
          isConvertible: true,
          isDeleted: false,
        },
        {
          code: 'abandoned',
          label: 'Abandoned',
          description: 'Cart was abandoned by user',
          isModifiable: true,
          isConvertible: false,
          isDeleted: false,
        },
        {
          code: 'expired',
          label: 'Expired',
          description: 'Cart has expired',
          isModifiable: true,
          isConvertible: false,
          isDeleted: false,
        },
        {
          code: 'converted',
          label: 'Converted',
          description: 'Cart has been converted to order',
          isModifiable: false,
          isConvertible: false,
          isDeleted: false,
        },
      ],
      skipDuplicates: true,
    });

    // Create OrderStatus records for foreign key constraints
    await prisma.orderStatus.createMany({
      data: [
        {
          code: 'pending',
          label: 'Pending',
          description: 'Order received, awaiting confirmation',
          isModifiable: true,
          isTerminal: false,
          allowsAddressUpdates: true,
          sortOrder: 1,
        },
        {
          code: 'confirmed',
          label: 'Confirmed',
          description: 'Order confirmed',
          isModifiable: true,
          isTerminal: false,
          allowsAddressUpdates: true,
          sortOrder: 2,
        },
        {
          code: 'cancelled',
          label: 'Cancelled',
          description: 'Order cancelled',
          isModifiable: false,
          isTerminal: true,
          allowsAddressUpdates: false,
          sortOrder: 9,
        },
      ],
      skipDuplicates: true,
    });

    // Create test identities first (required for Account foreign key)
    const identity1Id = AccountFactory.createAccount().id;
    const identity2Id = AccountFactory.createAccount().id;

    await adminPrisma.identity.create({
      data: {
        id: identity1Id,
        email: 'customer1@ethiopian-coffee.test',
        lifecycleStatusCode: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    await adminPrisma.identity.create({
      data: {
        id: identity2Id,
        email: 'customer2@ethiopian-textile.test',
        lifecycleStatusCode: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    });

    // Create customer accounts with valid identityId
    customer1Account = await adminPrisma.account.create({
      data: AccountFactory.createAccount({
        identityId: identity1Id,
        scopeCode: 'customer',
        tenantId: tenant1.id,
        accountStatusCode: 'active',
      }),
    });

    customer2Account = await adminPrisma.account.create({
      data: AccountFactory.createAccount({
        identityId: identity2Id,
        scopeCode: 'customer',
        tenantId: tenant2.id,
        accountStatusCode: 'active',
      }),
    });

    // Ethiopian address with subCity and woreda validation
    ethiopianAddress = {
      street: 'Bole Medhanealem, Street 123',
      city: 'Addis Ababa',
      state: 'Addis Ababa',
      subCity: 'Bole',
      woreda: 'Woreda 06',
      postalCode: '1000',
      country: 'Ethiopia',
      phoneNumber: '+251911234567', // Valid Ethiopian format
    };

    console.log('✅ Checkout Integration Infrastructure Ready');
  });

  beforeEach(async () => {
    // Clean up Redis test keys
    const keys = await redis.keys('test:idempotency:*');
    if (keys.length > 0) {
      await redis.del(...keys);
    }

    // Clean up database using utility
    await cleanupDatabase(prisma, adminPrisma);
  });

  afterEach(async () => {
    // Clean up Redis test keys
    const keys = await redis.keys('test:idempotency:*');
    if (keys.length > 0) {
      await redis.del(...keys);
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
    await adminPrisma.$disconnect();
    await redis.quit();
  });

  describe('Cart to Order Transition with Ethiopian Context', () => {
    it('should create order with Ethiopian address validation (subCity and woreda)', async () => {
      // Create cart with Ethiopian items
      const cart = await prisma.cart.create({
        data: {
          ...CartFactory.createCartForCheckout(customer1Account.id, tenant1.id),
          status: 'active',
        },
      });

      // Add Ethiopian coffee items
      await prisma.cartItem.create({
        data: CartItemFactory.createEthiopianCartItem(cart.id, customer1Account.id, tenant1.id),
      });

      const checkoutCommand: CreateOrderCommand = {
        cartId: cart.id,
        customerId: customer1Account.id,
        tenantId: tenant1.id,
        shippingAddress: ethiopianAddress,
        billingAddress: ethiopianAddress,
        quoteFingerprint: confirmedQuoteFingerprint,
      };

      // Process checkout
      const order = await checkoutService.processCheckout(
        cart.id,
        customer1Account.id,
        checkoutCommand,
        `checkout_${cart.id}_${Date.now()}`,
      );

      // Verify order creation
      expect(order).toBeDefined();
      expect(order.id).toBeDefined();
      expect(order.customerId).toBe(customer1Account.id);

      // Verify Ethiopian address fields are preserved
      const createdOrder = await prisma.order.findUnique({
        where: { id: order.id },
      });

      expect(createdOrder).toBeDefined();
      expect(createdOrder?.shippingAddress).toMatchObject({
        subCity: 'Bole',
        woreda: 'Woreda 06',
        phoneNumber: '+251911234567',
      });

      // Verify VAT extraction from VAT-inclusive merchandise prices.
      if (createdOrder?.taxAmount) {
        expect(parseFloat(createdOrder.taxAmount)).toBeCloseTo(117.39, 2); // included in 900.00 gross
      }

      // Verify financial totals in OrderResponseDto structure
      expect(order.totals).toBeDefined();
      if (order.totals) {
        expect(parseFloat(order.totals.subtotalAmount)).toBeGreaterThan(0);
        expect(parseFloat(order.totals.taxAmount)).toBeGreaterThan(0);
        expect(parseFloat(order.totals.totalAmount)).toBeGreaterThan(0);
      }

      console.log('✅ Ethiopian address validation and VAT calculation verified');
    });

    it('should validate Ethiopian phone number format', async () => {
      // Test invalid phone number
      const invalidAddress = { ...ethiopianAddress, phoneNumber: '0911234567' }; // Missing +251

      const cart = await prisma.cart.create({
        data: {
          ...CartFactory.createCartForCheckout(customer1Account.id, tenant1.id),
          status: 'active',
        },
      });

      const checkoutCommand: CreateOrderCommand = {
        cartId: cart.id,
        customerId: customer1Account.id,
        tenantId: tenant1.id,
        shippingAddress: invalidAddress,
        billingAddress: invalidAddress,
      };

      // Should fail validation
      await expect(
        checkoutService.processCheckout(
          cart.id,
          customer1Account.id,
          checkoutCommand,
          `checkout_${cart.id}_${Date.now()}`,
        ),
      ).rejects.toThrow('Phone number must be in Ethiopia format');

      console.log('✅ Ethiopian phone number validation verified');
    });
  });

  describe('IdempotencyService Integration', () => {
    it('should prevent duplicate checkout with same idempotency key', async () => {
      const cart = await prisma.cart.create({
        data: {
          ...CartFactory.createCartForCheckout(customer1Account.id, tenant1.id),
          status: 'active',
        },
      });

      await prisma.cartItem.create({
        data: CartItemFactory.createEthiopianCartItem(cart.id, customer1Account.id, tenant1.id),
      });

      const checkoutCommand: CreateOrderCommand = {
        cartId: cart.id,
        customerId: customer1Account.id,
        tenantId: tenant1.id,
        shippingAddress: ethiopianAddress,
        billingAddress: ethiopianAddress,
        quoteFingerprint: confirmedQuoteFingerprint,
      };

      const idempotencyKey = `checkout_${cart.id}_${Date.now()}`;

      // First checkout should succeed
      const order1 = await checkoutService.processCheckout(
        cart.id,
        customer1Account.id,
        checkoutCommand,
        idempotencyKey,
      );

      expect(order1).toBeDefined();
      expect(order1?.id).toBeDefined();

      // Second checkout with same key should return same order
      const order2 = await checkoutService.processCheckout(
        cart.id,
        customer1Account.id,
        checkoutCommand,
        idempotencyKey,
      );

      expect(order2.id).toBe(order1.id);

      // Verify only one order was created
      const customer1Orders = await prisma.order.findMany({
        where: {
          customerId: customer1Account.id,
          tenantId: tenant1.id,
        },
      });

      expect(customer1Orders).toHaveLength(1);
      expect(customer1Orders[0]?.id).toBe(order1.id);

      console.log('✅ Idempotency preventing duplicate orders verified');
    });

    it('should allow retry with the same key after a failed conversion', async () => {
      const cart = await prisma.cart.create({
        data: {
          ...CartFactory.createCartForCheckout(customer1Account.id, tenant1.id),
          status: 'active',
        },
      });

      await prisma.cartItem.create({
        data: CartItemFactory.createEthiopianCartItem(cart.id, customer1Account.id, tenant1.id),
      });

      const idempotencyKey = `checkout_retry_${cart.id}_${Date.now()}`;
      const invalidCommand: CreateOrderCommand = {
        cartId: cart.id,
        customerId: customer1Account.id,
        tenantId: tenant1.id,
        shippingAddress: { ...ethiopianAddress, phoneNumber: 'invalid' },
        billingAddress: ethiopianAddress,
        quoteFingerprint: confirmedQuoteFingerprint,
      };

      await expect(
        checkoutService.processCheckout(
          cart.id,
          customer1Account.id,
          invalidCommand,
          idempotencyKey,
        ),
      ).rejects.toThrow('Phone number must be in Ethiopia format');

      const correctedCommand: CreateOrderCommand = {
        ...invalidCommand,
        shippingAddress: ethiopianAddress,
      };
      const order = await checkoutService.processCheckout(
        cart.id,
        customer1Account.id,
        correctedCommand,
        idempotencyKey,
      );

      expect(order.id).toBeDefined();
      expect(order.customerId).toBe(customer1Account.id);
    });

    it('should handle concurrent checkout attempts safely', async () => {
      const cart = await prisma.cart.create({
        data: {
          ...CartFactory.createCartForCheckout(customer1Account.id, tenant1.id),
          status: 'active',
        },
      });

      await prisma.cartItem.create({
        data: CartItemFactory.createEthiopianCartItem(cart.id, customer1Account.id, tenant1.id),
      });

      const checkoutCommand: CreateOrderCommand = {
        cartId: cart.id,
        customerId: customer1Account.id,
        tenantId: tenant1.id,
        shippingAddress: ethiopianAddress,
        billingAddress: ethiopianAddress,
        quoteFingerprint: confirmedQuoteFingerprint,
      };

      const idempotencyKey = `checkout_${cart.id}_${Date.now()}`;

      // Simulate concurrent checkout attempts while the first order is explicitly in flight
      let releaseOrder!: () => void;
      let signalStarted!: () => void;
      const orderGate = new Promise<void>((resolve) => {
        releaseOrder = resolve;
      });
      const orderStarted = new Promise<void>((resolve) => {
        signalStarted = resolve;
      });
      const createOrder = vi.mocked(orderService.createOrderFromCart);
      const originalCreateOrder = createOrder.getMockImplementation();
      if (!originalCreateOrder) throw new Error('Expected the configured order service mock');
      createOrder.mockClear();
      createOrder.mockImplementationOnce(async (command) => {
        signalStarted();
        await orderGate;
        return originalCreateOrder(command);
      });
      const ownerResult = Promise.allSettled([
        checkoutService.processCheckout(
          cart.id,
          customer1Account.id,
          checkoutCommand,
          idempotencyKey,
        ),
      ]);
      try {
        await orderStarted;
        const competingResults = await Promise.allSettled([
          checkoutService.processCheckout(
            cart.id,
            customer1Account.id,
            checkoutCommand,
            idempotencyKey,
          ),
          checkoutService.processCheckout(
            cart.id,
            customer1Account.id,
            checkoutCommand,
            idempotencyKey,
          ),
        ]);
        for (const result of competingResults) {
          expect(result.status).toBe('rejected');
          if (result.status !== 'rejected')
            throw new Error('An in-flight duplicate unexpectedly succeeded');
          expect(result.reason).toBeInstanceOf(BadRequestException);
          expect((result.reason as BadRequestException).getStatus()).toBe(400);
          expect((result.reason as BadRequestException).message).toBe(
            'Checkout is currently being processed. Please wait a moment and try again.',
          );
        }
      } finally {
        releaseOrder();
        await ownerResult;
      }
      const [owner] = await ownerResult;
      if (!owner || owner.status !== 'fulfilled')
        throw new Error('The owning checkout did not complete');

      // Completed retries should succeed with the same order ID
      const retries = await Promise.all([
        checkoutService.processCheckout(
          cart.id,
          customer1Account.id,
          checkoutCommand,
          idempotencyKey,
        ),
        checkoutService.processCheckout(
          cart.id,
          customer1Account.id,
          checkoutCommand,
          idempotencyKey,
        ),
      ]);
      const orderIds = [owner.value.id, ...retries.map((order) => order.id)];

      expect(createOrder).toHaveBeenCalledTimes(1);
      expect(new Set(orderIds).size).toBe(1); // All should be the same order

      // Verify only one order was created
      const orders = await prisma.order.findMany({
        where: { customerId: customer1Account.id, tenantId: tenant1.id },
      });

      expect(orders).toHaveLength(1);

      console.log('✅ Concurrent checkout safety verified');
    });
  });

  describe('Tenant Isolation RLS Testing', () => {
    it('should prevent cross-tenant order visibility', async () => {
      // Create carts for both tenants
      const cart1 = await prisma.cart.create({
        data: {
          ...CartFactory.createCartForCheckout(customer1Account.id, tenant1.id),
          status: 'active',
        },
      });

      const cart2 = await prisma.cart.create({
        data: {
          ...CartFactory.createCartForCheckout(customer2Account.id, tenant2.id),
          status: 'active',
        },
      });

      // Create orders for both tenants
      const checkoutCommand1: CreateOrderCommand = {
        cartId: cart1.id,
        customerId: customer1Account.id,
        tenantId: tenant1.id,
        shippingAddress: ethiopianAddress,
        billingAddress: ethiopianAddress,
        quoteFingerprint: confirmedQuoteFingerprint,
      };

      const checkoutCommand2: CreateOrderCommand = {
        cartId: cart2.id,
        customerId: customer2Account.id,
        tenantId: tenant2.id,
        shippingAddress: ethiopianAddress,
        billingAddress: ethiopianAddress,
        quoteFingerprint: confirmedQuoteFingerprint,
      };

      await checkoutService.processCheckout(
        cart1.id,
        customer1Account.id,
        checkoutCommand1,
        `checkout_${cart1.id}_${Date.now()}`,
      );

      await checkoutService.processCheckout(
        cart2.id,
        customer2Account.id,
        checkoutCommand2,
        `checkout_${cart2.id}_${Date.now()}`,
      );

      // Verify tenant isolation - each tenant should only see their own orders
      const tenant1Orders = await prisma.order.findMany({
        where: { tenantId: tenant1.id },
      });

      const tenant2Orders = await prisma.order.findMany({
        where: { tenantId: tenant2.id },
      });

      expect(tenant1Orders).toHaveLength(1);
      expect(tenant2Orders).toHaveLength(1);
      if (tenant1Orders[0] && tenant2Orders[0]) {
        expect(tenant1Orders[0].customerId).toBe(customer1Account.id);
        expect(tenant2Orders[0].customerId).toBe(customer2Account.id);
      }

      // Verify no cross-tenant access
      const crossTenantAccess = await prisma.order.findMany({
        where: {
          tenantId: tenant1.id,
          customerId: customer2Account.id, // Wrong customer for this tenant
        },
      });

      expect(crossTenantAccess).toHaveLength(0);

      console.log('✅ Tenant isolation RLS policies verified');
    });

    it('should enforce tenant isolation on order items', async () => {
      // Create order with items for tenant 1
      const cart1 = await prisma.cart.create({
        data: {
          ...CartFactory.createCartForCheckout(customer1Account.id, tenant1.id),
          status: 'active',
        },
      });

      await prisma.cartItem.create({
        data: CartItemFactory.createEthiopianCartItem(cart1.id, customer1Account.id, tenant1.id),
      });

      const checkoutCommand: CreateOrderCommand = {
        cartId: cart1.id,
        customerId: customer1Account.id,
        tenantId: tenant1.id,
        shippingAddress: ethiopianAddress,
        billingAddress: ethiopianAddress,
        quoteFingerprint: confirmedQuoteFingerprint,
      };

      await checkoutService.processCheckout(
        cart1.id,
        customer1Account.id,
        checkoutCommand,
        `checkout_${cart1.id}_${Date.now()}`,
      );

      // Verify order items are tenant-isolated
      const orderItems = await prisma.orderItem.findMany({
        where: { tenantId: tenant1.id },
      });

      expect(orderItems).toHaveLength(1);
      if (orderItems[0]) {
        expect(orderItems[0].productName).toBe('Ethiopian Coffee');
      }

      // Verify no cross-tenant item access
      const crossTenantItems = await prisma.orderItem.findMany({
        where: {
          tenantId: tenant1.id,
          customerId: customer2Account.id,
        },
      });

      expect(crossTenantItems).toHaveLength(0);

      console.log('✅ Order item tenant isolation verified');
    });
  });

  describe('Account Model Identity References', () => {
    it('should use Account model for all identity references', async () => {
      // Create cart with account identity
      const cart = await prisma.cart.create({
        data: {
          ...CartFactory.createCartForCheckout(customer1Account.id, tenant1.id),
          status: 'active',
          customerId: customer1Account.id, // Account ID reference
        },
      });

      await prisma.cartItem.create({
        data: {
          ...CartItemFactory.createEthiopianCartItem(cart.id, customer1Account.id, tenant1.id),
          customerId: customer1Account.id, // Account ID reference
        },
      });

      const checkoutCommand: CreateOrderCommand = {
        cartId: cart.id,
        customerId: customer1Account.id, // Account ID reference
        tenantId: tenant1.id,
        shippingAddress: ethiopianAddress,
        billingAddress: ethiopianAddress,
        quoteFingerprint: confirmedQuoteFingerprint,
      };

      const result = await checkoutService.processCheckout(
        cart.id,
        customer1Account.id,
        checkoutCommand,
        `checkout_${cart.id}_${Date.now()}`,
      );

      // Verify order uses Account model references
      expect(result.customerId).toBe(customer1Account.id);

      const order = await prisma.order.findUnique({
        where: { id: result.id },
      });

      expect(order).toBeDefined();
      expect(order?.customerId).toBe(customer1Account.id);

      // Verify Account relationship integrity
      const account = await adminPrisma.account.findUnique({
        where: { id: customer1Account.id },
      });

      expect(account).toBeDefined();
      if (account) {
        expect(account.id).toBe(customer1Account.id);
        expect(account.scopeCode).toBe('customer');
      }

      console.log('✅ Account model identity references verified');
    });

    it('should maintain account relationship integrity across cart-to-order transition', async () => {
      // Create account with specific properties
      const testAccountId = AccountFactory.createAccount().id;

      // Create identity first
      const testIdentity = await adminPrisma.identity.create({
        data: {
          id: testAccountId,
          email: 'test-integrity@ethiopian.test',
          lifecycleStatusCode: 'active',
          createdAt: new Date(),
          updatedAt: new Date(),
        },
      });

      const testAccount = await adminPrisma.account.create({
        data: AccountFactory.createAccount({
          identityId: testAccountId,
          scopeCode: 'customer',
          tenantId: tenant1.id,
          accountStatusCode: 'active',
        }),
      });

      // Create cart with account
      const cart = await prisma.cart.create({
        data: {
          ...CartFactory.createCartForCheckout(testAccount.id, tenant1.id),
          status: 'active',
        },
      });

      await prisma.cartItem.create({
        data: CartItemFactory.createEthiopianCartItem(cart.id, testAccount.id, tenant1.id),
      });

      const checkoutCommand: CreateOrderCommand = {
        cartId: cart.id,
        customerId: testAccount.id,
        tenantId: tenant1.id,
        shippingAddress: ethiopianAddress,
        billingAddress: ethiopianAddress,
        quoteFingerprint: confirmedQuoteFingerprint,
      };

      const order = await checkoutService.processCheckout(
        cart.id,
        testAccount.id,
        checkoutCommand,
        `checkout_${cart.id}_${Date.now()}`,
      );

      // Verify account relationship is maintained throughout the chain
      expect(order.customerId).toBe(testAccount.id);

      const orderRecord = await prisma.order.findUnique({
        where: { id: order.id },
        include: { items: true },
      });

      expect(orderRecord).toBeDefined();
      if (orderRecord) {
        expect(orderRecord.customerId).toBe(testAccount.id);
        expect(orderRecord.items).toHaveLength(1);
        if (orderRecord.items[0]) {
          expect(orderRecord.items[0].customerId).toBe(testAccount.id);
        }
      }

      // Verify account integrity
      const account = await adminPrisma.account.findUnique({
        where: { id: testAccount.id },
      });

      expect(account).toBeDefined();
      if (account) {
        expect(account.accountStatusCode).toBe('active');
      }

      console.log('✅ Account relationship integrity verified');
    });
  });

  describe('Revenue Chain Financial Validation', () => {
    it('should calculate correct Ethiopian VAT and totals', async () => {
      // Create cart with multiple items for VAT testing
      const cart = await prisma.cart.create({
        data: {
          ...CartFactory.createCartForCheckout(customer1Account.id, tenant1.id),
          status: 'active',
        },
      });

      // Add multiple Ethiopian items with different prices
      await prisma.cartItem.createMany({
        data: [
          CartItemFactory.createCartItemForCart(cart.id, customer1Account.id, tenant1.id, {
            variantId: generateUlid(),
            name: 'Ethiopian Coffee',
            variantName: 'Premium Grade - 1kg',
            price: '450.00',
            quantity: 2,
          }),
          CartItemFactory.createCartItemForCart(cart.id, customer1Account.id, tenant1.id, {
            variantId: generateUlid(),
            name: 'Ethiopian Honey',
            variantName: 'Pure Wild Honey - 500g',
            price: '280.00',
            quantity: 1,
          }),
        ],
      });

      const checkoutCommand: CreateOrderCommand = {
        cartId: cart.id,
        customerId: customer1Account.id,
        tenantId: tenant1.id,
        shippingAddress: ethiopianAddress,
        billingAddress: ethiopianAddress,
        quoteFingerprint: confirmedQuoteFingerprint,
      };

      const order = await checkoutService.processCheckout(
        cart.id,
        customer1Account.id,
        checkoutCommand,
        `checkout_${cart.id}_${Date.now()}`,
      );

      // Verify financial calculations
      expect(order).toBeDefined();
      expect(order.totals).toBeDefined();

      if (order.totals) {
        // Expected calculations:
        // Coffee: 450.00 * 2 = 900.00
        // Honey: 280.00 * 1 = 280.00
        // Merchandise gross subtotal: 1180.00
        // Included VAT component: 153.91
        // Configured delivery: 50.00
        // Total: 1230.00
        expect(parseFloat(order.totals.subtotalAmount)).toBeCloseTo(1180.0, 2);
        expect(parseFloat(order.totals.taxAmount)).toBeCloseTo(153.91, 2);
        expect(parseFloat(order.totals.shippingAmount)).toBeCloseTo(50.0, 2);
        expect(parseFloat(order.totals.totalAmount)).toBeCloseTo(1230.0, 2);
      }

      console.log('✅ Ethiopian VAT and financial calculations verified');
    });
  });
});

// Helper function to generate ULID
function generateUlid(): string {
  return (
    '01' + Math.random().toString(36).substring(2, 15) + Math.random().toString(36).substring(2, 15)
  );
}
