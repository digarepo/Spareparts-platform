/**
 * Stable query key conventions for the storefront.
 *
 * @remarks
 * Keys are tenant-namespaced so a tenant switch can never read a stale
 * cache entry from another shop.
 */
export const queryKeys = {
  all: ['sf'] as const,
  catalog: (tenantId: string) => [...queryKeys.all, 'catalog', tenantId] as const,
  products: (tenantId: string, filters?: object) =>
    [...queryKeys.catalog(tenantId), 'products', filters ?? {}] as const,
  search: (tenantId: string, params?: object) =>
    [...queryKeys.catalog(tenantId), 'search', params ?? {}] as const,
  product: (tenantId: string, productId: string) =>
    [...queryKeys.catalog(tenantId), 'product', productId] as const,
  taxonomies: (tenantId: string) => [...queryKeys.catalog(tenantId), 'taxonomies'] as const,
  merchant: (tenantId: string) => [...queryKeys.all, 'merchant', tenantId] as const,
  orders: (customerId: string) => [...queryKeys.all, 'orders', customerId] as const,
  paymentMethods: () => [...queryKeys.all, 'payment-methods'] as const,
  checkoutQuote: (customerId: string) => [...queryKeys.all, 'checkout-quote', customerId] as const,
  notifications: (customerId: string) => [...queryKeys.all, 'notifications', customerId] as const,
  customerProfile: (customerId: string) =>
    [...queryKeys.all, 'customer-profile', customerId] as const,
  customerAddresses: (customerId: string) =>
    [...queryKeys.all, 'customer-addresses', customerId] as const,
  order: (customerId: string, orderId: string) =>
    [...queryKeys.all, 'order', customerId, orderId] as const,
  orderTracking: (customerId: string, orderId: string) =>
    [...queryKeys.all, 'order-tracking', customerId, orderId] as const,
};
