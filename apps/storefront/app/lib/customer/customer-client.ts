import {
  CustomerAddressArchiveResponseSchema,
  CustomerAddressCreateSchema,
  CustomerAddressListResponseSchema,
  CustomerAddressResponseSchema,
  CustomerAddressUpdateSchema,
  CustomerProfileResponseSchema,
  CustomerProfileUpsertSchema,
  type CustomerAddressListResponse,
  type CustomerAddressResponse,
  type CustomerProfileResponse,
} from '@spareparts/contracts/customer';

import { api } from '../api';

const customerRequestOptions = { actorKind: 'customer' as const };

/** Reads the authenticated customer's profile preference state. */
export function fetchCustomerProfile(signal?: AbortSignal): Promise<CustomerProfileResponse> {
  return api.get(
    '/customer/profile',
    { ...customerRequestOptions, signal },
    CustomerProfileResponseSchema,
  );
}

/** Replaces the authenticated customer's mutable contact preferences. */
export function upsertCustomerProfile(
  input: unknown,
  signal?: AbortSignal,
): Promise<CustomerProfileResponse> {
  const body = CustomerProfileUpsertSchema.parse(input);
  return api.put(
    '/customer/profile',
    body,
    { ...customerRequestOptions, signal },
    CustomerProfileResponseSchema,
  );
}

/** Lists active saved addresses owned by the authenticated customer. */
export function fetchCustomerAddresses(signal?: AbortSignal): Promise<CustomerAddressListResponse> {
  return api.get(
    '/customer/addresses',
    { ...customerRequestOptions, signal },
    CustomerAddressListResponseSchema,
  );
}

/** Creates one saved address for the authenticated customer. */
export function createCustomerAddress(
  input: unknown,
  signal?: AbortSignal,
): Promise<CustomerAddressResponse> {
  const body = CustomerAddressCreateSchema.parse(input);
  return api.post(
    '/customer/addresses',
    body,
    { ...customerRequestOptions, signal },
    CustomerAddressResponseSchema,
  );
}

/** Updates mutable fields on one owned saved address. */
export function updateCustomerAddress(
  addressId: string,
  input: unknown,
  signal?: AbortSignal,
): Promise<CustomerAddressResponse> {
  const body = CustomerAddressUpdateSchema.parse(input);
  return api.patch(
    `/customer/addresses/${encodeURIComponent(addressId)}`,
    body,
    { ...customerRequestOptions, signal },
    CustomerAddressResponseSchema,
  );
}

/** Archives one owned saved address without touching historical order snapshots. */
export function archiveCustomerAddress(addressId: string, signal?: AbortSignal) {
  return api.delete(
    `/customer/addresses/${encodeURIComponent(addressId)}`,
    { ...customerRequestOptions, signal },
    CustomerAddressArchiveResponseSchema,
  );
}

/** Makes one owned saved address the customer's explicit default. */
export function setCustomerDefaultAddress(
  addressId: string,
  signal?: AbortSignal,
): Promise<CustomerProfileResponse> {
  return api.post(
    `/customer/addresses/${encodeURIComponent(addressId)}/default`,
    undefined,
    { ...customerRequestOptions, signal },
    CustomerProfileResponseSchema,
  );
}
