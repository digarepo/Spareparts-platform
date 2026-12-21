import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { OrderService } from './order.service';
import type { OrderRepository } from '../repositories/order.repository';
import type { CartRepository } from '../repositories/cart.repository';
import type { ProductCatalogService } from '../../catalog/services/product-catalog.service';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { CreateOrderCommand } from '../dto/commands/create-order.command';

function setup(phoneNumber: string) {
  const stopped = new Error('persistence boundary reached');
  const createOrderFromCart = vi.fn().mockRejectedValue(stopped);
  const service = new OrderService(
    { createOrderFromCart } as unknown as OrderRepository,
    {
      findById: vi.fn().mockResolvedValue({
        customerId: 'customer',
        statusId: 'active',
        items: [{ catalogVariantId: 'variant', observedUnitPrice: '100' }],
      }),
    } as unknown as CartRepository,
    {
      getVariantPrice: vi.fn().mockResolvedValue({ price: '100', name: 'Part' }),
    } as unknown as ProductCatalogService,
    {} as unknown as PrismaService,
    {} as unknown as import('../../../infrastructure/password.service').PasswordService,
  );
  const address = {
    street: 'Bole',
    city: 'Addis Ababa',
    state: 'Addis Ababa',
    country: 'ET',
    phoneNumber,
    alternativePhoneNumber: '0711223344',
  };
  const command = {
    cartId: 'cart',
    customerId: 'customer',
    tenantId: 'tenant',
    shippingAddress: address,
    billingAddress: address,
    quoteFingerprint: '0'.repeat(64),
  } as CreateOrderCommand;
  return { service, command, createOrderFromCart, stopped };
}

describe('order phone persistence boundary', () => {
  it.each(['911223344', '0911223344', '+251911223344'])(
    'canonicalizes %s even when callers bypass DTO transformation',
    async (input) => {
      const { service, command, createOrderFromCart, stopped } = setup(input);
      await expect(service.createOrderFromCart(command)).rejects.toBe(stopped);
      expect(createOrderFromCart).toHaveBeenCalledWith(
        expect.objectContaining({
          shippingAddress: expect.objectContaining({
            phoneNumber: '+251911223344',
            alternativePhoneNumber: '+251711223344',
          }),
          billingAddress: expect.objectContaining({ phoneNumber: '+251911223344' }),
        }),
      );
    },
  );
  it('rejects invalid numbers before writing any order', async () => {
    const { service, command, createOrderFromCart } = setup('91122334');
    await expect(service.createOrderFromCart(command)).rejects.toBeInstanceOf(BadRequestException);
    expect(createOrderFromCart).not.toHaveBeenCalled();
  });
});
