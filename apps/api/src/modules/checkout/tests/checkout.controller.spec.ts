import { describe, expect, it, vi } from 'vitest';

import { CheckoutController } from '../checkout.controller';
import type { CheckoutService } from '../checkout.service';

/**
 * Bulk checkout controller contract tests.
 *
 * Verifies that customer and tenant identity are server-derived and that
 * every active tenant cart is converted independently through the
 * idempotent checkout service.
 */
describe('CheckoutController bulk checkout', () => {
  const address = {
    street: 'Bole Road',
    city: 'Addis Ababa',
    state: 'Addis Ababa',
    country: 'ET',
    phoneNumber: '+251911234567',
  };

  it('creates one checkout command per active cart with server-derived identity', async () => {
    const checkoutService = {
      processCheckout: vi
        .fn()
        .mockResolvedValueOnce({ id: 'order-a' })
        .mockResolvedValueOnce({ id: 'order-b' }),
    } as unknown as CheckoutService;
    const cartsService = {
      getCarts: vi.fn().mockResolvedValue({
        carts: [
          { id: 'cart-a', tenantId: 'tenant-a', items: [{ id: 'item-a' }] },
          { id: 'cart-b', tenantId: 'tenant-b', items: [{ id: 'item-b' }] },
        ],
      }),
    };
    const idempotencyService = {
      getResult: vi.fn().mockResolvedValue(null),
      checkAndMarkProcessing: vi.fn().mockResolvedValue({ isNew: true }),
      saveSuccessResult: vi.fn().mockResolvedValue(undefined),
      saveFailureResult: vi.fn().mockResolvedValue(undefined),
      deleteKey: vi.fn().mockResolvedValue(true),
    };
    const controller = new CheckoutController(
      checkoutService,
      cartsService as never,
      idempotencyService as never,
    );
    const request = { user: { sub: 'guest:test-customer' }, headers: {} } as never;

    const result = await controller.checkoutAll(
      { shippingAddress: address, billingAddress: address },
      request,
    );

    expect(result.orders.map((order) => order.id)).toEqual(['order-a', 'order-b']);
    expect(checkoutService.processCheckout).toHaveBeenNthCalledWith(
      1,
      'cart-a',
      'guest:test-customer',
      expect.objectContaining({
        cartId: 'cart-a',
        customerId: 'guest:test-customer',
        tenantId: 'tenant-a',
      }),
      undefined,
    );
    expect(checkoutService.processCheckout).toHaveBeenNthCalledWith(
      2,
      'cart-b',
      'guest:test-customer',
      expect.objectContaining({ cartId: 'cart-b', tenantId: 'tenant-b' }),
      undefined,
    );
  });

  it('propagates a tenant checkout failure instead of hiding partial conversion risk', async () => {
    const checkoutService = {
      processCheckout: vi
        .fn()
        .mockResolvedValueOnce({ id: 'order-a' })
        .mockRejectedValueOnce(new Error('price changed')),
    } as unknown as CheckoutService;
    const cartsService = {
      getCarts: vi.fn().mockResolvedValue({
        carts: [
          { id: 'cart-a', tenantId: 'tenant-a', items: [{ id: 'item-a' }] },
          { id: 'cart-b', tenantId: 'tenant-b', items: [{ id: 'item-b' }] },
        ],
      }),
    };
    const idempotencyService = {
      getResult: vi.fn().mockResolvedValue(null),
      checkAndMarkProcessing: vi.fn().mockResolvedValue({ isNew: true }),
      saveSuccessResult: vi.fn().mockResolvedValue(undefined),
      saveFailureResult: vi.fn().mockResolvedValue(undefined),
      deleteKey: vi.fn().mockResolvedValue(true),
    };
    const controller = new CheckoutController(
      checkoutService,
      cartsService as never,
      idempotencyService as never,
    );
    const request = { user: { sub: 'customer-1' }, headers: {} } as never;

    await expect(
      controller.checkoutAll({ shippingAddress: address, billingAddress: address }, request),
    ).rejects.toThrow('price changed');
  });
});
