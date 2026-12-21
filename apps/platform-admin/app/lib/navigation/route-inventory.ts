/**
 * Defines the authoritative platform-admin route inventory and navigation information architecture.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** Phase 10 route inventory task ADMINUI10-020
 * - **Invariants:** navigation is fail-closed, detail routes are not navigation items, and no route or feature grants access by implication or wildcard matching.
 */

import type { AdminAccessRequirement } from '../auth/route-access';
import { can } from '../auth/permissions';
import type { AdminResource } from '../auth/permissions';

/**
 * Identifies a navigation section in the platform-admin information architecture.
 */
export type AdminNavigationSectionId =
  | 'overview'
  | 'governance'
  | 'observability'
  | 'security-access';

/**
 * Describes a navigation section and its stable presentation order.
 *
 * @remarks
 * The `id` is stable for code references while `label` is user-facing copy.
 */
export interface AdminNavigationSection {
  readonly id: AdminNavigationSectionId;
  readonly label: string;
  readonly order: number;
}

/**
 * Classifies the operational risk and purpose of a route feature.
 */
export type AdminRouteFeatureKind =
  | 'read'
  | 'restricted-read'
  | 'observability'
  | 'governance-action'
  | 'high-risk-action';

/**
 * Describes a feature exposed by an administrative route.
 *
 * @remarks
 * Feature entries describe intended capability inventory only. Runtime action access
 * still requires explicit backend-provided permission evaluation.
 */
export interface AdminRouteFeature {
  readonly id: string;
  readonly label: string;
  readonly kind: AdminRouteFeatureKind;
}

/**
 * Describes a routable platform-admin page.
 *
 * @remarks
 * `navigation` controls sidebar visibility only. Non-navigation pages, such as detail
 * routes, remain protected by the same explicit resource requirement.
 */
export interface AdminPageRouteDefinition {
  readonly kind: 'page';
  readonly id: string;
  readonly path: string;
  readonly title: string;
  readonly description: string;
  readonly section: AdminNavigationSectionId;
  readonly resource: AdminResource;
  readonly access: AdminAccessRequirement;
  readonly navigation: boolean;
  /** Stable parent page used to construct hierarchical breadcrumbs for detail routes. */
  readonly breadcrumbParentId?: string;
  readonly features: readonly AdminRouteFeature[];
}

/**
 * Describes the root redirect into the default administrative landing route.
 */
export interface AdminRedirectRouteDefinition {
  readonly kind: 'redirect';
  readonly id: 'home-redirect';
  readonly path: '/';
  readonly title: 'Home';
  readonly redirectTo: '/dashboard';
  readonly navigation: false;
  readonly features: readonly [];
}

/**
 * Represents any entry in the authoritative platform-admin route inventory.
 */
export type AdminRouteDefinition = AdminPageRouteDefinition | AdminRedirectRouteDefinition;

/**
 * Represents a navigation section after fail-closed permission filtering.
 */
export interface AdminNavigationSectionWithItems extends AdminNavigationSection {
  readonly items: readonly AdminPageRouteDefinition[];
}

/**
 * Describes one presentation-ready item in an administrative breadcrumb hierarchy.
 *
 * @remarks
 * `href` is absent for the current page and for dynamic inventory paths that do not yet
 * have a concrete, validated record context.
 */
export interface AdminBreadcrumbItem {
  readonly id: string;
  readonly title: string;
  readonly path: string;
  readonly href?: string;
  readonly current: boolean;
}

/**
 * Ordered navigation section definitions for the platform-admin information architecture.
 */
export const ADMIN_NAVIGATION_SECTIONS: readonly AdminNavigationSection[] = [
  { id: 'overview', label: 'Overview', order: 10 },
  { id: 'governance', label: 'Governance', order: 20 },
  { id: 'observability', label: 'Observability', order: 30 },
  { id: 'security-access', label: 'Security & Access', order: 40 },
] as const;

/**
 * Authoritative ordered inventory of platform-admin routes.
 *
 * @remarks
 * The `/` entry is a redirect only. Every page entry declares the exact resource whose
 * `view` permission is required before navigation or route rendering may expose it.
 */
export const ADMIN_ROUTES: readonly AdminRouteDefinition[] = [
  {
    kind: 'redirect',
    id: 'home-redirect',
    path: '/',
    title: 'Home',
    redirectTo: '/dashboard',
    navigation: false,
    features: [],
  },
  {
    kind: 'page',
    id: 'dashboard',
    path: '/dashboard',
    title: 'Dashboard',
    description: 'Platform operational overview and aggregated health posture.',
    section: 'overview',
    resource: 'dashboard',
    access: { action: 'view', resource: 'dashboard' },
    navigation: true,
    features: [
      { id: 'platform-health-summary', label: 'Platform health summary', kind: 'observability' },
      { id: 'tenant-status-counts', label: 'Tenant status counts', kind: 'observability' },
      {
        id: 'degraded-dependency-summary',
        label: 'Degraded dependency summary',
        kind: 'observability',
      },
      {
        id: 'payments-reliability-summary',
        label: 'Payments reliability summary',
        kind: 'observability',
      },
      { id: 'search-health-summary', label: 'Search health summary', kind: 'observability' },
    ],
  },
  {
    kind: 'page',
    id: 'tenants',
    path: '/tenants',
    title: 'Tenants',
    description: 'Platform tenant directory and status overview.',
    section: 'governance',
    resource: 'tenants',
    access: { action: 'view', resource: 'tenants' },
    navigation: true,
    features: [
      { id: 'tenant-directory', label: 'Tenant directory', kind: 'read' },
      { id: 'tenant-status-filters', label: 'Tenant status filters', kind: 'read' },
    ],
  },
  {
    kind: 'page',
    id: 'tenant-detail',
    path: '/tenants/:tenantId',
    title: 'Tenant detail',
    description: 'Tenant governance posture, flags, actions, and history.',
    section: 'governance',
    resource: 'tenants',
    access: { action: 'view', resource: 'tenants' },
    navigation: false,
    breadcrumbParentId: 'tenants',
    features: [
      { id: 'tenant-profile', label: 'Tenant profile', kind: 'read' },
      {
        id: 'suspend-reinstate-tenant',
        label: 'Suspend or reinstate tenant',
        kind: 'high-risk-action',
      },
      {
        id: 'tenant-governance-flags',
        label: 'Tenant governance flags',
        kind: 'governance-action',
      },
      { id: 'tenant-governance-history', label: 'Tenant governance history', kind: 'read' },
    ],
  },
  {
    kind: 'page',
    id: 'policies',
    path: '/policies',
    title: 'Policies',
    description: 'Platform policy configuration, history, and differences.',
    section: 'governance',
    resource: 'policies',
    access: { action: 'view', resource: 'policies' },
    navigation: true,
    features: [
      { id: 'current-policies', label: 'Current policies', kind: 'read' },
      { id: 'policy-history', label: 'Policy history', kind: 'read' },
      { id: 'policy-diff-view', label: 'Policy diff view', kind: 'read' },
    ],
  },
  {
    kind: 'page',
    id: 'search-governance',
    path: '/search-governance',
    title: 'Search governance',
    description: 'Search configuration governance and index health.',
    section: 'governance',
    resource: 'search-governance',
    access: { action: 'view', resource: 'search-governance' },
    navigation: true,
    features: [
      { id: 'search-health-summary', label: 'Search health summary', kind: 'observability' },
      {
        id: 'synonyms-and-weights',
        label: 'Synonyms and weights configuration',
        kind: 'governance-action',
      },
      { id: 'reindex-operation', label: 'Reindex operation', kind: 'high-risk-action' },
    ],
  },
  {
    kind: 'page',
    id: 'fitment',
    path: '/fitment',
    title: 'Vehicle reference',
    description: 'Shared vehicle definitions for fitment compatibility governance.',
    section: 'governance',
    resource: 'fitment-reference',
    access: { action: 'view', resource: 'fitment-reference' },
    navigation: true,
    features: [
      { id: 'vehicle-search', label: 'Vehicle definition search', kind: 'read' },
      { id: 'vehicle-create', label: 'Create vehicle definition', kind: 'governance-action' },
      { id: 'vehicle-refine', label: 'Refine vehicle definition', kind: 'governance-action' },
    ],
  },
  {
    kind: 'page',
    id: 'categories',
    path: '/categories',
    title: 'Shared categories',
    description: 'Shared hierarchical product category governance.',
    section: 'governance',
    resource: 'catalog-reference',
    access: { action: 'view', resource: 'catalog-reference' },
    navigation: true,
    features: [
      { id: 'category-tree', label: 'Shared category tree', kind: 'read' },
      { id: 'category-create', label: 'Create category', kind: 'governance-action' },
      { id: 'category-edit', label: 'Edit category', kind: 'governance-action' },
      { id: 'category-deactivate', label: 'Deactivate category', kind: 'high-risk-action' },
    ],
  },
  {
    kind: 'page',
    id: 'payments',
    path: '/payments',
    title: 'Payments',
    description: 'Privacy-safe platform payments observability.',
    section: 'observability',
    resource: 'payments',
    access: { action: 'view', resource: 'payments' },
    navigation: true,
    features: [
      {
        id: 'aggregate-payment-metrics',
        label: 'Aggregate payment metrics',
        kind: 'observability',
      },
      { id: 'recent-payment-events', label: 'Recent payment events', kind: 'restricted-read' },
      { id: 'payment-event-drilldown', label: 'Payment event drilldown', kind: 'restricted-read' },
    ],
  },
  {
    kind: 'page',
    id: 'audit',
    path: '/audit',
    title: 'Audit explorer',
    description: 'Immutable platform audit search, saved views, and export entry points.',
    section: 'observability',
    resource: 'audit',
    access: { action: 'view', resource: 'audit' },
    navigation: true,
    features: [
      { id: 'audit-search', label: 'Audit search', kind: 'read' },
      { id: 'audit-saved-views', label: 'Audit saved views', kind: 'read' },
      { id: 'audit-export', label: 'Audit export', kind: 'restricted-read' },
    ],
  },
  {
    kind: 'page',
    id: 'audit-detail',
    path: '/audit/:eventId',
    title: 'Audit detail',
    description: 'Detailed immutable audit event and correlation context.',
    section: 'observability',
    resource: 'audit',
    access: { action: 'view', resource: 'audit' },
    navigation: false,
    breadcrumbParentId: 'audit',
    features: [
      { id: 'audit-event-detail', label: 'Audit event detail', kind: 'read' },
      { id: 'audit-correlation-context', label: 'Audit correlation context', kind: 'read' },
    ],
  },
  {
    kind: 'page',
    id: 'system-health',
    path: '/system/health',
    title: 'System health',
    description: 'Read-only dependency health and operational posture.',
    section: 'observability',
    resource: 'system-health',
    access: { action: 'view', resource: 'system-health' },
    navigation: true,
    features: [
      { id: 'dependency-health', label: 'Dependency health', kind: 'observability' },
      { id: 'degraded-posture', label: 'Degraded posture', kind: 'observability' },
    ],
  },
  {
    kind: 'page',
    id: 'profile',
    path: '/profile',
    title: 'Your profile',
    description: 'Personal staff profile and account details.',
    section: 'security-access',
    resource: 'profile',
    access: { action: 'view', resource: 'profile' },
    navigation: false,
    features: [
      { id: 'profile-details', label: 'Profile details', kind: 'read' },
      { id: 'profile-edit', label: 'Edit profile', kind: 'governance-action' },
    ],
  },
  {
    kind: 'page',
    id: 'settings',
    path: '/settings',
    title: 'Settings',
    description: 'Personal account and security settings.',
    section: 'security-access',
    resource: 'profile',
    access: { action: 'view', resource: 'profile' },
    navigation: false,
    features: [
      { id: 'account-settings', label: 'Account settings', kind: 'read' },
      { id: 'security-settings', label: 'Security settings', kind: 'governance-action' },
    ],
  },
  {
    kind: 'page',
    id: 'staff',
    path: '/staff',
    title: 'Platform staff',
    description: 'Platform staff directory and access posture.',
    section: 'security-access',
    resource: 'staff',
    access: { action: 'view', resource: 'staff' },
    navigation: true,
    features: [
      { id: 'staff-directory', label: 'Staff directory', kind: 'read' },
      { id: 'invite-platform-staff', label: 'Invite platform staff', kind: 'governance-action' },
      { id: 'disable-platform-staff', label: 'Disable platform staff', kind: 'high-risk-action' },
      { id: 'revoke-staff-access', label: 'Revoke staff access', kind: 'high-risk-action' },
    ],
  },
  {
    kind: 'page',
    id: 'staff-detail',
    path: '/staff/:staffId',
    title: 'Staff detail',
    description: 'Platform staff roles, sessions, and account access controls.',
    section: 'security-access',
    resource: 'staff',
    access: { action: 'view', resource: 'staff' },
    navigation: false,
    breadcrumbParentId: 'staff',
    features: [
      { id: 'staff-access-posture', label: 'Staff access posture', kind: 'read' },
      { id: 'role-assignments', label: 'Role assignments', kind: 'governance-action' },
      { id: 'revoke-sessions', label: 'Revoke sessions', kind: 'high-risk-action' },
      { id: 'reset-mfa', label: 'Reset MFA', kind: 'high-risk-action' },
    ],
  },
  {
    kind: 'page',
    id: 'roles',
    path: '/roles',
    title: 'Roles & permissions',
    description: 'Platform role and permission reference.',
    section: 'security-access',
    resource: 'roles',
    access: { action: 'view', resource: 'roles' },
    navigation: true,
    features: [
      { id: 'roles-and-permissions-matrix', label: 'Roles and permissions matrix', kind: 'read' },
    ],
  },
] as const;

function normalizePathname(pathname: string): string {
  const withoutQuery = pathname.split(/[?#]/, 1)[0] || '/';
  const withLeadingSlash = withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`;
  return withLeadingSlash.length > 1 ? withLeadingSlash.replace(/\/+$/, '') : withLeadingSlash;
}

function matchesRoutePath(pattern: string, pathname: string): boolean {
  const patternSegments = pattern.split('/').filter(Boolean);
  const pathSegments = normalizePathname(pathname).split('/').filter(Boolean);

  if (pattern === '/') return pathSegments.length === 0;
  if (patternSegments.length !== pathSegments.length) return false;

  return patternSegments.every(
    (segment, index) => segment.startsWith(':') || segment === pathSegments[index],
  );
}

/**
 * Determines whether a route inventory entry represents a page rather than a redirect.
 *
 * @param route - Route inventory entry to inspect.
 * @returns `true` when the entry is a page route definition.
 */
export function isAdminPageRoute(route: AdminRouteDefinition): route is AdminPageRouteDefinition {
  return route.kind === 'page';
}

/**
 * Finds the authoritative route definition for a concrete browser pathname.
 *
 * @param pathname - Browser pathname, optionally including a query string or fragment.
 * @returns The matching route definition, or `undefined` when the path is outside the inventory.
 *
 * @remarks
 * Dynamic segments such as `:tenantId` match exactly one path segment. Query strings and
 * fragments are ignored, and trailing slashes are normalized.
 *
 * @example
 * ```ts
 * const route = findAdminRouteByPathname('/tenants/tenant_123?tab=access');
 * // route?.id === 'tenant-detail'
 * ```
 */
export function findAdminRouteByPathname(pathname: string): AdminRouteDefinition | undefined {
  return ADMIN_ROUTES.find((route) => matchesRoutePath(route.path, pathname));
}

/**
 * Finds a page route definition by its stable inventory identifier.
 *
 * @param routeId - Stable page-route identifier from the authoritative inventory.
 * @returns The matching page route definition, or `undefined` when the identifier is unknown.
 *
 * @example
 * ```ts
 * const route = getAdminPageRouteById('tenant-detail');
 * ```
 */
export function getAdminPageRouteById(
  routeId: AdminPageRouteDefinition['id'],
): AdminPageRouteDefinition | undefined {
  return ADMIN_ROUTES.find(
    (route): route is AdminPageRouteDefinition => isAdminPageRoute(route) && route.id === routeId,
  );
}

/**
 * Builds the ordered breadcrumb hierarchy for an inventory-backed page route.
 *
 * @param routeId - Stable page-route identifier from the authoritative inventory.
 * @returns Ordered breadcrumb items from the highest ancestor to the current page, or an
 * empty array when the route identifier is unknown.
 *
 * @remarks
 * The current item is never linked. Dynamic ancestor paths are intentionally not linked
 * because inventory metadata alone does not contain a safe concrete record label or href.
 * Cyclic parent references fail closed by terminating the chain rather than looping.
 *
 * @example
 * ```ts
 * const items = getAdminBreadcrumbsForRoute('tenant-detail');
 * // Tenants → Tenant detail
 * ```
 */
export function getAdminBreadcrumbsForRoute(
  routeId: AdminPageRouteDefinition['id'],
): AdminBreadcrumbItem[] {
  const route = getAdminPageRouteById(routeId);
  if (!route) return [];

  const chain: AdminPageRouteDefinition[] = [];
  const seen = new Set<string>();
  let current: AdminPageRouteDefinition | undefined = route;

  while (current && !seen.has(current.id)) {
    chain.unshift(current);
    seen.add(current.id);
    current = current.breadcrumbParentId
      ? getAdminPageRouteById(current.breadcrumbParentId)
      : undefined;
  }

  return chain.map((entry, index) => {
    const isCurrent = index === chain.length - 1;
    return {
      id: entry.id,
      title: entry.title,
      path: entry.path,
      href: isCurrent || entry.path.includes(':') ? undefined : entry.path,
      current: isCurrent,
    };
  });
}

/**
 * Returns navigation sections containing only routes visible to the supplied permissions.
 *
 * @param permissions - Exact backend-provided permission identifiers for the current user.
 * @returns Ordered navigation sections; empty sections are omitted.
 *
 * @remarks
 * Evaluation is fail-closed. Missing, undefined, or insufficient permissions produce no
 * navigation item, and detail routes are never returned as navigation entries.
 *
 * @example
 * ```ts
 * const sections = getAdminNavigationSections(['view:dashboard', 'view:tenants']);
 * ```
 */
export function getAdminNavigationSections(
  permissions: readonly string[] | ReadonlySet<string> | undefined,
): AdminNavigationSectionWithItems[] {
  return ADMIN_NAVIGATION_SECTIONS.map((section) => ({
    ...section,
    items: ADMIN_ROUTES.filter(
      (route): route is AdminPageRouteDefinition =>
        isAdminPageRoute(route) &&
        route.navigation &&
        route.section === section.id &&
        can(permissions, route.access.action, route.access.resource),
    ),
  })).filter((section) => section.items.length > 0);
}

/**
 * Returns the flattened ordered navigation items visible to the supplied permissions.
 *
 * @param permissions - Exact backend-provided permission identifiers for the current user.
 * @returns Ordered visible navigation page definitions.
 *
 * @example
 * ```ts
 * const items = getVisibleAdminNavigationItems(user.permissions);
 * ```
 */
export function getVisibleAdminNavigationItems(
  permissions: readonly string[] | ReadonlySet<string> | undefined,
): AdminPageRouteDefinition[] {
  return getAdminNavigationSections(permissions).flatMap((section) => section.items);
}
