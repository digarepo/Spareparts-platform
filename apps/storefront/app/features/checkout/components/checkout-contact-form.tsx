import { useState } from 'react';
import { FieldDescription, Input, Label } from '@spareparts/ui';
import { EthiopianPhoneSchema } from '@spareparts/contracts/checkout';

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
  const [phoneTouched, setPhoneTouched] = useState(false);
  const phoneResult = EthiopianPhoneSchema.safeParse(values.phone);
  const phoneError =
    phoneTouched && !phoneResult.success ? phoneResult.error.issues[0]?.message : undefined;
  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="text-sm font-semibold text-foreground">Contact</legend>
      <p className="text-xs text-muted-foreground">We'll use this to reach you about your order.</p>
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
            aria-invalid={Boolean(phoneError)}
            aria-describedby={phoneError ? 'phone-error' : 'phone-hint'}
            onBlur={() => setPhoneTouched(true)}
            value={values.phone}
            onChange={(e) => onChange({ phone: e.target.value })}
          />
          {phoneError ? (
            <p id="phone-error" role="alert" className="text-xs text-destructive">
              {phoneError}
            </p>
          ) : (
            <FieldDescription id="phone-hint">E.g. 0911223344 or +251911223344.</FieldDescription>
          )}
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
