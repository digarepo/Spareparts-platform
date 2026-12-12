import { z } from 'zod';
import { ULIDSchema } from '../ids';
import { EthiopianPhoneSchema } from '../checkout/value-objects';

/**
 * Customer self-service profile contracts.
 *
 * @remarks
 * A customer profile is mutable present-day preference state owned by exactly
 * one customer Account. It is never authority for historical orders: checkout
 * must copy the values it needs into the order snapshot at creation time.
 * Communication preferences are intentionally absent because no Phase C
 * notification use case requires them.
 */

const DisplayNameSchema = z.string().trim().min(1).max(120);
const CanonicalEthiopianPhoneSchema = z.string().regex(/^\+251[79]\d{8}$/);

/**
 * Full replacement payload for upserting contact preference fields.
 *
 * @remarks
 * `PUT` semantics are deliberate: omitted nullable fields are stored as null.
 * A completely empty object is rejected so an accidental payload cannot erase
 * both fields; explicit null values remain the controlled clearing mechanism.
 * The default address is not mutable here because changing it requires proof
 * that the referenced address exists, is active, and belongs to the same
 * customer. Use the dedicated set-default endpoint instead.
 */
export const CustomerProfileUpsertSchema = z
  .object({
    /** Free-form display/full name; Ethiopian naming does not require a family-name split. */
    displayName: DisplayNameSchema.nullish(),
    /** Accepts local, national, or international input and stores canonical E.164. */
    phone: EthiopianPhoneSchema.nullish(),
  })
  .strict()
  .refine((value) => Object.values(value).some((entry) => entry !== undefined), {
    message: 'At least one profile field must be provided',
  });
export type CustomerProfileUpsert = z.infer<typeof CustomerProfileUpsertSchema>;

export const CustomerProfileSchema = z.object({
  accountId: ULIDSchema,
  displayName: z.string().min(1).max(120).nullable(),
  /** Canonical E.164 Ethiopian mobile number when present. */
  phone: CanonicalEthiopianPhoneSchema.nullable(),
  defaultAddressId: ULIDSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type CustomerProfile = z.infer<typeof CustomerProfileSchema>;

/**
 * GET returns `profile: null` before the customer has created any profile
 * preference state. Upsert and set-default responses always return a row.
 */
export const CustomerProfileResponseSchema = z.object({
  profile: CustomerProfileSchema.nullable(),
});
export type CustomerProfileResponse = z.infer<typeof CustomerProfileResponseSchema>;
