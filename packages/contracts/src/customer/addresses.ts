import { z } from 'zod';
import { ULIDSchema } from '../ids';
import { EthiopianPhoneSchema } from '../checkout/value-objects';

/**
 * Saved customer delivery-address contracts.
 *
 * @remarks
 * Saved addresses are reusable mutable preferences. They are not order
 * addresses and must never be treated as a historical source of truth.
 * `country` is fixed to ISO alpha-2 `ET` in this phase; clients may omit it
 * or send `ET`, and every other value is rejected.
 */

export const CustomerAddressIdSchema = ULIDSchema;
export type CustomerAddressId = z.infer<typeof CustomerAddressIdSchema>;

const LabelSchema = z.string().trim().min(1).max(60);
const RecipientNameSchema = z.string().trim().min(1).max(120);
const PlaceNameSchema = z.string().trim().min(1).max(100);
const StreetSchema = z.string().trim().min(1).max(200);
const OptionalPlaceSchema = z.string().trim().min(1).max(100).nullish();
const DeliveryNotesSchema = z.string().trim().min(1).max(500).nullish();
const EthiopiaCountryInputSchema = z.literal('ET').optional();
const CanonicalEthiopianPhoneSchema = z.string().regex(/^\+251[79]\d{8}$/);

export const CustomerAddressCreateSchema = z
  .object({
    /** Customer-chosen short label such as Home or Office. */
    label: LabelSchema,
    recipientName: RecipientNameSchema,
    /** Accepts local, national, or international input and stores canonical E.164. */
    recipientPhone: EthiopianPhoneSchema,
    country: EthiopiaCountryInputSchema,
    city: PlaceNameSchema,
    /** Ethiopian state or region; named `state` for consistency with checkout. */
    state: PlaceNameSchema,
    subCity: OptionalPlaceSchema,
    woreda: OptionalPlaceSchema,
    /** Street, area, or landmark description used by the courier. */
    street: StreetSchema,
    deliveryNotes: DeliveryNotesSchema,
  })
  .strict();
export type CustomerAddressCreate = z.infer<typeof CustomerAddressCreateSchema>;

/**
 * Partial mutable-field update. Undefined means unchanged; null clears an
 * optional field. Required identity/ownership fields are never accepted.
 */
export const CustomerAddressUpdateSchema = z
  .object({
    label: LabelSchema.optional(),
    recipientName: RecipientNameSchema.optional(),
    recipientPhone: EthiopianPhoneSchema.optional(),
    country: EthiopiaCountryInputSchema,
    city: PlaceNameSchema.optional(),
    state: PlaceNameSchema.optional(),
    subCity: OptionalPlaceSchema,
    woreda: OptionalPlaceSchema,
    street: StreetSchema.optional(),
    deliveryNotes: DeliveryNotesSchema,
  })
  .strict()
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), {
    message: 'At least one address field must be provided',
  });
export type CustomerAddressUpdate = z.infer<typeof CustomerAddressUpdateSchema>;

export const CustomerAddressSchema = z.object({
  id: CustomerAddressIdSchema,
  label: LabelSchema,
  recipientName: RecipientNameSchema,
  /** Canonical E.164 Ethiopian mobile number. */
  recipientPhone: CanonicalEthiopianPhoneSchema,
  country: z.literal('ET'),
  city: PlaceNameSchema,
  state: PlaceNameSchema,
  subCity: z.string().min(1).max(100).nullable(),
  woreda: z.string().min(1).max(100).nullable(),
  street: StreetSchema,
  deliveryNotes: z.string().min(1).max(500).nullable(),
  /** Derived from the owning profile's default reference, never independently stored. */
  isDefault: z.boolean(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type CustomerAddress = z.infer<typeof CustomerAddressSchema>;

export const CustomerAddressListResponseSchema = z.object({
  addresses: z.array(CustomerAddressSchema).max(100),
});
export type CustomerAddressListResponse = z.infer<typeof CustomerAddressListResponseSchema>;

export const CustomerAddressResponseSchema = z.object({
  address: CustomerAddressSchema,
});
export type CustomerAddressResponse = z.infer<typeof CustomerAddressResponseSchema>;

export const CustomerAddressArchiveResponseSchema = z.object({
  success: z.literal(true),
});
export type CustomerAddressArchiveResponse = z.infer<typeof CustomerAddressArchiveResponseSchema>;
