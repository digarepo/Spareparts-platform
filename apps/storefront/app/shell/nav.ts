/**
 * Storefront route map (STOREUI12-020).
 *
 * @remarks
 * - **Scope:** storefront navigation information architecture.
 * - **Authority:** single source of truth — header, footer, and feature
 *   pages render links from this map so they never drift from `routes.ts`.
 * - **Invariants:** path segments match the Phase-12 authoritative
 *   inventory (`/categories/:categorySlug`, `/products/:productId`,
 *   `/checkout/success`, `/account/notifications`). The taxonomy id is used
 *   as the category slug until the catalog exposes dedicated slugs.
 */
export const ROUTES = {
  home: '/',
  category: (categorySlug: string) => `/categories/${categorySlug}`,
  product: (productId: string) => `/products/${productId}`,
  search: '/search',
  cart: '/cart',
  checkout: '/checkout',
  checkoutSuccess: (orderId: string) =>
    `/checkout/success?order=${encodeURIComponent(orderId)}`,
  checkoutFailure: '/checkout/failure',
  account: '/account',
  orders: '/account/orders',
  orderDetail: (orderId: string) => `/account/orders/${orderId}`,
  notifications: '/account/notifications',
} as const;
