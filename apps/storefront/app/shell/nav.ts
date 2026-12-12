/**
 * Authoritative storefront navigation inventory (STOREUI12-020).
 * Route modules, header, footer, metadata, and feature links derive from this map.
 */
export const ROUTES = {
  home: '/',
  search: '/search',
  category: (categorySlug: string) => `/categories/${categorySlug}`,
  product: (productId: string) => `/products/${productId}`,
  merchant: (tenantId: string) => `/merchants/${tenantId}`,
  cart: '/cart',
  checkout: '/checkout',
  checkoutSuccess: '/checkout/success',
  checkoutFailure: '/checkout/failure',
  account: '/account',
  signIn: '/account/sign-in',
  signUp: '/account/sign-up',
  forgotPassword: '/account/forgot-password',
  resetPassword: '/account/reset-password',
  verifyEmail: '/account/verify-email',
  orders: '/account/orders',
  orderDetail: (orderId: string) => `/account/orders/${orderId}`,
  notifications: '/account/notifications',
  profile: '/account/profile',
  addresses: '/account/addresses',
  help: '/help',
  policies: '/policies',
} as const;

export interface StorefrontRouteDefinition {
  readonly id: string;
  readonly path: string;
  readonly title: string;
  readonly description: string;
  readonly navigation: 'primary' | 'account' | 'footer' | 'none';
  readonly indexing: 'index' | 'noindex';
}

/** Static inventory for fixed routes; parameterized routes use the builders above. */
export const STOREFRONT_ROUTE_INVENTORY: readonly StorefrontRouteDefinition[] = [
  {
    id: 'home',
    path: '/',
    title: 'Find the right part',
    description: 'Genuine and aftermarket automotive parts from verified sellers.',
    navigation: 'primary',
    indexing: 'index',
  },
  {
    id: 'search',
    path: '/search',
    title: 'Search parts',
    description: 'Search published automotive parts across marketplace sellers.',
    navigation: 'primary',
    indexing: 'noindex',
  },
  {
    id: 'cart',
    path: '/cart',
    title: 'Cart',
    description: 'Review cart items grouped by seller.',
    navigation: 'primary',
    indexing: 'noindex',
  },
  {
    id: 'checkout',
    path: '/checkout',
    title: 'Checkout',
    description: 'Complete contact, shipping, review, and payment steps.',
    navigation: 'none',
    indexing: 'noindex',
  },
  {
    id: 'account',
    path: '/account',
    title: 'Account',
    description: 'Sign in or continue as a guest.',
    navigation: 'account',
    indexing: 'noindex',
  },
  {
    id: 'sign-up',
    path: '/account/sign-up',
    title: 'Create account',
    description: 'Create an optional customer account.',
    navigation: 'account',
    indexing: 'noindex',
  },
  {
    id: 'forgot-password',
    path: '/account/forgot-password',
    title: 'Reset password',
    description: 'Request a customer password reset link.',
    navigation: 'none',
    indexing: 'noindex',
  },
  {
    id: 'reset-password',
    path: '/account/reset-password',
    title: 'Choose a new password',
    description: 'Complete a customer password reset.',
    navigation: 'none',
    indexing: 'noindex',
  },
  {
    id: 'verify-email',
    path: '/account/verify-email',
    title: 'Verify email',
    description: 'Complete customer email verification.',
    navigation: 'none',
    indexing: 'noindex',
  },
  {
    id: 'orders',
    path: '/account/orders',
    title: 'Orders',
    description: 'Review your customer order history.',
    navigation: 'account',
    indexing: 'noindex',
  },
  {
    id: 'notifications',
    path: '/account/notifications',
    title: 'Notifications',
    description: 'Review informational customer notifications.',
    navigation: 'account',
    indexing: 'noindex',
  },
  {
    id: 'profile',
    path: '/account/profile',
    title: 'Profile',
    description: 'Manage customer contact details used for checkout.',
    navigation: 'account',
    indexing: 'noindex',
  },
  {
    id: 'addresses',
    path: '/account/addresses',
    title: 'Addresses',
    description: 'Manage saved customer delivery addresses.',
    navigation: 'account',
    indexing: 'noindex',
  },
  {
    id: 'help',
    path: '/help',
    title: 'Help',
    description: 'Get help with orders, checkout, and account access.',
    navigation: 'footer',
    indexing: 'index',
  },
  {
    id: 'policies',
    path: '/policies',
    title: 'Policies',
    description: 'Review marketplace purchase, payment, and privacy policies.',
    navigation: 'footer',
    indexing: 'index',
  },
] as const;

export function storefrontRouteById(id: string): StorefrontRouteDefinition {
  const route = STOREFRONT_ROUTE_INVENTORY.find((candidate) => candidate.id === id);
  if (!route) throw new Error(`Unknown storefront route: ${id}`);
  return route;
}
