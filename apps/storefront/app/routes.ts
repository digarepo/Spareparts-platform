import { type RouteConfig, index, layout, route } from '@react-router/dev/routes';

/**
 * Storefront route inventory (STOREUI12-020).
 *
 * @remarks
 * - **Scope:** route configuration only; feature pages live under
 *   `app/features/*` and route files stay thin.
 * - **Authority:** matches the Phase-12 navigation inventory exactly;
 *   `app/shell/nav.ts` derives link targets from the same paths.
 * - **Invariants:** storefront routes render inside `StorefrontShell`;
 *   account-access flow routes render inside the focused `AuthShell`
 *   instead. The taxonomy id stands in for `categorySlug` until catalog
 *   slugs exist.
 */
export default [
  layout('shell/auth-shell.tsx', [
    route('account/sign-in', 'routes/account-sign-in.tsx'),
    route('account/sign-up', 'routes/account-sign-up.tsx'),
    route('account/forgot-password', 'routes/account-forgot-password.tsx'),
    route('account/reset-password', 'routes/account-reset-password.tsx'),
    route('account/verify-email', 'routes/account-verify-email.tsx'),
  ]),
  layout('shell/storefront-shell.tsx', [
    index('routes/home.tsx'),
    route('search', 'routes/search.tsx'),
    route('categories/:categorySlug', 'routes/category.tsx'),
    route('products/:productId', 'routes/product.tsx'),
    route('merchants/:tenantId', 'routes/merchant.tsx'),
    route('cart', 'routes/cart.tsx'),
    route('checkout', 'routes/checkout.tsx'),
    route('checkout/success', 'routes/checkout-success.tsx'),
    route('checkout/failure', 'routes/checkout-failure.tsx'),
    route('account', 'routes/account.tsx'),
    route('account/orders', 'routes/orders.tsx'),
    route('account/orders/:orderId', 'routes/order-detail.tsx'),
    route('account/notifications', 'routes/notifications.tsx'),
    route('account/profile', 'routes/account-profile.tsx'),
    route('account/addresses', 'routes/account-addresses.tsx'),
    route('help', 'routes/help.tsx'),
    route('policies', 'routes/policies.tsx'),
    route('*', 'routes/not-found.tsx'),
  ]),
] satisfies RouteConfig;
