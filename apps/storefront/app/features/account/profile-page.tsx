import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';

import { Button } from '@spareparts/ui/components/ui/button';

import { useCustomer } from '../../lib/auth/customer-context';
import { fetchCustomerProfile } from '../../lib/customer/customer-client';
import { queryKeys } from '../../lib/query';
import { AppErrorState } from '../../shared/components/app-error-state';
import { ROUTES } from '../../shell/nav';
import { AccountAccessState } from './components/account-access-state';
import { CustomerProfileForm } from './components/customer-profile-form';

/** Customer profile self-service surface for checkout contact preferences. */
export function ProfilePage() {
  const { status, isAuthenticated, session } = useCustomer();
  const accountId = session?.accountId ?? 'me';
  const query = useQuery({
    queryKey: queryKeys.customerProfile(accountId),
    enabled: isAuthenticated,
    queryFn: ({ signal }) => fetchCustomerProfile(signal),
  });

  if (!isAuthenticated) {
    return (
      <AccountAccessState
        status={status}
        next={ROUTES.profile}
        title="Sign in to manage your profile"
        body="Profile details are tied to your customer account."
      />
    );
  }

  if (query.isError) {
    return (
      <AppErrorState
        error={query.error}
        title="Profile unavailable"
        onRetry={() => void query.refetch()}
      />
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-4">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-foreground">Profile</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Manage the contact details that can prefill checkout. Your email remains your sign-in
          identifier and is not edited here.
        </p>
      </div>

      {query.isPending ? (
        <p className="text-sm text-muted-foreground">Loading profile...</p>
      ) : (
        <CustomerProfileForm accountId={accountId} profile={query.data?.profile ?? null} />
      )}

      <Button asChild variant="outline" className="w-fit min-h-11 sm:min-h-10">
        <Link to={ROUTES.account}>Back to account</Link>
      </Button>
    </div>
  );
}
