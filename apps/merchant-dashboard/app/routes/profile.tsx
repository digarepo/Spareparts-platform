/** Personal profile route: self-service staff member identity for tenant users. */

import { useEffect, useState, type FormEvent } from 'react';
import type { Route } from './+types/profile';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { Input } from '@spareparts/ui/components/ui/input';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@spareparts/ui/components/ui/field';
import { Pencil } from 'lucide-react';

import { MerchantButton } from '../components/page/merchant-button';
import {
  DetailItem,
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
    { title: 'Profile · LeMekina merchant' },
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

function profileInitials(displayName: string, email: string): string {
  const words = displayName.trim().split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0]!.charAt(0) + words[1]!.charAt(0)).toUpperCase();
  }
  if (words.length === 1 && words[0]!.length >= 2) {
    return words[0]!.slice(0, 2).toUpperCase();
  }
  // Names are optional on the account; the authorized sign-in email is the
  // honest fallback identity rather than a fabricated placeholder.
  return email.trim().charAt(0).toUpperCase() || '?';
}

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
        title="Your account"
      />

      {query.isPending && !profile ? (
        <div className="rounded-xl border bg-card p-6 text-xs text-muted-foreground" role="status">
          Loading your profile.
        </div>
      ) : null}

      {query.isError && !profile ? (
        <div className="rounded-xl border bg-card p-6" role="alert">
          <p className="text-sm font-medium">Your profile is unavailable</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {describeAdminError(query.error).description}
          </p>
          <button
            type="button"
            onClick={() => void query.refetch()}
            className="mt-4 min-h-11 rounded-lg border border-border px-4 text-sm font-medium outline-none focus-visible:ring-1 focus-visible:ring-ring active:opacity-70"
          >
            Try again
          </button>
        </div>
      ) : null}

      {profile ? (
        <>
          <section aria-label="Your identity" className="rounded-xl border border-border bg-card">
            <div className="flex items-center gap-4 px-4 py-4 sm:px-6">
              <span
                aria-hidden="true"
                className="flex size-14 flex-none items-center justify-center rounded-full bg-primary text-lg font-semibold text-primary-foreground"
              >
                {profileInitials(profile.displayName, profile.email)}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-base font-semibold">{profile.displayName}</p>
                {profile.jobTitle ? (
                  <p className="truncate text-sm text-muted-foreground">{profile.jobTitle}</p>
                ) : null}
              </div>
              {editing ? undefined : (
                <MerchantButton
                  type="button"
                  variant="outline"
                  onClick={() => setEditing(true)}
                  className="flex-none"
                >
                  <Pencil aria-hidden="true" className="size-3.5" />
                  Edit profile
                </MerchantButton>
              )}
            </div>
            {editing ? (
              <form
                className="grid gap-4 border-t border-border px-4 py-4 sm:px-6"
                noValidate
                onSubmit={onSubmit}
              >
                <FieldGroup className="grid gap-4 sm:grid-cols-2">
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
                </FieldGroup>
                <div className="flex flex-col gap-2 sm:flex-row">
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
              </form>
            ) : null}
          </section>

          <MerchantSection title="Contact details">
            <div className="rounded-xl border bg-card p-4 sm:p-5">
              <dl className="grid gap-4">
                <DetailItem
                  label="Email"
                  value={
                    <span>
                      {profile.email}
                      <FieldDescription className="mt-1">
                        Your sign-in identifier. It cannot be changed here.
                      </FieldDescription>
                    </span>
                  }
                />
                <DetailItem label="Phone" value={profile.phone ?? 'No phone number yet'} />
              </dl>
            </div>
          </MerchantSection>

          <MerchantSection title="Role and access">
            <div className="rounded-xl border bg-card p-4 sm:p-5">
              <div className="flex flex-wrap gap-2">
                {profile.roles.map((role) => (
                  <Badge key={role.code} variant="neutral">
                    {role.name}
                  </Badge>
                ))}
              </div>
              <FieldDescription className="mt-3">
                Roles are managed by your store administrator.
              </FieldDescription>
            </div>
          </MerchantSection>

          <MerchantSection title="Security">
            <div className="rounded-xl border bg-card p-4 sm:p-5">
              <dl className="grid gap-4">
                <DetailItem
                  label="Most recent sign in"
                  value={
                    profile.lastLoginAt
                      ? formatDateTime(profile.lastLoginAt)
                      : 'No recorded sign in'
                  }
                />
              </dl>
            </div>
          </MerchantSection>
        </>
      ) : null}
    </MerchantPage>
  );
}
