/**
 * Defines the guarded `settings` admin route module.
 *
 * @remarks
 * Personal account and security settings. Password changes are live;
 * multi-factor enrollment and session management land in later security
 * increments and are shown with truthful status, not inert controls.
 */

import type { Route } from './+types/settings';

import { Link } from 'react-router';
import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';
import { Badge } from '@spareparts/ui/components/ui/badge';
import { Skeleton } from '@spareparts/ui/components/ui/skeleton';
import {
  AdminCard,
  AdminLastRefreshed,
  AdminPage,
  AdminPageHeader,
  AdminSection,
  AdminButton,
} from '../components/page';
import { AdminDataDegradedBanner } from '../components/states/admin-data-degraded-banner';
import { ChangePasswordForm } from '../components/states/change-password-form';
import { MfaSettings } from '../components/states/mfa-settings';
import { usePlatformAuth } from '../lib/auth/platform-auth-context';
import { evaluateAdminDataDegradation } from '../lib/errors/degraded-data';
import { describeAdminError } from '../lib/errors/error-view';
import { formatPhone } from '../lib/format';
import { getAdminRouteMeta } from '../lib/navigation';
import { PROFILE_VIEW_PERMISSION, useAdminProfileQuery } from '../lib/profile';

export function meta(_: Route.MetaArgs) {
  return getAdminRouteMeta('settings');
}

export default function SettingsRoute() {
  const { state } = usePlatformAuth();
  const canView =
    state.status === 'authenticated' && state.user.permissions.includes(PROFILE_VIEW_PERMISSION);
  const query = useAdminProfileQuery(canView);
  const degradation = evaluateAdminDataDegradation(
    query.isError ? query.error : undefined,
    Boolean(query.data),
  );
  const profile = degradation.mode === 'hidden' ? undefined : query.data?.profile;
  const error = query.isError && !query.data ? describeAdminError(query.error) : undefined;
  const refresh = () => void query.refetch();

  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Platform administration"
        title="Settings"
        description="Your account and security settings."
        metadata={profile ? <AdminLastRefreshed refreshedAt={query.dataUpdatedAt} /> : undefined}
      />
      {degradation.mode === 'stale' ? (
        <AdminDataDegradedBanner
          degradation={degradation}
          dataUpdatedAt={query.dataUpdatedAt}
          onRetry={refresh}
        />
      ) : null}
      {query.isPending && !profile ? (
        <div role="status" aria-label="Loading settings">
          <Skeleton className="h-56" />
          <span className="sr-only">Loading settings</span>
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
        <>
          <AdminSection title="Account" description="Your identity on the platform.">
            <AdminCard
              title="Account details"
              action={
                <AdminButton variant="outline" asChild>
                  <Link to="/profile">Edit profile</Link>
                </AdminButton>
              }
            >
              <dl className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
                <div className="min-w-0">
                  <dt className="text-xs text-muted-foreground">Name</dt>
                  <dd className="mt-1 text-sm">{profile.displayName}</dd>
                </div>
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
                  <dt className="text-xs text-muted-foreground">Job title</dt>
                  <dd className="mt-1 text-sm">
                    {profile.jobTitle ?? <span className="text-muted-foreground">Not set</span>}
                  </dd>
                </div>
              </dl>
            </AdminCard>
          </AdminSection>
          <AdminSection title="Security" description="Protect access to your account.">
            <div className="grid gap-4 lg:grid-cols-2">
              <AdminCard
                title="Password"
                description="Changing your password signs out every session on this account."
              >
                <ChangePasswordForm />
              </AdminCard>
              <div className="grid gap-4 content-start">
                <AdminCard
                  title="Multi-factor authentication"
                  description="An additional verification step at sign-in."
                >
                  <MfaSettings mfa={profile.mfa} />
                </AdminCard>
                <AdminCard title="Sessions" description="Where your account is signed in.">
                  <dl className="grid gap-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <dt className="text-sm">This session</dt>
                      <dd className="text-sm text-muted-foreground">Current device</dd>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <dt className="text-sm">Last sign-in</dt>
                      <dd className="text-sm">
                        {profile.lastLoginAt ? (
                          <ActivityTimestamp value={profile.lastLoginAt} />
                        ) : (
                          'Not recorded'
                        )}
                      </dd>
                    </div>
                  </dl>
                  <p className="mt-4 text-xs text-muted-foreground">
                    Sign out from the account menu to end this session. An administrator can revoke
                    all sessions from the staff directory.
                  </p>
                </AdminCard>
              </div>
            </div>
          </AdminSection>
        </>
      ) : null}
    </AdminPage>
  );
}
