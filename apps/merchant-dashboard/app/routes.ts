import { type RouteConfig, index, layout, route } from '@react-router/dev/routes';

/**
 * Merchant-dashboard route configuration.
 *
 * @remarks
 * Public auth routes stay outside the guarded layout. Leaf feature routes are
 * added step by step as each surface is implemented.
 */
export default [
  route('sign-in', 'routes/sign-in.tsx'),
  route('register', 'routes/register.tsx'),
  route('invite/accept', 'routes/invite-accept.tsx'),
  layout('routes/merchant-guarded-layout.tsx', [
    index('routes/home.tsx'),
    route('dashboard', 'routes/dashboard.tsx'),
    route('products', 'routes/products.tsx'),
    route('products/new', 'routes/product-new.tsx'),
    route('products/:productId', 'routes/product-detail.tsx'),
    route('inventory', 'routes/inventory.tsx'),
    route('inventory/receive', 'routes/inventory-receive.tsx'),
    route('inventory/count', 'routes/inventory-count.tsx'),
    route('sell', 'routes/sell.tsx'),
    route('more', 'routes/more.tsx'),
    route('orders', 'routes/orders.tsx'),
    route('orders/:orderId', 'routes/order-detail.tsx'),
    route('notifications', 'routes/notifications.tsx'),
    route('notifications/preferences', 'routes/notification-preferences.tsx'),
    route('settings/operating-hours', 'routes/operating-hours.tsx'),
    route('fulfillment', 'routes/fulfillment.tsx'),
    route('fulfillment/:fulfillmentId', 'routes/fulfillment-detail.tsx'),
    route('payments', 'routes/payments.tsx'),
    route('payments/:paymentId', 'routes/payment-detail.tsx'),
    route('settings', 'routes/settings.tsx'),
    route('settings/store', 'routes/settings-store.tsx'),
    route('settings/contact', 'routes/settings-contact.tsx'),
    route('settings/verification', 'routes/settings-verification.tsx'),
    route('settings/documents', 'routes/settings-documents.tsx'),
    route('profile', 'routes/profile.tsx'),
    route('audit', 'routes/audit.tsx'),
    route('audit/:eventRef', 'routes/audit-detail.tsx'),
    route('staff', 'routes/staff.tsx'),
    route('staff/:staffId', 'routes/staff-detail.tsx'),
    // Development-only interactive component catalogue: the route renders
    // the not-found surface outside development, so no specimen content or
    // fixture data is ever reachable in production.
    route('dev/components', 'routes/dev-components.tsx'),
    route('*', 'routes/not-found.tsx'),
  ]),
] satisfies RouteConfig;
