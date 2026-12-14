import { EthiopianPhoneSchema } from '@spareparts/contracts/checkout';
import type {
  CustomerAddress,
  CustomerAddressCreate,
  CustomerAddressUpdate,
  CustomerProfile,
  CustomerProfileUpsert,
} from '@spareparts/contracts/customer';

import {
  createCustomerAddress,
  updateCustomerAddress,
  upsertCustomerProfile,
} from './customer-client';

export interface CheckoutContactDetails {
  fullName: string;
  email: string;
  phone: string;
}

export interface CheckoutShippingDetails {
  street: string;
  city: string;
  state: string;
  subCity: string;
  woreda: string;
  country: string;
  deliveryNotes: string;
}

export type CheckoutContactPersistenceChoice = 'keep' | 'update';
export type CheckoutAddressPersistenceChoice = 'new' | 'update-selected';

export interface CheckoutPersistencePlan {
  profile?: CustomerProfileUpsert;
  createAddress?: CustomerAddressCreate;
  updateAddress?: {
    addressId: string;
    input: CustomerAddressUpdate;
  };
}

interface CheckoutAddressCore {
  recipientName: string;
  recipientPhone: string;
  city: string;
  state: string;
  subCity: string | null;
  woreda: string | null;
  street: string;
  deliveryNotes: string | null;
}

function trimmedOrNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function canonicalPhone(value: string): string | null {
  const parsed = EthiopianPhoneSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function sameText(left: string | null, right: string | null): boolean {
  return (left ?? '') === (right ?? '');
}

/** Converts checkout fields into the mutable core of a saved address. */
export function checkoutAddressCore(
  contact: CheckoutContactDetails,
  shipping: CheckoutShippingDetails,
): CheckoutAddressCore | null {
  const recipientPhone = canonicalPhone(contact.phone);
  if (!recipientPhone) return null;
  return {
    recipientName: contact.fullName.trim(),
    recipientPhone,
    city: shipping.city.trim(),
    state: shipping.state.trim(),
    subCity: trimmedOrNull(shipping.subCity),
    woreda: trimmedOrNull(shipping.woreda),
    street: shipping.street.trim(),
    deliveryNotes: trimmedOrNull(shipping.deliveryNotes),
  };
}

/** Returns true when checkout details exactly reuse one saved address. */
export function checkoutMatchesSavedAddress(
  contact: CheckoutContactDetails,
  shipping: CheckoutShippingDetails,
  address: CustomerAddress,
): boolean {
  const core = checkoutAddressCore(contact, shipping);
  if (!core) return false;
  return (
    core.recipientName === address.recipientName &&
    core.recipientPhone === address.recipientPhone &&
    core.city === address.city &&
    core.state === address.state &&
    core.street === address.street &&
    sameText(core.subCity, address.subCity) &&
    sameText(core.woreda, address.woreda) &&
    sameText(core.deliveryNotes, address.deliveryNotes)
  );
}

/** Finds the saved address exactly represented by the current checkout fields. */
export function findMatchingSavedAddress(
  contact: CheckoutContactDetails,
  shipping: CheckoutShippingDetails,
  addresses: CustomerAddress[],
): CustomerAddress | undefined {
  return addresses.find((address) => checkoutMatchesSavedAddress(contact, shipping, address));
}

/** Describes whether saving checkout details can create data or overwrite saved data. */
export function analyzeCheckoutPersistence({
  profile,
  addresses,
  selectedAddressId,
  contact,
  shipping,
}: {
  profile: CustomerProfile | null;
  addresses: CustomerAddress[];
  selectedAddressId: string | null;
  contact: CheckoutContactDetails;
  shipping: CheckoutShippingDetails;
}) {
  const phone = canonicalPhone(contact.phone);
  const displayName = contact.fullName.trim();
  const profilePhoneDiffers = Boolean(profile?.phone && phone && profile.phone !== phone);
  const profileNameDiffers = Boolean(
    profile?.displayName && displayName && profile.displayName !== displayName,
  );
  const profileMissingDetails = Boolean(
    profile &&
    phone &&
    displayName &&
    ((!profile.displayName && displayName) || (!profile.phone && phone)),
  );
  const profileMatches = Boolean(
    profile && phone && profile.displayName === displayName && profile.phone === phone,
  );
  const matchingAddress = findMatchingSavedAddress(contact, shipping, addresses);
  const selectedAddress = selectedAddressId
    ? addresses.find((address) => address.id === selectedAddressId)
    : undefined;
  const selectedAddressDiffers = Boolean(
    selectedAddress && !checkoutMatchesSavedAddress(contact, shipping, selectedAddress),
  );

  return {
    canonicalPhone: phone,
    profileMatches,
    profileMissingDetails,
    profileOverwriteRequired: profileNameDiffers || profilePhoneDiffers,
    matchingAddress,
    selectedAddress,
    selectedAddressDiffers,
  };
}

/**
 * Builds the owner-consented persistence operations for checkout details.
 *
 * @remarks
 * The returned plan is data only. Checkout executes it strictly after the
 * order placement succeeds, so a failed order never mutates account
 * preferences and a successful order snapshot is never rewritten.
 */
export function buildCheckoutPersistencePlan({
  profile,
  addresses,
  selectedAddressId,
  contact,
  shipping,
  contactChoice,
  addressChoice,
  newAddressLabel,
}: {
  profile: CustomerProfile | null;
  addresses: CustomerAddress[];
  selectedAddressId: string | null;
  contact: CheckoutContactDetails;
  shipping: CheckoutShippingDetails;
  contactChoice: CheckoutContactPersistenceChoice;
  addressChoice: CheckoutAddressPersistenceChoice;
  newAddressLabel: string;
}): CheckoutPersistencePlan {
  const analysis = analyzeCheckoutPersistence({
    profile,
    addresses,
    selectedAddressId,
    contact,
    shipping,
  });
  if (!analysis.canonicalPhone) return {};

  const plan: CheckoutPersistencePlan = {};
  const desiredProfile: CustomerProfileUpsert = {
    displayName: contact.fullName.trim(),
    phone: analysis.canonicalPhone,
  };

  if (
    !profile ||
    (analysis.profileMissingDetails && !analysis.profileOverwriteRequired) ||
    (analysis.profileOverwriteRequired && contactChoice === 'update')
  ) {
    plan.profile = desiredProfile;
  }

  if (analysis.matchingAddress) return plan;

  const core = checkoutAddressCore(contact, shipping);
  if (!core) return plan;

  if (
    analysis.selectedAddress &&
    analysis.selectedAddressDiffers &&
    addressChoice === 'update-selected'
  ) {
    plan.updateAddress = {
      addressId: analysis.selectedAddress.id,
      input: { ...core },
    };
    return plan;
  }

  plan.createAddress = {
    label: newAddressLabel.trim(),
    ...core,
  };
  return plan;
}

/**
 * Executes a checkout persistence plan after order commitment.
 *
 * @remarks
 * The backend exposes owner-level resources rather than one transactional
 * checkout-preference endpoint. Operations are therefore independent; a
 * failure is reported to the caller and never represented as an order failure.
 */
export async function persistCheckoutDetails(plan: CheckoutPersistencePlan): Promise<void> {
  const operations: Promise<unknown>[] = [];
  if (plan.profile) operations.push(upsertCustomerProfile(plan.profile));
  if (plan.updateAddress) {
    operations.push(updateCustomerAddress(plan.updateAddress.addressId, plan.updateAddress.input));
  }
  if (plan.createAddress) operations.push(createCustomerAddress(plan.createAddress));

  const results = await Promise.allSettled(operations);
  const failure = results.find((result) => result.status === 'rejected');
  if (failure && failure.status === 'rejected') throw failure.reason;
}
