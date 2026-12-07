/**
 * Defines the guarded `profile` admin route module.
 *
 * @remarks
 * Self-service staff profile: names, E.164 phone, and job title are editable;
 * email, roles, and account identifiers are read-only echoes of the
 * authorization boundary. Field errors are announced through `aria-invalid`
 * plus `aria-describedby`, the first invalid field receives focus, and save
 * results are confirmed through the shared toaster.
 */

import type { Route } from './+types/profile';

import { useState, type FocusEvent } from 'react';
import { z } from 'zod';
import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from '@spareparts/ui/components/ui/field';
import { Input } from '@spareparts/ui/components/ui/input';
import { Skeleton } from '@spareparts/ui/components/ui/skeleton';
import { toast } from '@spareparts/ui/components/ui/sonner';
import {
  AdminCard,
  AdminLastRefreshed,
  AdminPage,
  AdminPageHeader,
  AdminSection,
  AdminButton,
  CopyableId,
} from '../components/page';
import { AdminDataDegradedBanner } from '../components/states/admin-data-degraded-banner';
import { usePlatformAuth } from '../lib/auth/platform-auth-context';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { describeAdminError } from '../lib/errors/error-view';
import { formatPhone } from '../lib/format';
import { getAdminRouteMeta } from '../lib/navigation';
import {
  PROFILE_ACT_PERMISSION,
  PROFILE_VIEW_PERMISSION,
  useAdminProfileQuery,
  useAdminProfileUpdateMutation,
} from '../lib/profile';

export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('profile');
}

const NAME_MESSAGE = 'Letters, spaces, apostrophes, and hyphens only';
const NameFieldSchema = z
  .string()
  .trim()
  .max(60, 'Keep to 60 characters or fewer')
  .regex(/^[A-Za-z'\-\s]*$/, NAME_MESSAGE);

const ProfileFormSchema = z.object({
  firstName: NameFieldSchema,
  middleName: NameFieldSchema,
  lastName: NameFieldSchema,
  phone: z
    .string()
    .trim()
    .regex(
      /^(\+251[79]\d{8}|0[79]\d{8}|[79]\d{8})?$/,
      'Enter an Ethiopian mobile number, for example 0911 223 344 or +251 91 122 3344',
    ),
  jobTitle: z.string().trim().max(80, 'Keep to 80 characters or fewer'),
});

type ProfileField = keyof z.infer<typeof ProfileFormSchema>;
type FieldErrors = Partial<Record<ProfileField, string>>;

function fieldError(field: ProfileField, value: string): string | undefined {
  const result = ProfileFormSchema.shape[field].safeParse(value);
  return result.success ? undefined : result.error.issues[0]?.message;
}

function ProfileField({
  id,
  label,
  error,
  hint,
  children,
}: {
  id: string;
  label: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <Field data-invalid={Boolean(error) || undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children}
      {error ? (
        <FieldError id={`${id}-error`}>{error}</FieldError>
      ) : hint ? (
        <FieldDescription id={`${id}-hint`}>{hint}</FieldDescription>
      ) : null}
    </Field>
  );
}

export default function ProfileRoute() {
  const { state } = usePlatformAuth();
  const permissions =
    state.status === 'authenticated' ? new Set(state.user.permissions) : new Set<string>();
  const canView = permissions.has(PROFILE_VIEW_PERMISSION);
  const canEdit = permissions.has(PROFILE_ACT_PERMISSION);
  const query = useAdminProfileQuery(canView);
  const mutation = useAdminProfileUpdateMutation();
  const [draft, setDraft] = useState<Record<ProfileField, string> | null>(null);
  const [errors, setErrors] = useState<FieldErrors>({});

  const degradation = evaluateAdminDataDegradation(
    query.isError ? query.error : undefined,
    Boolean(query.data),
  );
  const data = degradation.mode === 'hidden' ? undefined : query.data;
  const profile = data?.profile;
  const error = query.isError && !data ? describeAdminError(query.error) : undefined;
  const refresh = () => void query.refetch();

  const values: Record<ProfileField, string> = draft ?? {
    firstName: profile?.firstName ?? '',
    middleName: profile?.middleName ?? '',
    lastName: profile?.lastName ?? '',
    phone: profile?.phone ?? '',
    jobTitle: profile?.jobTitle ?? '',
  };

  const setField = (key: ProfileField, value: string) => {
    setDraft({ ...values, [key]: value });
    if (errors[key]) setErrors({ ...errors, [key]: fieldError(key, value) });
  };

  const validateOnBlur = (event: FocusEvent<HTMLInputElement>) => {
    const key = event.target.name as ProfileField;
    setErrors((previous) => ({ ...previous, [key]: fieldError(key, event.target.value) }));
  };

  const describedBy = (id: string, key: ProfileField) =>
    errors[key] ? `${id}-error` : `${id}-hint`;

  const submit = () => {
    const parsed = ProfileFormSchema.safeParse(values);
    if (!parsed.success) {
      const next: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0] as ProfileField;
        next[key] ??= issue.message;
      }
      setErrors(next);
      document
        .getElementById(`profile-${String(parsed.error.issues[0]?.path[0] ?? 'first-name')}`)
        ?.focus();
      return;
    }
    setErrors({});
    mutation.mutate(
      {
        firstName: values.firstName.trim() || undefined,
        middleName: values.middleName.trim() || undefined,
        lastName: values.lastName.trim() || undefined,
        phone: values.phone.trim() || null,
        jobTitle: values.jobTitle.trim() || undefined,
      },
      {
        onSuccess: () => {
          setDraft(null);
          toast.success('Profile saved', {
            description: 'Your details were updated.',
          });
        },
        onError: (mutationError) => {
          toast.error('Profile could not be saved', {
            description: describeAdminError(mutationError).title,
          });
        },
      },
    );
  };

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Platform administration"
        title="Your profile"
        description="Your name, contact details, and account access."
        metadata={data ? <AdminLastRefreshed refreshedAt={query.dataUpdatedAt} /> : undefined}
      />
      {degradation.mode === 'stale' ? (
        <AdminDataDegradedBanner
          degradation={degradation}
          dataUpdatedAt={query.dataUpdatedAt}
          onRetry={refresh}
        />
      ) : null}
      {query.isPending && !data ? (
        <div role="status" aria-label="Loading profile">
          <Skeleton className="h-64" />
          <span className="sr-only">Loading profile</span>
        </div>
      ) : null}
      {error ? (
        <AdminCard title={error.title} description={error.description}>
          {error.retryable ? (
            <AdminButton className="mt-4" variant="outline" onClick={refresh}>
              Retry
            </AdminButton>
          ) : null}
        </AdminCard>
      ) : null}
      {profile ? (
        <div className="grid gap-6 xl:grid-cols-2 xl:items-start">
          <AdminSection
            title="Personal details"
            description="This name and number appear to administrators in the staff directory."
          >
            <AdminCard>
              <form
                noValidate
                className="grid gap-x-4 gap-y-5 sm:grid-cols-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  submit();
                }}
              >
                <FieldGroup className="col-span-full grid gap-x-4 gap-y-5 sm:grid-cols-2">
                  <div className="sm:col-span-1">
                    <ProfileField
                      id="profile-first-name"
                      label="First name"
                      error={errors.firstName}
                    >
                      <Input
                        id="profile-first-name"
                        name="firstName"
                        autoComplete="given-name"
                        disabled={!canEdit}
                        aria-invalid={Boolean(errors.firstName)}
                        aria-describedby={describedBy('profile-first-name', 'firstName')}
                        value={values.firstName}
                        onBlur={validateOnBlur}
                        onChange={(event) => setField('firstName', event.target.value)}
                      />
                    </ProfileField>
                  </div>
                  <div className="sm:col-span-1">
                    <ProfileField
                      id="profile-middle-name"
                      label="Middle name"
                      error={errors.middleName}
                      hint="Optional"
                    >
                      <Input
                        id="profile-middle-name"
                        name="middleName"
                        autoComplete="additional-name"
                        disabled={!canEdit}
                        aria-invalid={Boolean(errors.middleName)}
                        aria-describedby={describedBy('profile-middle-name', 'middleName')}
                        value={values.middleName}
                        onBlur={validateOnBlur}
                        onChange={(event) => setField('middleName', event.target.value)}
                      />
                    </ProfileField>
                  </div>
                  <div className="sm:col-span-1">
                    <ProfileField id="profile-last-name" label="Last name" error={errors.lastName}>
                      <Input
                        id="profile-last-name"
                        name="lastName"
                        autoComplete="family-name"
                        disabled={!canEdit}
                        aria-invalid={Boolean(errors.lastName)}
                        aria-describedby={describedBy('profile-last-name', 'lastName')}
                        value={values.lastName}
                        onBlur={validateOnBlur}
                        onChange={(event) => setField('lastName', event.target.value)}
                      />
                    </ProfileField>
                  </div>
                  <div className="sm:col-span-1">
                    <ProfileField id="profile-phone" label="Phone" error={errors.phone}>
                      <Input
                        id="profile-phone"
                        name="phone"
                        autoComplete="tel"
                        inputMode="tel"
                        disabled={!canEdit}
                        aria-invalid={Boolean(errors.phone)}
                        aria-describedby={describedBy('profile-phone', 'phone')}
                        placeholder="0911 223 344"
                        value={values.phone}
                        onBlur={validateOnBlur}
                        onChange={(event) => setField('phone', event.target.value)}
                      />
                    </ProfileField>
                  </div>
                  <div className="sm:col-span-1">
                    <ProfileField
                      id="profile-job-title"
                      label="Job title"
                      error={errors.jobTitle}
                      hint="Optional"
                    >
                      <Input
                        id="profile-job-title"
                        name="jobTitle"
                        disabled={!canEdit}
                        aria-invalid={Boolean(errors.jobTitle)}
                        aria-describedby={describedBy('profile-job-title', 'jobTitle')}
                        placeholder="Support specialist"
                        value={values.jobTitle}
                        onBlur={validateOnBlur}
                        onChange={(event) => setField('jobTitle', event.target.value)}
                      />
                    </ProfileField>
                  </div>
                  {canEdit ? (
                    <div className="flex items-center justify-end gap-3 border-t pt-4 sm:col-span-2">
                      <AdminButton disabled={mutation.isPending} type="submit">
                        {mutation.isPending ? 'Saving…' : 'Save profile'}
                      </AdminButton>
                    </div>
                  ) : null}
                </FieldGroup>
              </form>
            </AdminCard>
          </AdminSection>
          <AdminSection
            title="Account access"
            description="Email, roles, and sign-in activity managed by platform governance."
          >
            <AdminCard>
              <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-xs text-muted-foreground">Email</dt>
                  <dd className="mt-1 truncate text-sm">{profile.email}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs text-muted-foreground">Phone</dt>
                  <dd className="mt-1 text-sm">
                    {formatPhone(profile.phone) ?? (
                      <span className="text-muted-foreground">Not set</span>
                    )}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs text-muted-foreground">Roles</dt>
                  <dd className="mt-1 flex flex-wrap gap-1">
                    {profile.roles.length ? (
                      profile.roles.map((role) => (
                        <Badge key={role.code} variant="neutral">
                          {role.name}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-sm text-muted-foreground">No roles assigned</span>
                    )}
                  </dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-xs text-muted-foreground">Last sign-in</dt>
                  <dd className="mt-1 text-sm">
                    {profile.lastLoginAt ? (
                      <ActivityTimestamp value={profile.lastLoginAt} />
                    ) : (
                      'Not recorded'
                    )}
                  </dd>
                </div>
                <div className="min-w-0 sm:col-span-2">
                  <dt className="text-xs text-muted-foreground">Account reference</dt>
                  <dd className="mt-1">
                    <CopyableId value={profile.accountId} label="account reference" />
                  </dd>
                </div>
              </dl>
            </AdminCard>
          </AdminSection>
        </div>
      ) : null}
    </AdminPage>
  );
}
