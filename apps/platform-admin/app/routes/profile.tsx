/**
 * Defines the guarded `profile` admin route module.
 *
 * @remarks
 * Self-service staff profile: names, E.164 phone, and job title are editable;
 * email, roles, and account identifiers are read-only echoes of the
 * authorization boundary.
 */

import type { Route } from './+types/profile';

import { useState } from 'react';
import { z } from 'zod';
import {
  ActivityTimestamp,
  Badge,
  Button,
  FieldDescription,
  Input,
  Label,
  Skeleton,
} from '@spareparts/ui';
import {
  AdminCard,
  AdminLastRefreshed,
  AdminPage,
  AdminPageHeader,
  AdminSection,
} from '../components/page';
import { AdminDataDegradedBanner } from '../components/states/admin-data-degraded-banner';
import { usePlatformAuth } from '../lib/auth/platform-auth-context';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { describeAdminError } from '../lib/errors/error-view';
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

const ProfileFormSchema = z.object({
  firstName: z.string().trim().min(1, 'Required').max(60).or(z.literal('')),
  middleName: z.string().trim().max(60),
  lastName: z.string().trim().min(1, 'Required').max(60).or(z.literal('')),
  phone: z
    .string()
    .trim()
    .regex(/^(\+251[79]\d{8}|0[79]\d{8}|[79]\d{8})?$/, 'Enter an Ethiopian mobile number'),
  jobTitle: z.string().trim().max(80),
});

function firstError(errors: z.ZodError, field: string): string | undefined {
  return errors.issues.find((issue) => issue.path[0] === field)?.message;
}

export default function ProfileRoute() {
  const { state } = usePlatformAuth();
  const permissions =
    state.status === 'authenticated' ? new Set(state.user.permissions) : new Set<string>();
  const canView = permissions.has(PROFILE_VIEW_PERMISSION);
  const canEdit = permissions.has(PROFILE_ACT_PERMISSION);
  const query = useAdminProfileQuery(canView);
  const mutation = useAdminProfileUpdateMutation();
  const [draft, setDraft] = useState<{
    firstName: string;
    middleName: string;
    lastName: string;
    phone: string;
    jobTitle: string;
  } | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  const degradation = evaluateAdminDataDegradation(
    query.isError ? query.error : undefined,
    Boolean(query.data),
  );
  const data = degradation.mode === 'hidden' ? undefined : query.data;
  const profile = data?.profile;
  const error = query.isError && !data ? describeAdminError(query.error) : undefined;
  const refresh = () => void query.refetch();

  const values = draft ?? {
    firstName: profile?.firstName ?? '',
    middleName: profile?.middleName ?? '',
    lastName: profile?.lastName ?? '',
    phone: profile?.phone ?? '',
    jobTitle: profile?.jobTitle ?? '',
  };
  const setField = (key: keyof typeof values, value: string) => {
    setDraft({ ...values, [key]: value });
    setSaved(false);
  };
  const submit = () => {
    const parsed = ProfileFormSchema.safeParse(values);
    if (!parsed.success) {
      setErrors({
        firstName: firstError(parsed.error, 'firstName') ?? '',
        phone: firstError(parsed.error, 'phone') ?? '',
      });
      document.getElementById(
        parsed.error.issues[0]?.path[0] === 'phone' ? 'profile-phone' : 'profile-first-name',
      )?.focus();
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
          setSaved(true);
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
            <Button className="mt-4" variant="outline" onClick={refresh}>
              Retry
            </Button>
          ) : null}
        </AdminCard>
      ) : null}
      {profile ? (
        <AdminSection title="Details">
          <AdminCard title="Personal details" description={profile.email}>
            <form
              noValidate
              className="grid gap-4 sm:grid-cols-3"
              onSubmit={(event) => {
                event.preventDefault();
                submit();
              }}
            >
              <div className="grid gap-2">
                <Label htmlFor="profile-first-name">First name</Label>
                <Input
                  id="profile-first-name"
                  autoComplete="given-name"
                  disabled={!canEdit}
                  aria-invalid={Boolean(errors.firstName)}
                  aria-describedby={errors.firstName ? 'profile-first-name-error' : undefined}
                  value={values.firstName}
                  onChange={(event) => setField('firstName', event.target.value)}
                />
                {errors.firstName ? (
                  <p id="profile-first-name-error" className="text-sm text-destructive">
                    {errors.firstName}
                  </p>
                ) : null}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="profile-middle-name">Middle name</Label>
                <Input
                  id="profile-middle-name"
                  autoComplete="additional-name"
                  disabled={!canEdit}
                  value={values.middleName}
                  onChange={(event) => setField('middleName', event.target.value)}
                />
                <FieldDescription>Optional</FieldDescription>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="profile-last-name">Last name</Label>
                <Input
                  id="profile-last-name"
                  autoComplete="family-name"
                  disabled={!canEdit}
                  value={values.lastName}
                  onChange={(event) => setField('lastName', event.target.value)}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="profile-phone">Phone</Label>
                <Input
                  id="profile-phone"
                  autoComplete="tel"
                  inputMode="tel"
                  disabled={!canEdit}
                  aria-invalid={Boolean(errors.phone)}
                  aria-describedby={errors.phone ? 'profile-phone-error' : 'profile-phone-hint'}
                  placeholder="+251 91 122 3344"
                  value={values.phone}
                  onChange={(event) => setField('phone', event.target.value)}
                />
                {errors.phone ? (
                  <p id="profile-phone-error" className="text-sm text-destructive">
                    {errors.phone}
                  </p>
                ) : (
                  <FieldDescription id="profile-phone-hint">
                    Ethiopian mobile; stored in international format.
                  </FieldDescription>
                )}
              </div>
              <div className="grid gap-2">
                <Label htmlFor="profile-job-title">Job title</Label>
                <Input
                  id="profile-job-title"
                  disabled={!canEdit}
                  placeholder="Support specialist"
                  value={values.jobTitle}
                  onChange={(event) => setField('jobTitle', event.target.value)}
                />
                <FieldDescription>Optional</FieldDescription>
              </div>
              {canEdit ? (
                <div className="flex items-end gap-2 sm:col-span-3">
                  <Button disabled={mutation.isPending} type="submit">
                    {mutation.isPending ? 'Saving…' : 'Save profile'}
                  </Button>
                  {saved ? (
                    <p className="text-sm text-muted-foreground" role="status">
                      Profile saved.
                    </p>
                  ) : null}
                  {mutation.isError ? (
                    <p className="text-sm text-destructive" role="alert">
                      {describeAdminError(mutation.error).title}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </form>
          </AdminCard>
          <AdminCard title="Account access" description="Roles and activity shown for reference.">
            <dl className="grid gap-4 sm:grid-cols-2">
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
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Account reference</dt>
                <dd className="mt-1 break-all font-mono text-sm">{profile.accountId}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Profile updated</dt>
                <dd className="mt-1 text-sm">
                  {profile.updatedAt ? (
                    <ActivityTimestamp value={profile.updatedAt} />
                  ) : (
                    'Not set up yet'
                  )}
                </dd>
              </div>
            </dl>
          </AdminCard>
        </AdminSection>
      ) : null}
    </AdminPage>
  );
}
