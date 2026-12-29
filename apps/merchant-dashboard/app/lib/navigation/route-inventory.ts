/**
 * Defines the authoritative merchant-dashboard route inventory and navigation structure.
 *
 * @remarks
 * - **Scope:** tenant
 * - **Authority:** Phase 11 route inventory, adapted from the proven merchant-dashboard model
 * - **Invariants:** navigation is fail-closed, detail routes are not navigation items, and no route or feature grants access by implication or wildcard matching.
 */

import type { MerchantAccessRequirement } from '../auth/route-access';
import { can } from '../auth/permissions';
import type { MerchantResource } from '../auth/permissions';

export type MerchantNavigationSectionId = 'overview' | 'sell' | 'operations' | 'store';

export interface MerchantNavigationSection {
  readonly id: MerchantNavigationSectionId;
  readonly label: string;
  readonly order: number;
}

export type MerchantRouteFeatureKind =
  | 'read'
  | 'restricted-read'
  | 'observability'
  | 'governance-action'
  | 'high-risk-action';

export interface MerchantRouteFeature {
  readonly id: string;
  readonly label: string;
  readonly kind: MerchantRouteFeatureKind;
}

export interface MerchantPageRouteDefinition {
  readonly kind: 'page';
  readonly id: string;
  readonly path: string;
  readonly title: string;
  readonly description: string;
  readonly section: MerchantNavigationSectionId;
  readonly resource: MerchantResource;
  readonly access: MerchantAccessRequirement;
  readonly navigation: boolean;
  readonly breadcrumbParentId?: string;
  readonly features: readonly MerchantRouteFeature[];
}

export interface MerchantRedirectRouteDefinition {
  readonly kind: 'redirect';
  readonly id: 'home-redirect';
  readonly path: '/';
  readonly title: 'Home';
  readonly redirectTo: '/dashboard';
  readonly navigation: false;
  readonly features: readonly [];
}

export type MerchantRouteDefinition = MerchantPageRouteDefinition | MerchantRedirectRouteDefinition;

export interface MerchantNavigationSectionWithItems extends MerchantNavigationSection {
  readonly items: readonly MerchantPageRouteDefinition[];
}

export interface MerchantBreadcrumbItem {
  readonly id: string;
  readonly title: string;
  readonly path: string;
  readonly href?: string;
  readonly current: boolean;
}

export const MERCHANT_NAVIGATION_SECTIONS: readonly MerchantNavigationSection[] = [
  { id: 'overview', label: 'Overview', order: 10 },
  { id: 'sell', label: 'Sell', order: 20 },
  { id: 'operations', label: 'Operations', order: 30 },
  { id: 'store', label: 'Store', order: 40 },
] as const;

/**
 * Authoritative ordered inventory of merchant-dashboard routes.
 *
 * @remarks
 * Leaf feature routes are added step by step; inventory entries land with their routes.
 */
export const MERCHANT_ROUTES: readonly MerchantRouteDefinition[] = [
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
    description: 'Store overview and operational snapshot.',
    section: 'overview',
    resource: 'dashboard',
    access: { action: 'view', resource: 'dashboard' },
    navigation: true,
    features: [{ id: 'store-snapshot', label: 'Store snapshot', kind: 'observability' }],
  },
  {
    kind: 'page',
    id: 'products',
    path: '/products',
    title: 'Products',
    description: 'Your store catalog: products, pricing, and listing status.',
    section: 'store',
    resource: 'catalog',
    access: { action: 'view', resource: 'catalog' },
    navigation: true,
    features: [{ id: 'products-directory', label: 'Products directory', kind: 'read' }],
  },
  {
    kind: 'page',
    id: 'product-new',
    path: '/products/new',
    title: 'Add product',
    description: 'Create a draft product with an initial variant.',
    section: 'store',
    resource: 'catalog',
    access: { action: 'act', resource: 'catalog' },
    navigation: false,
    breadcrumbParentId: 'products',
    features: [{ id: 'product-create', label: 'Product creation', kind: 'governance-action' }],
  },
  {
    kind: 'page',
    id: 'product-detail',
    path: '/products/:productId',
    title: 'Product detail',
    description: 'Product detail with pricing, variants, and listing status controls.',
    section: 'store',
    resource: 'catalog',
    access: { action: 'view', resource: 'catalog' },
    navigation: false,
    breadcrumbParentId: 'products',
    features: [
      { id: 'product-identity', label: 'Product identity', kind: 'read' },
      { id: 'product-pricing', label: 'Pricing', kind: 'governance-action' },
      { id: 'product-status-control', label: 'Status control', kind: 'governance-action' },
    ],
  },
  {
    kind: 'page',
    id: 'inventory',
    path: '/inventory',
    title: 'Inventory',
    description: 'Stock quantities and governed inventory adjustments.',
    section: 'operations',
    resource: 'inventory',
    access: { action: 'view', resource: 'inventory' },
    navigation: true,
    features: [
      { id: 'inventory-list', label: 'Inventory list', kind: 'read' },
      { id: 'inventory-adjustments', label: 'Inventory adjustments', kind: 'governance-action' },
    ],
  },
  {
    kind: 'page',
    id: 'sell',
    path: '/sell',
    title: 'Record sale',
    description: 'In-store walk-in sales workspace.',
    section: 'sell',
    resource: 'inventory',
    access: { action: 'act', resource: 'inventory' },
    navigation: false,
    features: [{ id: 'physical-sale-recording', label: 'Physical sale recording', kind: 'governance-action' }],
  },
  {
    kind: 'page',
    id: 'more',
    path: '/more',
    title: 'More',
    description: 'Additional store areas.',
    section: 'overview',
    resource: 'dashboard',
    access: { action: 'view', resource: 'dashboard' },
    navigation: false,
    features: [],
  },
  {
    kind: 'page',
    id: 'orders',
    path: '/orders',
    title: 'Orders',
    description: 'Tenant-scoped customer orders and governed order actions.',
    section: 'operations',
    resource: 'orders',
    access: { action: 'view', resource: 'orders' },
    navigation: true,
    features: [{ id: 'orders-list', label: 'Orders list', kind: 'read' }],
  },
  {
    kind: 'page',
    id: 'order-detail',
    path: '/orders/:orderId',
    title: 'Order detail',
    description: 'Tenant-scoped order detail, timeline, and bounded order actions.',
    section: 'operations',
    resource: 'orders',
    access: { action: 'view', resource: 'orders' },
    navigation: false,
    breadcrumbParentId: 'orders',
    features: [
      { id: 'order-detail', label: 'Order detail', kind: 'read' },
      { id: 'order-status-actions', label: 'Order status actions', kind: 'high-risk-action' },
    ],
  },
  {
    kind: 'page',
    id: 'fulfillment',
    path: '/fulfillment',
    title: 'Fulfillment',
    description: 'Tenant-scoped fulfillment preparation, shipments, and delivery state.',
    section: 'operations',
    resource: 'fulfillment',
    access: { action: 'view', resource: 'fulfillment' },
    navigation: true,
    features: [{ id: 'fulfillment-list', label: 'Fulfillment list', kind: 'read' }],
  },
  {
    kind: 'page',
    id: 'fulfillment-detail',
    path: '/fulfillment/:fulfillmentId',
    title: 'Fulfillment detail',
    description: 'Fulfillment lines, timeline, shipments, and governed logistics actions.',
    section: 'operations',
    resource: 'fulfillment',
    access: { action: 'view', resource: 'fulfillment' },
    navigation: false,
    breadcrumbParentId: 'fulfillment',
    features: [
      { id: 'fulfillment-detail', label: 'Fulfillment detail', kind: 'read' },
      { id: 'fulfillment-actions', label: 'Fulfillment actions', kind: 'high-risk-action' },
    ],
  },
  {
    kind: 'page',
    id: 'audit',
    path: '/audit',
    title: 'Audit log',
    description: 'Read-only tenant audit evidence.',
    section: 'store',
    resource: 'audit',
    access: { action: 'view', resource: 'audit' },
    navigation: true,
    features: [{ id: 'audit-list', label: 'Audit events', kind: 'read' }],
  },
  {
    kind: 'page',
    id: 'audit-detail',
    path: '/audit/:eventRef',
    title: 'Audit detail',
    description: 'Read-only audit evidence for one event.',
    section: 'store',
    resource: 'audit',
    access: { action: 'view', resource: 'audit' },
    navigation: false,
    breadcrumbParentId: 'audit',
    features: [{ id: 'audit-detail', label: 'Audit detail', kind: 'read' }],
  },
  {
    kind: 'page',
    id: 'notifications',
    path: '/notifications',
    title: 'Notifications',
    description: 'Order alerts and notification history for the signed-in staff member.',
    section: 'operations',
    resource: 'orders',
    access: { action: 'view', resource: 'orders' },
    navigation: true,
    features: [{ id: 'notifications-read', label: 'Read notifications', kind: 'read' }],
  },
  {
    kind: 'page',
    id: 'notification-preferences',
    path: '/notifications/preferences',
    title: 'Notification preferences',
    description: 'Personal alert channels, devices, and push enrollment.',
    section: 'operations',
    resource: 'orders',
    access: { action: 'view', resource: 'orders' },
    navigation: false,
    breadcrumbParentId: 'notifications',
    features: [{ id: 'notification-preferences-edit', label: 'Edit preferences', kind: 'read' }],
  },
  {
    kind: 'page',
    id: 'operating-hours',
    path: '/settings/operating-hours',
    title: 'Operating hours',
    description: 'Store opening hours that gate push and SMS interruptions.',
    section: 'store',
    resource: 'settings',
    access: { action: 'view', resource: 'settings' },
    navigation: false,
    breadcrumbParentId: 'settings',
    features: [
      { id: 'operating-hours-view', label: 'View operating hours', kind: 'read' },
      { id: 'operating-hours-edit', label: 'Edit operating hours', kind: 'governance-action' },
    ],
  },
  {
    kind: 'page',
    id: 'settings',
    path: '/settings',
    title: 'Settings',
    description: 'Tenant-owned store profile settings.',
    section: 'store',
    resource: 'settings',
    access: { action: 'view', resource: 'settings' },
    navigation: true,
    features: [
      { id: 'settings-view', label: 'View settings', kind: 'read' },
      { id: 'settings-update', label: 'Edit store profile', kind: 'governance-action' },
    ],
  },
  {
    kind: 'page',
    id: 'payments',
    path: '/payments',
    title: 'Payments',
    description: 'Privacy-safe payment outcomes for tenant orders.',
    section: 'operations',
    resource: 'payments',
    access: { action: 'view', resource: 'payments' },
    navigation: true,
    features: [{ id: 'payments-list', label: 'Payment outcomes', kind: 'read' }],
  },
  {
    kind: 'page',
    id: 'payment-detail',
    path: '/payments/:paymentId',
    title: 'Payment detail',
    description: 'Privacy-safe payment outcome and attempt history.',
    section: 'operations',
    resource: 'payments',
    access: { action: 'view', resource: 'payments' },
    navigation: false,
    breadcrumbParentId: 'payments',
    features: [{ id: 'payment-detail', label: 'Payment detail', kind: 'read' }],
  },
  {
    kind: 'page',
    id: 'staff',
    path: '/staff',
    title: 'Staff',
    description: 'Team members, roles, and access for this store.',
    section: 'store',
    resource: 'staff',
    access: { action: 'view', resource: 'staff' },
    navigation: true,
    features: [
      { id: 'staff-directory', label: 'Staff directory', kind: 'read' },
      { id: 'staff-invite', label: 'Staff invitation', kind: 'governance-action' },
    ],
  },
  {
    kind: 'page',
    id: 'staff-detail',
    path: '/staff/:staffId',
    title: 'Staff detail',
    description: 'Staff account detail with role and access governance.',
    section: 'store',
    resource: 'staff',
    access: { action: 'view', resource: 'staff' },
    navigation: false,
    breadcrumbParentId: 'staff',
    features: [
      { id: 'staff-identity', label: 'Staff identity', kind: 'read' },
      { id: 'staff-role-governance', label: 'Role governance', kind: 'governance-action' },
      { id: 'staff-access-control', label: 'Account access control', kind: 'high-risk-action' },
    ],
  },
];

function normalizePathname(pathname: string): string {
  if (pathname.length > 1 && pathname.endsWith('/')) {
    return pathname.slice(0, -1);
  }
  return pathname;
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

export function isMerchantPageRoute(
  route: MerchantRouteDefinition,
): route is MerchantPageRouteDefinition {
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
 * const route = findMerchantRouteByPathname('/tenants/tenant_123?tab=access');
 * // route?.id === 'tenant-detail'
 * ```
 */
export function findMerchantRouteByPathname(pathname: string): MerchantRouteDefinition | undefined {
  return MERCHANT_ROUTES.find((route) => matchesRoutePath(route.path, pathname));
}

/**
 * Finds a page route definition by its stable inventory identifier.
 *
 * @param routeId - Stable page-route identifier from the authoritative inventory.
 * @returns The matching page route definition, or `undefined` when the identifier is unknown.
 *
 * @example
 * ```ts
 * const route = getMerchantPageRouteById('tenant-detail');
 * ```
 */
export function getMerchantPageRouteById(
  routeId: MerchantPageRouteDefinition['id'],
): MerchantPageRouteDefinition | undefined {
  return MERCHANT_ROUTES.find(
    (route): route is MerchantPageRouteDefinition =>
      isMerchantPageRoute(route) && route.id === routeId,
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
 * const items = getMerchantBreadcrumbsForRoute('tenant-detail');
 * // Tenants → Tenant detail
 * ```
 */
export function getMerchantBreadcrumbsForRoute(
  routeId: MerchantPageRouteDefinition['id'],
): MerchantBreadcrumbItem[] {
  const route = getMerchantPageRouteById(routeId);
  if (!route) return [];

  const chain: MerchantPageRouteDefinition[] = [];
  const seen = new Set<string>();
  let current: MerchantPageRouteDefinition | undefined = route;

  while (current && !seen.has(current.id)) {
    chain.unshift(current);
    seen.add(current.id);
    current = current.breadcrumbParentId
      ? getMerchantPageRouteById(current.breadcrumbParentId)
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
 * const sections = getMerchantNavigationSections(['view:dashboard', 'view:tenants']);
 * ```
 */
export function getMerchantNavigationSections(
  permissions: readonly string[] | ReadonlySet<string> | undefined,
): MerchantNavigationSectionWithItems[] {
  return MERCHANT_NAVIGATION_SECTIONS.map((section) => ({
    ...section,
    items: MERCHANT_ROUTES.filter(
      (route): route is MerchantPageRouteDefinition =>
        isMerchantPageRoute(route) &&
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
 * const items = getVisibleMerchantNavigationItems(user.permissions);
 * ```
 */
export function getVisibleMerchantNavigationItems(
  permissions: readonly string[] | ReadonlySet<string> | undefined,
): MerchantPageRouteDefinition[] {
  return getMerchantNavigationSections(permissions).flatMap((section) => section.items);
}
