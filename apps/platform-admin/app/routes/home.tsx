import { ClipboardCheck, LayoutDashboard, ShieldCheck } from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';

import type { Route } from './+types/home';
import { AdminCard, AdminPage, AdminPageHeader, AdminSection } from '../components/page';
import { AdminRouteErrorBoundary } from '../components/states';

/**
 * Provides document metadata for the temporary admin workspace placeholder.
 *
 * @param _ - React Router metadata arguments, currently unused by this static route.
 * @returns The title and description metadata for the route.
 */
export function meta(_: Route.MetaArgs) {
  return [
    { title: 'Platform Administration' },
    {
      name: 'description',
      content: 'Platform administration workspace for governed operations and auditability.',
    },
  ];
}

/**
 * Renders the temporary platform-administration workspace placeholder.
 *
 * @returns A static admin page that demonstrates the shared visual primitives without
 * implying live operational status.
 */
export default function Home() {
  return (
    <AdminPage>
      <AdminPageHeader
        eyebrow="Platform administration"
        title="Operational control plane"
        description="A focused administrative workspace for platform governance, observability, and auditability. Live operational data will appear only after access, contracts, and backend routes are connected."
        metadata={
          <>
            <Badge variant="secondary">SPA foundation</Badge>
            <Badge variant="secondary">No live data shown</Badge>
          </>
        }
      />

      <AdminSection
        title="Workspace principles"
        description="The shared visual system is intentionally quiet, precise, and mobile-first so operational information remains legible under pressure."
        contentClassName="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3"
      >
        <AdminCard
          icon={<ShieldCheck className="size-5" />}
          title="Safety before convenience"
          description="Authentication, authorization, and data uncertainty fail closed. Privileged information is hidden rather than guessed or silently substituted."
        />
        <AdminCard
          icon={<ClipboardCheck className="size-5" />}
          title="Attribution by default"
          description="Governance workflows are shaped around actor identity, intent, outcome, timestamps, and traceable audit references."
        />
        <AdminCard
          icon={<LayoutDashboard className="size-5" />}
          title="Operational clarity"
          description="Responsive spacing, clear hierarchy, and explicit degraded states keep dense administrative work readable across screen sizes."
        />
      </AdminSection>

      <AdminSection title="Current workspace">
        <AdminCard
          tone="muted"
          title="Application shell in progress"
          description="Navigation, route guards, breadcrumbs, operational tables, and live platform routes will compose these shared primitives as each reviewed step is completed."
          footer="This placeholder does not represent live platform health or operational status."
        />
      </AdminSection>
    </AdminPage>
  );
}

/**
 * Renders the safe error boundary for the admin workspace placeholder route.
 *
 * @param props - React Router error-boundary props.
 * @param props.error - The route error intercepted by React Router.
 * @returns The normalized administrative error state for route failures.
 */
export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  return <AdminRouteErrorBoundary error={error} />;
}
