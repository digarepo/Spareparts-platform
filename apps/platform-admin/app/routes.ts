import { type RouteConfig, index, layout, route } from '@react-router/dev/routes';

/**
 * Platform-admin route configuration backed by the authoritative route inventory.
 *
 * @remarks
 * Every inventory and unknown application path renders inside the guarded layout. Leaf route
 * modules remain thin placeholders until their dedicated feature implementation tasks.
 */
export default [
  route('sign-in', 'routes/sign-in.tsx'),
  route('invite/accept', 'routes/invite-accept.tsx'),
  layout('routes/admin-guarded-layout.tsx', [
    index('routes/home.tsx'),
    route('dashboard', 'routes/dashboard.tsx'),
    route('tenants', 'routes/tenants.tsx'),
    route('tenants/:tenantId', 'routes/tenant-detail.tsx'),
    route('staff', 'routes/staff.tsx'),
    route('staff/:staffId', 'routes/staff-detail.tsx'),
    route('roles', 'routes/roles.tsx'),
    route('policies', 'routes/policies.tsx'),
    route('search-governance', 'routes/search-governance.tsx'),
    route('fitment', 'routes/fitment.tsx'),
    route('categories', 'routes/categories.tsx'),
    route('payments', 'routes/payments.tsx'),
    route('audit', 'routes/audit.tsx'),
    route('audit/:eventId', 'routes/audit-detail.tsx'),
    route('system/health', 'routes/system-health.tsx'),
    route('profile', 'routes/profile.tsx'),
    route('settings', 'routes/settings.tsx'),
    route('*', 'routes/not-found.tsx'),
  ]),
] satisfies RouteConfig;
