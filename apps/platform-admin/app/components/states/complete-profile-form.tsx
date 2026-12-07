/**
 * One-time forced profile completion for invited staff.
 *
 * @remarks
 * Rendered by the guarded layout when `/auth/validate` reports
 * `mustCompleteProfile`. First and last name are required (the server-side
 * completeness check); phone and job title are optional. Successful save
 * calls `onCompleted` so the auth state revalidates and the flag clears.
 */
import { useState, type FocusEvent } from 'react';
import { z } from 'zod';

import { Input } from '@spareparts/ui/components/ui/input';
import { Field, FieldError, FieldGroup, FieldLabel } from '@spareparts/ui/components/ui/field';
import { toast } from '@spareparts/ui/components/ui/sonner';

import { AdminButton } from '../page/admin-button';
import { describeAdminError } from '../../lib/errors/error-view';
import { useAdminProfileUpdateMutation } from '../../lib/profile';

const NAME_MESSAGE = 'Letters, spaces, apostrophes, and hyphens only';
const RequiredNameSchema = z
  .string()
  .trim()
  .min(1, 'Required')
  .max(60, 'Keep to 60 characters or fewer')
  .regex(/^[A-Za-z'\-\s]+$/, NAME_MESSAGE);

const CompleteProfileSchema = z.object({
  firstName: RequiredNameSchema,
  middleName: z
    .string()
    .trim()
    .max(60, 'Keep to 60 characters or fewer')
    .regex(/^[A-Za-z'\-\s]*$/, NAME_MESSAGE),
  lastName: RequiredNameSchema,
  phone: z
    .string()
    .trim()
    .regex(
      /^(\+251[79]\d{8}|0[79]\d{8}|[79]\d{8})?$/,
      'Enter an Ethiopian mobile number, for example 0911 223 344 or +251 91 122 3344',
    ),
  jobTitle: z.string().trim().max(80, 'Keep to 80 characters or fewer'),
});

type Field = keyof z.infer<typeof CompleteProfileSchema>;
type FieldErrors = Partial<Record<Field, string>>;

function fieldError(field: Field, value: string): string | undefined {
  const result = CompleteProfileSchema.shape[field].safeParse(value);
  return result.success ? undefined : result.error.issues[0]?.message;
}

/**
 * Fields and validation for the one-time profile completion gate.
 *
 * @param props - Component props.
 * @param props.onCompleted - Invoked after a successful save so the caller
 *   can revalidate auth state and clear the gate.
 * @returns The completion form.
 */
export function CompleteProfileForm({ onCompleted }: { onCompleted: () => void }) {
  const mutation = useAdminProfileUpdateMutation();
  const [values, setValues] = useState<Record<Field, string>>({
    firstName: '',
    middleName: '',
    lastName: '',
    phone: '',
    jobTitle: '',
  });
  const [errors, setErrors] = useState<FieldErrors>({});

  const setField = (key: Field, value: string) => {
    setValues({ ...values, [key]: value });
    if (errors[key]) setErrors({ ...errors, [key]: fieldError(key, value) });
  };

  const validateOnBlur = (event: FocusEvent<HTMLInputElement>) => {
    const key = event.target.name as Field;
    setErrors((previous) => ({ ...previous, [key]: fieldError(key, event.target.value) }));
  };

  const submit = () => {
    const parsed = CompleteProfileSchema.safeParse(values);
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as Field;
        next[key] ??= issue.message;
      }
      setErrors(next);
      document
        .getElementById(`setup-${String(parsed.error.issues[0]?.path[0] ?? 'first-name')}`)
        ?.focus();
      return;
    }
    setErrors({});
    mutation.mutate(
      {
        firstName: values.firstName.trim(),
        middleName: values.middleName.trim() || undefined,
        lastName: values.lastName.trim(),
        phone: values.phone.trim() || null,
        jobTitle: values.jobTitle.trim() || undefined,
      },
      {
        onSuccess: () => {
          toast.success('Profile saved', { description: 'Welcome aboard.' });
          onCompleted();
        },
        onError: (error) => {
          toast.error('Profile could not be saved', {
            description: describeAdminError(error).title,
          });
        },
      },
    );
  };

  const field = (key: Field, label: string, input: React.ReactNode, optional?: boolean) => (
    <Field data-invalid={Boolean(errors[key]) || undefined}>
      <FieldLabel htmlFor={`setup-${key}`}>
        {label}
        {optional ? <span className="ml-1 text-muted-foreground">(optional)</span> : null}
      </FieldLabel>
      {input}
      {errors[key] ? (
        <FieldError id={`setup-${key}-error`} className="text-sm text-destructive">
          {errors[key]}
        </FieldError>
      ) : null}
    </Field>
  );

  const inputProps = (key: Field) => ({
    id: `setup-${key}`,
    name: key,
    'aria-invalid': Boolean(errors[key]),
    'aria-describedby': errors[key] ? `setup-${key}-error` : undefined,
    value: values[key],
    onBlur: validateOnBlur,
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => setField(key, event.target.value),
  });

  return (
    <form
      noValidate
      className="grid gap-x-4 gap-y-5 sm:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <FieldGroup className="col-span-full grid gap-x-4 gap-y-5 sm:grid-cols-2">
        {field(
          'firstName',
          'First name',
          <Input {...inputProps('firstName')} autoComplete="given-name" />,
        )}
        {field(
          'lastName',
          'Last name',
          <Input {...inputProps('lastName')} autoComplete="family-name" />,
        )}
        {field(
          'middleName',
          'Middle name',
          <Input {...inputProps('middleName')} autoComplete="additional-name" />,
          true,
        )}
        {field(
          'phone',
          'Phone',
          <Input
            {...inputProps('phone')}
            autoComplete="tel"
            inputMode="tel"
            placeholder="0911 223 344"
          />,
          true,
        )}
        <div className="sm:col-span-2">
          {field(
            'jobTitle',
            'Job title',
            <Input {...inputProps('jobTitle')} placeholder="Support specialist" />,
            true,
          )}
        </div>
        <div className="flex items-center justify-end border-t pt-4 sm:col-span-2">
          <AdminButton disabled={mutation.isPending} type="submit">
            {mutation.isPending ? 'Saving…' : 'Complete setup'}
          </AdminButton>
        </div>
      </FieldGroup>
    </form>
  );
}
