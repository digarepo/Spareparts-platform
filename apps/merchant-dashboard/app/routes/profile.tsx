/** Personal profile route: self-service staff member identity for tenant users. */

import { useEffect, useState, type FormEvent } from 'react';
import type { Route } from './+types/profile';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Input } from '@spareparts/ui/components/ui/input';
import { Field, FieldGroup, FieldLabel } from '@spareparts/ui/components/ui/field';

import { MerchantButton } from '../components/page/merchant-button';
import {
  DetailItem,
  MerchantLastRefreshed,
  MerchantPage,
  MerchantPageHeader,
  MerchantSection,
} from '../components/page';
import { useMerchantAuth } from '../lib/auth';
import { describeAdminError } from '../lib/errors/error-view';
import { formatDateTime } from '../lib/format';
import { useMerchantProfileQuery, useMerchantUpdateProfileMutation } from '../lib/settings';
import { toast } from 'sonner';

export function meta(_: Route.MetaArgs) {
  return [
    { title: 'Profile · Spareparts merchant' },
    { name: 'description', content: 'Your personal staff profile.' },
  ];
}

type FormState = {
  firstName: string;
  middleName: string;
  lastName: string;
  phone: string;
  jobTitle: string;
};

export default function ProfileRoute() {
  const { state } = useMerchantAuth();
  const query = useMerchantProfileQuery();
  const mutation = useMerchantUpdateProfileMutation();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<FormState>({
    firstName: '',
    middleName: '',
    lastName: '',
    phone: '',
    jobTitle: '',
  });

  const profile = query.data?.profile;

  useEffect(() => {
    if (profile && editing) {
      setForm({
        firstName: profile.firstName ?? '',
        middleName: profile.middleName ?? '',
        lastName: profile.lastName ?? '',
        phone: profile.phone ?? '',
        jobTitle: profile.jobTitle ?? '',
      });
    }
  }, [profile, editing]);

  if (state.status !== 'authenticated') return null;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (mutation.isPending) return;
    try {
      await mutation.mutateAsync({
        firstName: form.firstName.trim() || undefined,
        middleName: form.middleName.trim() || undefined,
        lastName: form.lastName.trim() || undefined,
        phone: form.phone.trim() || null,
        jobTitle: form.jobTitle.trim() || undefined,
      });
      toast.success('Profile updated');
      setEditing(false);
    } catch (error) {
      const view = describeAdminError(error);
      toast.error(view.description);
    }
  }

  return (
    <MerchantPage>
      <MerchantPageHeader
        title="Profile"
        description="Your personal staff identity. Email is your sign-in identifier and cannot be changed here."
        metadata={<MerchantLastRefreshed refreshedAt={query.dataUpdatedAt || undefined} />}
      />

      {query.isError ? (
        <MerchantSection
          title="Profile unavailable"
          description={describeAdminError(query.error).description}
        >
          <p className="text-xs text-muted-foreground">
            Your profile could not be loaded. Refresh to try again.
          </p>
        </MerchantSection>
      ) : null}

      {profile ? (
        <>
          <MerchantSection
            title="Personal details"
            description="Your name and contact details as they appear to other staff members."
            actions={
              editing ? undefined : (
                <MerchantButton type="button" variant="outline" onClick={() => setEditing(true)}>
                  Edit profile
                </MerchantButton>
              )
            }
          >
            {editing ? (
              <form className="grid gap-4 sm:grid-cols-2" noValidate onSubmit={onSubmit}>
                <FieldGroup className="col-span-full grid gap-4 sm:grid-cols-2">
                  <Field>
                    <FieldLabel htmlFor="profile-first-name">First name</FieldLabel>
                    <Input
                      autoComplete="given-name"
                      id="profile-first-name"
                      onChange={(event) =>
                        setForm((previous) => ({ ...previous, firstName: event.target.value }))
                      }
                      value={form.firstName}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="profile-middle-name">Middle name</FieldLabel>
                    <Input
                      autoComplete="additional-name"
                      id="profile-middle-name"
                      onChange={(event) =>
                        setForm((previous) => ({ ...previous, middleName: event.target.value }))
                      }
                      value={form.middleName}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="profile-last-name">Last name</FieldLabel>
                    <Input
                      autoComplete="family-name"
                      id="profile-last-name"
                      onChange={(event) =>
                        setForm((previous) => ({ ...previous, lastName: event.target.value }))
                      }
                      value={form.lastName}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="profile-phone">Phone</FieldLabel>
                    <Input
                      autoComplete="tel"
                      id="profile-phone"
                      inputMode="tel"
                      onChange={(event) =>
                        setForm((previous) => ({ ...previous, phone: event.target.value }))
                      }
                      placeholder="0911 234 567"
                      value={form.phone}
                    />
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="profile-job-title">Job title</FieldLabel>
                    <Input
                      autoComplete="organization-title"
                      id="profile-job-title"
                      onChange={(event) =>
                        setForm((previous) => ({ ...previous, jobTitle: event.target.value }))
                      }
                      placeholder="Store manager"
                      value={form.jobTitle}
                    />
                  </Field>
                  <div className="flex flex-col gap-2 sm:col-span-2 sm:flex-row">
                    <MerchantButton disabled={mutation.isPending} type="submit">
                      {mutation.isPending ? 'Saving…' : 'Save changes'}
                    </MerchantButton>
                    <MerchantButton
                      disabled={mutation.isPending}
                      onClick={() => setEditing(false)}
                      type="button"
                      variant="outline"
                    >
                      Cancel
                    </MerchantButton>
                  </div>
                </FieldGroup>
              </form>
            ) : (
              <dl className="grid gap-4 sm:grid-cols-2">
                <DetailItem label="Display name" value={profile.displayName} />
                <DetailItem label="Email" value={profile.email} />
                <DetailItem label="Phone" value={profile.phone ?? 'Not set'} />
                <DetailItem label="Job title" value={profile.jobTitle ?? 'Not set'} />
              </dl>
            )}
          </MerchantSection>

          <MerchantSection
            title="Access"
            description="Your role assignments and sign-in activity. Roles are managed by your store administrator."
          >
            <div className="grid gap-4">
              <div className="flex flex-wrap gap-2">
                {profile.roles.map((role) => (
                  <Badge key={role.code} variant="neutral">
                    {role.name}
                  </Badge>
                ))}
              </div>
              <dl className="grid gap-4 sm:grid-cols-2">
                <DetailItem
                  label="Last sign in"
                  value={
                    profile.lastLoginAt
                      ? formatDateTime(profile.lastLoginAt)
                      : 'No recorded sign in'
                  }
                />
                <DetailItem
                  label="Profile updated"
                  value={profile.updatedAt ? formatDateTime(profile.updatedAt) : 'Never'}
                />
              </dl>
            </div>
          </MerchantSection>
        </>
      ) : null}
    </MerchantPage>
  );
}
