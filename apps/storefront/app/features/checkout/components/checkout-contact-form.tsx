import { useState } from 'react';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import { EthiopianPhoneSchema } from '@spareparts/contracts/checkout';

/**
 * Contact step (STOREUI12-034).
 *
 * @remarks
 * - **Scope:** checkout feature.
 * - **Invariants:** guest checkout requires an email so the platform can
 *   reach the customer about their order — optional auth never blocks.
 */
export function hasEmailFormat(email: string): boolean {
  return /^\S+@\S+\.\S+$/.test(email.trim());
}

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
  const [emailTouched, setEmailTouched] = useState(false);
  const phoneResult = EthiopianPhoneSchema.safeParse(values.phone);
  const phoneError =
    phoneTouched && !phoneResult.success ? phoneResult.error.issues[0]?.message : undefined;
  const emailError =
    emailTouched && values.email.trim() !== '' && !hasEmailFormat(values.email)
      ? 'Enter a valid email address.'
      : undefined;
  return (
    <FieldSet className="flex min-w-0 flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5">
      <FieldLegend className="text-sm font-semibold text-foreground">Contact</FieldLegend>
      <p className="text-xs text-muted-foreground">We'll use this to reach you about your order.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor="fullName">Full name</FieldLabel>
          <Input
            id="fullName"
            required
            autoComplete="name"
            className="min-h-11 sm:min-h-9"
            value={values.fullName}
            onChange={(e) => onChange({ fullName: e.target.value })}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="phone">Phone</FieldLabel>
          <Input
            id="phone"
            required
            type="tel"
            autoComplete="tel"
            aria-invalid={Boolean(phoneError)}
            aria-describedby={phoneError ? 'phone-error' : 'phone-hint'}
            onBlur={() => setPhoneTouched(true)}
            className="min-h-11 sm:min-h-9"
            value={values.phone}
            onChange={(e) => onChange({ phone: e.target.value })}
          />
          {phoneError ? (
            <FieldError id="phone-error" className="text-xs text-destructive">
              {phoneError}
            </FieldError>
          ) : (
            <FieldDescription id="phone-hint">E.g. 0911223344 or +251911223344.</FieldDescription>
          )}
        </Field>
      </div>
      <Field>
        <FieldLabel htmlFor="email">Email</FieldLabel>
        <Input
          id="email"
          type="email"
          spellCheck={false}
          required
          autoComplete="email"
          placeholder="you@example.com"
          value={values.email}
          aria-invalid={Boolean(emailError)}
          aria-describedby={emailError ? 'email-error' : undefined}
          onBlur={() => setEmailTouched(true)}
          onChange={(e) => onChange({ email: e.target.value })}
          className="min-h-11 sm:min-h-9"
        />
        {emailError && (
          <FieldError id="email-error" className="text-xs text-destructive">
            {emailError}
          </FieldError>
        )}
      </Field>
    </FieldSet>
  );
}
