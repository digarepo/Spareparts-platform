import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { EthiopiaAddressCommand } from './create-order.command';

describe('order address phone normalization', () => {
  it.each(['911223344', '0911223344', '+251911223344'])(
    'accepts %s and produces canonical E.164 before persistence',
    async (phoneNumber) => {
      const address = plainToInstance(EthiopiaAddressCommand, {
        street: 'Bole Road',
        city: 'Addis Ababa',
        state: 'Addis Ababa',
        country: 'ET',
        phoneNumber,
        alternativePhoneNumber: '0711223344',
      });
      expect(await validate(address)).toEqual([]);
      expect(address.phoneNumber).toBe('+251911223344');
      expect(address.alternativePhoneNumber).toBe('+251711223344');
    },
  );
  it.each(['91122334', '+2510911223344', 'call 0911223344', 911223344])(
    'rejects invalid phone %s',
    async (phoneNumber) => {
      const address = plainToInstance(EthiopiaAddressCommand, {
        street: 'Bole Road',
        city: 'Addis Ababa',
        state: 'Addis Ababa',
        country: 'ET',
        phoneNumber,
      });
      expect((await validate(address)).some((error) => error.property === 'phoneNumber')).toBe(
        true,
      );
    },
  );
});
