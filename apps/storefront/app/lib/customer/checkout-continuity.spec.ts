import { describe, expect, it } from 'vitest';
import type { CustomerAddress, CustomerProfile } from '@spareparts/contracts/customer';

import {
  analyzeCheckoutPersistence,
  buildCheckoutPersistencePlan,
  checkoutMatchesSavedAddress,
} from './checkout-continuity';

const accountId = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const addressId = '01ARZ3NDEKTSV4RRFFQ69G5FAW';
const now = '2026-01-01T00:00:00.000Z';

const contact = {
  fullName: 'Abebe Bikila',
  email: 'buyer@example.com',
  phone: '0911 223 344',
};
const shipping = {
  street: 'Bole Road',
  city: 'Addis Ababa',
  state: 'Addis Ababa',
  subCity: 'Bole',
  woreda: '03',
  country: 'ET',
  deliveryNotes: 'Call on arrival',
};

function profile(overrides: Partial<CustomerProfile> = {}): CustomerProfile {
  return {
    accountId,
    displayName: 'Abebe Bikila',
    phone: '+251911223344',
    defaultAddressId: addressId,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function address(overrides: Partial<CustomerAddress> = {}): CustomerAddress {
  return {
    id: addressId,
    label: 'Home',
    recipientName: 'Abebe Bikila',
    recipientPhone: '+251911223344',
    country: 'ET',
    city: 'Addis Ababa',
    state: 'Addis Ababa',
    subCity: 'Bole',
    woreda: '03',
    street: 'Bole Road',
    deliveryNotes: 'Call on arrival',
    isDefault: true,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function plan(input: {
  profile: CustomerProfile | null;
  addresses?: CustomerAddress[];
  selectedAddressId?: string | null;
  contactChoice?: 'keep' | 'update';
  addressChoice?: 'new' | 'update-selected';
  label?: string;
  contactOverrides?: Partial<typeof contact>;
  shippingOverrides?: Partial<typeof shipping>;
}) {
  return buildCheckoutPersistencePlan({
    profile: input.profile,
    addresses: input.addresses ?? [address()],
    selectedAddressId: input.selectedAddressId ?? addressId,
    contact: { ...contact, ...input.contactOverrides },
    shipping: { ...shipping, ...input.shippingOverrides },
    contactChoice: input.contactChoice ?? 'keep',
    addressChoice: input.addressChoice ?? 'new',
    newAddressLabel: input.label ?? 'Home',
  });
}

describe('checkout continuity persistence planning', () => {
  it('recognizes an exact saved-address reuse and avoids duplicate writes', () => {
    const saved = address();
    expect(checkoutMatchesSavedAddress(contact, shipping, saved)).toBe(true);
    const result = plan({ profile: profile() });
    expect(result.profile).toBeUndefined();
    expect(result.createAddress).toBeUndefined();
    expect(result.updateAddress).toBeUndefined();
  });

  it('creates missing profile and address data only in the post-order plan', () => {
    const result = plan({ profile: null, addresses: [], selectedAddressId: null, label: 'Home' });
    expect(result.profile).toEqual({
      displayName: 'Abebe Bikila',
      phone: '+251911223344',
    });
    expect(result.createAddress).toMatchObject({
      label: 'Home',
      recipientPhone: '+251911223344',
      city: 'Addis Ababa',
      street: 'Bole Road',
    });
  });

  it('does not overwrite differing profile data unless update is deliberately chosen', () => {
    const differing = profile({ displayName: 'Saved Name' });
    const kept = plan({ profile: differing, contactChoice: 'keep' });
    expect(kept.profile).toBeUndefined();

    const replaced = plan({ profile: differing, contactChoice: 'update' });
    expect(replaced.profile).toEqual({
      displayName: 'Abebe Bikila',
      phone: '+251911223344',
    });
  });

  it('can fill missing profile fields without overwriting conflicting saved fields', () => {
    const analysis = analyzeCheckoutPersistence({
      profile: profile({ displayName: null }),
      addresses: [address()],
      selectedAddressId: addressId,
      contact,
      shipping,
    });
    expect(analysis.profileMissingDetails).toBe(true);
    expect(analysis.profileOverwriteRequired).toBe(false);
    expect(plan({ profile: profile({ displayName: null }) }).profile).toBeDefined();

    const mixed = profile({ displayName: 'Saved Name', phone: null });
    expect(plan({ profile: mixed, contactChoice: 'keep' }).profile).toBeUndefined();
  });

  it('creates a new address by default and updates a selected address only by explicit choice', () => {
    const changedShipping = { street: 'Changed Street' };
    const asNew = plan({
      profile: profile(),
      shippingOverrides: changedShipping,
      addressChoice: 'new',
      label: 'Office',
    });
    expect(asNew.createAddress).toMatchObject({ label: 'Office', street: 'Changed Street' });
    expect(asNew.updateAddress).toBeUndefined();

    const asUpdate = plan({
      profile: profile(),
      shippingOverrides: changedShipping,
      addressChoice: 'update-selected',
    });
    expect(asUpdate.createAddress).toBeUndefined();
    expect(asUpdate.updateAddress).toEqual({
      addressId,
      input: expect.objectContaining({ street: 'Changed Street', recipientPhone: '+251911223344' }),
    });
  });
});
