import { useId, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LoaderCircle } from 'lucide-react';
import { z } from 'zod';

import { Button } from '@spareparts/ui/components/ui/button';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import {
  CustomerProfileUpsertSchema,
  type CustomerProfile,
  type CustomerProfileUpsert,
} from '@spareparts/contracts/customer';

import { ApiError, ContractValidationError } from '../../../lib/api';
import { upsertCustomerProfile } from '../../../lib/customer/customer-client';
import { queryKeys } from '../../../lib/query';

function profileErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.code === 'NETWORK_ERROR') {
      return 'We could not connect. Check your connection and try again.';
    }
    if (error.status === 400) return 'Check the profile details and try again.';
    if (error.isRateLimited) return 'Too many attempts. Wait a moment and try again.';
  }
  if (error instanceof ContractValidationError) {
    return 'The profile response could not be read. Try again.';
  }
  return 'We could not save your profile right now. Try again.';
}

/**
 * Customer-owned profile editor.
 *
 * @remarks
 * Only display name and phone are editable here. Email remains the sign-in
 * identifier and is intentionally outside this self-service surface.
 */
export function CustomerProfileForm({
  accountId,
  profile,
}: {
  accountId: string;
  profile: CustomerProfile | null;
}) {
  const queryClient = useQueryClient();
  const formId = useId();
  const displayNameRef = useRef<HTMLInputElement>(null);
  const phoneRef = useRef<HTMLInputElement>(null);
  const [displayName, setDisplayName] = useState(profile?.displayName ?? '');
  const [phone, setPhone] = useState(profile?.phone ?? '');
  const [fieldErrors, setFieldErrors] = useState<{ displayName?: string; phone?: string }>({});
  const [saved, setSaved] = useState(false);

  const mutation = useMutation({
    mutationFn: (input: CustomerProfileUpsert) => upsertCustomerProfile(input),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKeys.customerProfile(accountId), data);
      setDisplayName(data.profile?.displayName ?? '');
      setPhone(data.profile?.phone ?? '');
      setSaved(true);
    },
  });

  const displayNameErrorId = `${formId}-display-name-error`;
  const phoneHintId = `${formId}-phone-hint`;
  const phoneErrorId = `${formId}-phone-error`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mutation.isPending) return;

    const candidate = {
      displayName: displayName.trim() ? displayName.trim() : null,
      phone: phone.trim() ? phone.trim() : null,
    };
    const parsed = CustomerProfileUpsertSchema.safeParse(candidate);
    if (!parsed.success) {
      const errors = z.flattenError(parsed.error).fieldErrors;
      setFieldErrors({
        displayName: errors.displayName?.[0],
        phone: errors.phone?.[0],
      });
      (errors.displayName ? displayNameRef : phoneRef).current?.focus();
      return;
    }

    setFieldErrors({});
    setSaved(false);
    await mutation.mutateAsync(parsed.data).catch(() => undefined);
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void onSubmit(event)}
      className="flex flex-col gap-4 rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <FieldGroup>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field data-invalid={Boolean(fieldErrors.displayName)}>
            <FieldLabel htmlFor={`${formId}-display-name`}>Display name</FieldLabel>
            <Input
              ref={displayNameRef}
              id={`${formId}-display-name`}
              className="min-h-11 sm:min-h-9"
              autoComplete="name"
              maxLength={120}
              aria-invalid={Boolean(fieldErrors.displayName)}
              aria-describedby={fieldErrors.displayName ? displayNameErrorId : undefined}
              disabled={mutation.isPending}
              value={displayName}
              onChange={(event) => {
                setDisplayName(event.target.value);
                setSaved(false);
                if (fieldErrors.displayName) {
                  setFieldErrors((current) => ({ ...current, displayName: undefined }));
                }
              }}
            />
            {fieldErrors.displayName ? (
              <FieldError id={displayNameErrorId} className="text-xs text-destructive">
                {fieldErrors.displayName}
              </FieldError>
            ) : null}
          </Field>

          <Field data-invalid={Boolean(fieldErrors.phone)}>
            <FieldLabel htmlFor={`${formId}-phone`}>Phone</FieldLabel>
            <Input
              ref={phoneRef}
              id={`${formId}-phone`}
              className="min-h-11 sm:min-h-9"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              aria-invalid={Boolean(fieldErrors.phone)}
              aria-describedby={fieldErrors.phone ? `${phoneHintId} ${phoneErrorId}` : phoneHintId}
              disabled={mutation.isPending}
              value={phone}
              onChange={(event) => {
                setPhone(event.target.value);
                setSaved(false);
                if (fieldErrors.phone) {
                  setFieldErrors((current) => ({ ...current, phone: undefined }));
                }
              }}
            />
            <FieldDescription id={phoneHintId}>
              Use an Ethiopian mobile number such as 0911223344. It is saved in international
              format.
            </FieldDescription>
            {fieldErrors.phone ? (
              <FieldError id={phoneErrorId} className="text-xs text-destructive">
                {fieldErrors.phone}
              </FieldError>
            ) : null}
          </Field>
        </div>

        <p className="text-xs text-muted-foreground">
          These details can prefill checkout. Changing them does not change details on orders you
          already placed.
        </p>

        {mutation.error ? (
          <FieldError className="text-sm text-destructive">
            {profileErrorMessage(mutation.error)}
          </FieldError>
        ) : null}
        {saved && !mutation.isPending ? (
          <p role="status" className="text-sm text-success">
            Profile saved.
          </p>
        ) : null}

        <Button
          type="submit"
          disabled={mutation.isPending}
          aria-busy={mutation.isPending}
          className="min-h-11 w-full sm:min-h-10 sm:w-fit"
        >
          {mutation.isPending ? (
            <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />
          ) : null}
          <span role="status">{mutation.isPending ? 'Saving profile…' : 'Save profile'}</span>
        </Button>
      </FieldGroup>
    </form>
  );
}
