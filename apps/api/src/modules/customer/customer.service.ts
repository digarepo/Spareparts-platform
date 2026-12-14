import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  CustomerAddressArchiveResponseSchema,
  CustomerAddressCreateSchema,
  CustomerAddressListResponseSchema,
  CustomerAddressResponseSchema,
  CustomerAddressUpdateSchema,
  CustomerProfileResponseSchema,
  CustomerProfileUpsertSchema,
  type CustomerAddressArchiveResponse,
  type CustomerAddressListResponse,
  type CustomerAddressResponse,
  type CustomerProfileResponse,
} from '@spareparts/contracts/customer';
import { generateULID } from '@spareparts/contracts';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';

const MAX_ACTIVE_SAVED_ADDRESSES = 100;

type ProfileRow = {
  accountId: string;
  displayName: string | null;
  phone: string | null;
  defaultAddressId: string | null;
  createdAt: Date;
  updatedAt: Date;
};

type AddressRow = {
  id: string;
  accountId: string;
  label: string;
  recipientName: string;
  recipientPhone: string;
  country: string;
  city: string;
  state: string;
  subCity: string | null;
  woreda: string | null;
  street: string;
  deliveryNotes: string | null;
  archivedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * Customer-owned profile and delivery-address authority.
 *
 * @remarks
 * - **Scope:** authenticated customer Accounts only. Guests never qualify.
 * - **Ownership:** every query is keyed by verified `auth.accountId`; client-supplied ids are rejected.
 * - **Database boundary:** RLS requires the row account to match `app.account_id` and `app.current_customer_id`.
 * - **Snapshot boundary:** mutable preferences never read or rewrite immutable order address JSON snapshots.
 * - **Permissions:** customer commerce has no granular role taxonomy. Verified customer scope plus ownership is the access rule.
 * - **Audit:** no extra audit rows copy personal addresses for these low-power owner-only mutations.
 */
@Injectable()
export class CustomerService {
  /**
   * Creates the customer authority service.
   *
   * @param prisma - RLS-enforcing Prisma service.
   */
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Reads the owning customer's profile preference row.
   *
   * @param auth - Verified customer authentication context.
   * @returns Contract-validated profile response, with null before first use.
   */
  async getProfile(auth: AuthContext): Promise<CustomerProfileResponse> {
    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const profile = await tx.customerProfile.findUnique({
        where: { accountId: auth.accountId },
      });
      return CustomerProfileResponseSchema.parse({
        profile: profile ? serializeProfile(profile) : null,
      });
    });
  }

  /**
   * Replaces the customer-controlled contact preference fields.
   *
   * @param input - Strictly validated replacement payload.
   * @param auth - Verified customer authentication context.
   * @returns Contract-validated profile response.
   *
   * @remarks The default address is deliberately not accepted in this
   * payload. It is changed through the dedicated endpoint after ownership
   * and active-state validation.
   */
  async upsertProfile(input: unknown, auth: AuthContext): Promise<CustomerProfileResponse> {
    const data = CustomerProfileUpsertSchema.parse(input);
    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const profile = await tx.customerProfile.upsert({
        where: { accountId: auth.accountId },
        create: {
          accountId: auth.accountId,
          displayName: data.displayName ?? null,
          phone: data.phone ?? null,
        },
        update: {
          displayName: data.displayName ?? null,
          phone: data.phone ?? null,
        },
      });
      return CustomerProfileResponseSchema.parse({ profile: serializeProfile(profile) });
    });
  }

  /**
   * Lists active saved addresses with the profile-derived default flag.
   *
   * @param auth - Verified customer authentication context.
   * @returns Contract-validated active address list.
   */
  async listAddresses(auth: AuthContext): Promise<CustomerAddressListResponse> {
    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const profile = await tx.customerProfile.findUnique({
        where: { accountId: auth.accountId },
        select: { defaultAddressId: true },
      });
      const addresses = await tx.customerAddress.findMany({
        where: { accountId: auth.accountId, archivedAt: null },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: MAX_ACTIVE_SAVED_ADDRESSES,
      });
      return CustomerAddressListResponseSchema.parse({
        addresses: addresses.map((address) =>
          serializeAddress(address, profile?.defaultAddressId ?? null),
        ),
      });
    });
  }

  /**
   * Creates one active saved address owned by the verified customer.
   *
   * @param input - Strictly validated creation payload.
   * @param auth - Verified customer authentication context.
   * @returns Contract-validated address response.
   */
  async createAddress(input: unknown, auth: AuthContext): Promise<CustomerAddressResponse> {
    const data = CustomerAddressCreateSchema.parse(input);
    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const activeCount = await tx.customerAddress.count({
        where: { accountId: auth.accountId, archivedAt: null },
      });
      if (activeCount >= MAX_ACTIVE_SAVED_ADDRESSES) {
        throw new BadRequestException('Saved address limit reached');
      }

      const address = await tx.customerAddress.create({
        data: {
          id: generateULID(),
          accountId: auth.accountId,
          label: data.label,
          recipientName: data.recipientName,
          recipientPhone: data.recipientPhone,
          country: 'ET',
          city: data.city,
          state: data.state,
          subCity: data.subCity ?? null,
          woreda: data.woreda ?? null,
          street: data.street,
          deliveryNotes: data.deliveryNotes ?? null,
        },
      });
      return CustomerAddressResponseSchema.parse({
        address: serializeAddress(address, null),
      });
    });
  }

  /**
   * Updates mutable fields on one owned active saved address.
   *
   * @param addressId - Server-validated address identifier.
   * @param input - Strictly validated partial mutable-field payload.
   * @param auth - Verified customer authentication context.
   * @returns Contract-validated address response.
   */
  async updateAddress(
    addressId: string,
    input: unknown,
    auth: AuthContext,
  ): Promise<CustomerAddressResponse> {
    const data = CustomerAddressUpdateSchema.parse(input);
    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const existing = await tx.customerAddress.findFirst({
        where: { id: addressId, accountId: auth.accountId, archivedAt: null },
      });
      if (!existing) throw new NotFoundException('Address not found');

      const update: Prisma.CustomerAddressUpdateInput = {};
      if (data.label !== undefined) update.label = data.label;
      if (data.recipientName !== undefined) update.recipientName = data.recipientName;
      if (data.recipientPhone !== undefined) update.recipientPhone = data.recipientPhone;
      if (data.city !== undefined) update.city = data.city;
      if (data.state !== undefined) update.state = data.state;
      if (data.subCity !== undefined) update.subCity = data.subCity;
      if (data.woreda !== undefined) update.woreda = data.woreda;
      if (data.street !== undefined) update.street = data.street;
      if (data.deliveryNotes !== undefined) update.deliveryNotes = data.deliveryNotes;

      const updated = await tx.customerAddress.update({
        where: { id: existing.id },
        data: update,
      });
      const profile = await tx.customerProfile.findUnique({
        where: { accountId: auth.accountId },
        select: { defaultAddressId: true },
      });
      return CustomerAddressResponseSchema.parse({
        address: serializeAddress(updated, profile?.defaultAddressId ?? null),
      });
    });
  }

  /**
   * Archives an active address. If it is the mutable profile default, the
   * default is cleared in the same transaction before archival. No other
   * address is promoted implicitly: replacement is a customer choice.
   *
   * @param addressId - Server-validated address identifier.
   * @param auth - Verified customer authentication context.
   * @returns Contract-validated success response.
   */
  async archiveAddress(
    addressId: string,
    auth: AuthContext,
  ): Promise<CustomerAddressArchiveResponse> {
    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const existing = await tx.customerAddress.findFirst({
        where: { id: addressId, accountId: auth.accountId, archivedAt: null },
        select: { id: true },
      });
      if (!existing) throw new NotFoundException('Address not found');

      await tx.customerProfile.updateMany({
        where: { accountId: auth.accountId, defaultAddressId: addressId },
        data: { defaultAddressId: null },
      });
      await tx.customerAddress.update({
        where: { id: existing.id },
        data: { archivedAt: new Date() },
      });
      return CustomerAddressArchiveResponseSchema.parse({ success: true as const });
    });
  }

  /**
   * Sets the single default address reference on the owning profile.
   *
   * @param addressId - Server-validated address identifier.
   * @param auth - Verified customer authentication context.
   * @returns Contract-validated profile response.
   *
   * @remarks If the profile row does not exist yet, a preference row is
   * created with null contact fields. This keeps address preferences
   * independent while preserving one profile row per Account.
   */
  async setDefaultAddress(addressId: string, auth: AuthContext): Promise<CustomerProfileResponse> {
    return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
      const tx = txUnknown as Prisma.TransactionClient;
      const address = await tx.customerAddress.findFirst({
        where: { id: addressId, accountId: auth.accountId, archivedAt: null },
        select: { id: true },
      });
      if (!address) throw new NotFoundException('Address not found');

      const profile = await tx.customerProfile.upsert({
        where: { accountId: auth.accountId },
        create: { accountId: auth.accountId, defaultAddressId: address.id },
        update: { defaultAddressId: address.id },
      });
      return CustomerProfileResponseSchema.parse({ profile: serializeProfile(profile) });
    });
  }
}

function serializeProfile(row: ProfileRow) {
  return {
    accountId: row.accountId,
    displayName: row.displayName,
    phone: row.phone,
    defaultAddressId: row.defaultAddressId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function serializeAddress(row: AddressRow, defaultAddressId: string | null) {
  return {
    id: row.id,
    label: row.label,
    recipientName: row.recipientName,
    recipientPhone: row.recipientPhone,
    country: row.country,
    city: row.city,
    state: row.state,
    subCity: row.subCity,
    woreda: row.woreda,
    street: row.street,
    deliveryNotes: row.deliveryNotes,
    isDefault: row.id === defaultAddressId,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
