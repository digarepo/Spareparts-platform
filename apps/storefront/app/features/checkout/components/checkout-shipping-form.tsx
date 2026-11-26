import { Input, Label } from '@spareparts/ui';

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
    <fieldset className="flex flex-col gap-3">
      <legend className="text-sm font-semibold text-foreground">Shipping address</legend>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="street">Street address</Label>
        <Input
          id="street"
          required
          autoComplete="street-address"
          value={values.street}
          onChange={(e) => onChange({ street: e.target.value })}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="city">City</Label>
          <Input
            id="city"
            required
            value={values.city}
            onChange={(e) => onChange({ city: e.target.value })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="state">State / region</Label>
          <Input
            id="state"
            required
            value={values.state}
            onChange={(e) => onChange({ state: e.target.value })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="subCity">Sub-city</Label>
          <Input
            id="subCity"
            value={values.subCity}
            onChange={(e) => onChange({ subCity: e.target.value })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="woreda">Woreda</Label>
          <Input
            id="woreda"
            value={values.woreda}
            onChange={(e) => onChange({ woreda: e.target.value })}
          />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="deliveryNotes">Delivery notes (optional)</Label>
        <textarea
          id="deliveryNotes"
          rows={2}
          maxLength={500}
          value={values.deliveryNotes}
          onChange={(e) => onChange({ deliveryNotes: e.target.value })}
          className="rounded-md border border-input bg-transparent px-2.5 py-2 text-sm"
        />
      </div>
    </fieldset>
  );
}
