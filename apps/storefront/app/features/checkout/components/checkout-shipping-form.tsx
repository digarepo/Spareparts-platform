import { Input } from '@spareparts/ui/components/ui/input';
import { Field, FieldLabel, FieldLegend, FieldSet } from '@spareparts/ui/components/ui/field';
import { Textarea } from '@spareparts/ui/components/ui/textarea';

/**
 * Shipping step (STOREUI12-034).
 *
 * @remarks
 * - **Scope:** checkout feature.
 * - **Invariants:** Ethiopian address structure (street, city, sub-city,
 *   woreda, country) matching the checkout contract.
 */
export interface ShippingFields {
  street: string;
  city: string;
  state: string;
  subCity: string;
  woreda: string;
  country: string;
  deliveryNotes: string;
}

export function CheckoutShippingForm({
  values,
  onChange,
}: {
  values: ShippingFields;
  onChange: (patch: Partial<ShippingFields>) => void;
}) {
  return (
    <FieldSet className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
      <FieldLegend className="text-sm font-semibold text-foreground">Shipping address</FieldLegend>
      <Field>
        <FieldLabel htmlFor="street">Street address</FieldLabel>
        <Input
          id="street"
          required
          autoComplete="street-address"
          className="min-h-11 sm:min-h-9"
          value={values.street}
          onChange={(e) => onChange({ street: e.target.value })}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field>
          <FieldLabel htmlFor="city">City</FieldLabel>
          <Input
            id="city"
            required
            className="min-h-11 sm:min-h-9"
            value={values.city}
            onChange={(e) => onChange({ city: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="state">State / region</FieldLabel>
          <Input
            id="state"
            required
            className="min-h-11 sm:min-h-9"
            value={values.state}
            onChange={(e) => onChange({ state: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="subCity">Sub-city</FieldLabel>
          <Input
            id="subCity"
            className="min-h-11 sm:min-h-9"
            value={values.subCity}
            onChange={(e) => onChange({ subCity: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="woreda">Woreda</FieldLabel>
          <Input
            id="woreda"
            className="min-h-11 sm:min-h-9"
            value={values.woreda}
            onChange={(e) => onChange({ woreda: e.target.value })}
          />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="country">Country</FieldLabel>
          <Input id="country" value="Ethiopia" readOnly className="min-h-11 sm:min-h-9" />
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor="deliveryNotes">Delivery notes (optional)</FieldLabel>
        <Textarea
          id="deliveryNotes"
          rows={2}
          maxLength={500}
          value={values.deliveryNotes}
          onChange={(e) => onChange({ deliveryNotes: e.target.value })}
          className="min-h-20 bg-transparent text-sm"
          placeholder="Landmark, gate instructions, or preferred delivery time"
        />
      </Field>
    </FieldSet>
  );
}
