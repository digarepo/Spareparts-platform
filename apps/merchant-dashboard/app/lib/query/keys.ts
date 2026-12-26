export function stableQueryKeyPart(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => stableQueryKeyPart(item));
  if (!value || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([, entryValue]) => entryValue !== undefined && entryValue !== null && entryValue !== '',
      )
      .sort(([leftKey], [rightKey]) => (leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0))
      .map(([key, entryValue]) => [key, stableQueryKeyPart(entryValue)]),
  );
}

type QueryFilters = Record<string, unknown>;

function stableFilters(filters: QueryFilters = {}): unknown {
  return stableQueryKeyPart(filters);
}

export const merchantQueryKeys = {
  all: ['merchant-dashboard'] as const,
  authSession: () => [...merchantQueryKeys.all, 'auth', 'session'] as const,
  dashboard: () => [...merchantQueryKeys.all, 'dashboard'] as const,
  products: (filters: QueryFilters = {}) =>
    [...merchantQueryKeys.all, 'catalog', 'products', 'list', stableFilters(filters)] as const,
  pricingPolicy: () => [...merchantQueryKeys.all, 'catalog', 'pricing-policy'] as const,
  product: (productId: string) =>
    [...merchantQueryKeys.all, 'catalog', 'products', 'detail', productId] as const,
  productFitment: (productId: string) =>
    [...merchantQueryKeys.all, 'catalog', 'products', 'detail', productId, 'fitment'] as const,
  productPartNumbers: (productId: string) =>
    [...merchantQueryKeys.all, 'catalog', 'products', 'detail', productId, 'part-numbers'] as const,
  fitmentVehicles: (filters: QueryFilters = {}) =>
    [...merchantQueryKeys.all, 'fitment', 'vehicles', stableFilters(filters)] as const,
  inventory: (filters: QueryFilters = {}) =>
    [...merchantQueryKeys.all, 'inventory', 'list', stableFilters(filters)] as const,
  orders: (filters: QueryFilters = {}) =>
    [...merchantQueryKeys.all, 'orders', 'list', stableFilters(filters)] as const,
  order: (orderId: string) => [...merchantQueryKeys.all, 'orders', 'detail', orderId] as const,
  fulfillments: (filters: QueryFilters = {}) =>
    [...merchantQueryKeys.all, 'fulfillments', 'list', stableFilters(filters)] as const,
  fulfillment: (fulfillmentId: string) =>
    [...merchantQueryKeys.all, 'fulfillments', 'detail', fulfillmentId] as const,
  shipment: (shipmentId: string) =>
    [...merchantQueryKeys.all, 'fulfillments', 'shipment', shipmentId] as const,
  payments: (filters: QueryFilters = {}) =>
    [...merchantQueryKeys.all, 'payments', 'list', stableFilters(filters)] as const,
  payment: (paymentId: string) =>
    [...merchantQueryKeys.all, 'payments', 'detail', paymentId] as const,
  paymentSummary: () => [...merchantQueryKeys.all, 'payments', 'summary'] as const,
  settings: () => [...merchantQueryKeys.all, 'settings'] as const,
  notificationsAll: () => [...merchantQueryKeys.all, 'notifications'] as const,
  notifications: (filters: QueryFilters = {}) =>
    [...merchantQueryKeys.all, 'notifications', 'list', stableFilters(filters)] as const,
  notificationUnreadCount: () =>
    [...merchantQueryKeys.all, 'notifications', 'unread-count'] as const,
  notificationPreferences: () =>
    [...merchantQueryKeys.all, 'notifications', 'preferences'] as const,
  pushVapidKey: () => [...merchantQueryKeys.all, 'push', 'vapid-key'] as const,
  pushSubscriptions: () => [...merchantQueryKeys.all, 'push', 'subscriptions'] as const,
  operatingHours: () => [...merchantQueryKeys.all, 'settings', 'operating-hours'] as const,
  auditEvents: (filters: QueryFilters = {}) =>
    [...merchantQueryKeys.all, 'audit', 'list', stableFilters(filters)] as const,
  auditEvent: (eventRef: string) =>
    [...merchantQueryKeys.all, 'audit', 'detail', eventRef] as const,
  staff: (filters: QueryFilters = {}) =>
    [...merchantQueryKeys.all, 'staff', 'list', stableFilters(filters)] as const,
  staffMember: (staffId: string) => [...merchantQueryKeys.all, 'staff', 'detail', staffId] as const,
};
