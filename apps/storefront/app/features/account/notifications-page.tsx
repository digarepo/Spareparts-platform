import { Link } from 'react-router';

import { useCustomer } from '../../lib/auth/customer-context';
import { DegradedBanner } from '../../shared/components/degraded-banner';
import { ROUTES } from '../../shell/nav';

/**
 * Notification history (STOREUI12-103).
 *
 * @remarks
 * - **Scope:** customer account surface.
 * - **Authority:** notification delivery — this page is view-only and
 *   never treats notifications as business state.
 * - **Invariants:** the notifications API does not exist yet; the page
 *   renders an explicit empty state rather than fabricating entries.
 *   Authenticated-only — guests get a sign-in prompt.
 */
export function NotificationsPage() {
  const { isAuthenticated } = useCustomer();

  if (!isAuthenticated) {
    return (
      <div className="mx-auto flex max-w-sm flex-col gap-3 py-16 text-center">
        <h1 className="text-xl font-semibold text-foreground">
          Sign in to see notifications
        </h1>
        <p className="text-sm text-muted-foreground">
          Order updates and notices are tied to your account.
        </p>
        <Link
          to={ROUTES.account}
          className="mx-auto mt-2 inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground"
        >
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-2xl flex-col gap-4">
      <h1 className="text-xl font-semibold tracking-tight text-foreground">
        Notifications
      </h1>
      <DegradedBanner message="Notifications aren't delivered yet — order status is always available on your orders page." />
      <p className="rounded-lg border border-dashed border-border px-6 py-10 text-center text-sm text-muted-foreground">
        No notifications yet. When order updates arrive, they'll appear here
        with the event that triggered them.
      </p>
    </div>
  );
}
