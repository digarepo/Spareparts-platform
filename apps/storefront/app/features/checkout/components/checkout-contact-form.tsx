import { Input, Label } from '@spareparts/ui';

/**
 * Contact step (STOREUI12-034).
 *
 * @remarks
 * - **Scope:** checkout feature.
 * - **Invariants:** guest checkout requires an email so the platform can
 *   reach the customer about their order — optional auth never blocks.
 */
export interface ContactFields {
  fullName: string;
  email: string;
  phone: string;
}

export function CheckoutContactForm({
  values,
  onChange,
}: {
  values: ContactFields;
  onChange: (patch: Partial<ContactFields>) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-sm font-semibold text-foreground">
        Contact
      </legend>
      <p className="text-xs text-muted-foreground">
        We'll use this to reach you about your order.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="fullName">Full name</Label>
          <Input
            id="fullName"
            required
            autoComplete="name"
            value={values.fullName}
            onChange={(e) => onChange({ fullName: e.target.value })}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="phone">Phone</Label>
          <Input
            id="phone"
            required
            type="tel"
            autoComplete="tel"
            value={values.phone}
            onChange={(e) => onChange({ phone: e.target.value })}
          />
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          value={values.email}
          onChange={(e) => onChange({ email: e.target.value })}
        />
      </div>
    </fieldset>
  );
}
