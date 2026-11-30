/**
 * Defines the guarded `settings` admin route module.
 *
 * @remarks
 * Personal account and security settings. Password and MFA controls land in
 * later security increments; this surface reports truthful status rather than
 * presenting inert controls.
 */

import type { Route } from './+types/settings';

import { Link } from 'react-router';
import { Badge, Button, Skeleton } from '@spareparts/ui';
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
import { PROFILE_VIEW_PERMISSION, useAdminProfileQuery } from '../lib/profile';
import { ActivityTimestamp } from '@spareparts/ui';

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
            <Button className="mt-4" variant="outline" onClick={refresh}>
              Retry
            </Button>
          ) : null}
        </AdminCard>
      ) : null}
      {profile ? (
        <AdminSection title="Account">
          <AdminCard title="Account" description={profile.email}>
            <dl className="grid gap-4 sm:grid-cols-2">
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Name</dt>
                <dd className="mt-1 text-sm">{profile.displayName}</dd>
              </div>
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">Phone</dt>
                <dd className="mt-1 text-sm">{profile.phone ?? 'Not set'}</dd>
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
            </dl>
            <div className="mt-6">
              <Button variant="outline" asChild>
                <Link to="/profile">Edit personal details</Link>
              </Button>
            </div>
          </AdminCard>
        </AdminSection>
      ) : null}
      {profile ? (
        <AdminSection title="Security">
          <AdminCard
            title="Sign-in and security"
            description="Password, session, and multi-factor settings."
          >
            <ul className="grid gap-3">
              <li className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">Password</span>
                <Badge variant="neutral">Managed by policy</Badge>
              </li>
              <li className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">Multi-factor authentication</span>
                <Badge variant="neutral">Not enabled</Badge>
              </li>
              <li className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">Active sessions</span>
                <span className="text-sm text-muted-foreground">
                  Sign out from the account menu to end this session
                </span>
              </li>
            </ul>
          </AdminCard>
        </AdminSection>
      ) : null}
    </AdminPage>
  );
}
