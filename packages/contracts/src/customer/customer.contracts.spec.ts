import { describe, expect, it } from 'vitest';
import {
  CustomerAddressCreateSchema,
  CustomerAddressUpdateSchema,
  CustomerProfileUpsertSchema,
  GuestConversionFailureReasonSchema,
  GuestConversionRequestSchema,
  GuestOrderClaimResponseSchema,
} from './index';

describe('customer contracts', () => {
  it('normalizes Ethiopian profile phone input to canonical E.164', () => {
    const parsed = CustomerProfileUpsertSchema.parse({
      displayName: 'Abebe Bikila',
      phone: '0911 223 344',
    });
    expect(parsed.phone).toBe('+251911223344');
  });

  it('rejects unknown or non-Ethiopian profile fields and phone numbers', () => {
    expect(CustomerProfileUpsertSchema.safeParse({}).success).toBe(false);
    expect(CustomerProfileUpsertSchema.safeParse({ displayName: null, phone: null }).success).toBe(
      true,
    );
    expect(
      CustomerProfileUpsertSchema.safeParse({ displayName: 'Abebe', phone: '+14155552671' })
        .success,
    ).toBe(false);
    expect(
      CustomerProfileUpsertSchema.safeParse({ displayName: 'Abebe', accountId: 'spoof' }).success,
    ).toBe(false);
  });

  it('normalizes recipient phone and accepts only fixed Ethiopian country input', () => {
    const parsed = CustomerAddressCreateSchema.parse({
      label: 'Home',
      recipientName: 'Abebe Bikila',
      recipientPhone: '+251911223344',
      country: 'ET',
      city: 'Addis Ababa',
      state: 'Addis Ababa',
      subCity: 'Bole',
      woreda: '03',
      street: 'Bole Medhanealem, near the cathedral',
      deliveryNotes: 'Call on arrival',
    });
    expect(parsed.recipientPhone).toBe('+251911223344');

    expect(
      CustomerAddressCreateSchema.safeParse({
        label: 'Home',
        recipientName: 'Abebe Bikila',
        recipientPhone: '0911223344',
        country: 'US',
        city: 'Addis Ababa',
        state: 'Addis Ababa',
        street: 'Bole',
      }).success,
    ).toBe(false);
  });

  it('requires at least one mutable field in an address update', () => {
    expect(CustomerAddressUpdateSchema.safeParse({}).success).toBe(false);
    expect(CustomerAddressUpdateSchema.safeParse({ deliveryNotes: null }).success).toBe(true);
  });

  it('rejects client-supplied ownership selectors in guest conversion requests', () => {
    expect(GuestConversionRequestSchema.safeParse({}).success).toBe(true);
    expect(GuestConversionRequestSchema.safeParse({ accountId: 'spoof' }).success).toBe(false);
    expect(GuestConversionRequestSchema.safeParse({ customerId: 'spoof' }).success).toBe(false);
    expect(GuestConversionRequestSchema.safeParse({ orderIds: ['spoof'] }).success).toBe(false);
  });

  it('validates stable guest conversion failure reasons for client state handling', () => {
    expect(GuestConversionFailureReasonSchema.parse('email_unverified')).toBe('email_unverified');
    expect(GuestConversionFailureReasonSchema.safeParse('internal_sql_state').success).toBe(false);
  });

  it('validates the bounded guest order claim response contract', () => {
    const parsed = GuestOrderClaimResponseSchema.parse({
      status: 'claimed',
      claimReference: 'gca_01JW9Z2EXAMPLE',
      claimedOrderIds: ['order_01JW9Z2EXAMPLE'],
      alreadyClaimedOrderIds: [],
      claimedOrderCount: 1,
      remainingEligibleCount: 0,
      boundedClaimLimit: 100,
    });
    expect(parsed.boundedClaimLimit).toBe(100);
  });
});
