import { useMemo, useState } from 'react';
import { Link } from 'react-router';

import { Button } from '@spareparts/ui/components/ui/button';
import { groupLinesByTenant, useCart, useServerCartSync, validationTruthMap } from '../../lib/cart';
import { ROUTES } from '../../shell/nav';
import { AppErrorState } from '../../shared/components/app-error-state';
import { CartSummary } from './components/cart-summary';
import { CartTenantGroup } from './components/cart-tenant-group';

/**
 * Cart route (STOREUI12-033): seller-grouped lines with server-backed
 * validation and explicit staleness reconciliation.
 *
 * @remarks
 * - The local cart remains customer intent; synchronization copies that
 *   intent to the server without rewriting it.
 * - If the server's current truth differs from the customer's observed
 *   snapshot, checkout is blocked until the customer explicitly accepts
 *   the update. The server never silently rewrites displayed intent.
 */
export function CartPage() {
  const { lines, hydrated, itemCount, subtotal, updateQuantity, removeLine, applyReconciliation } =
    useCart();
  const [retryKey, setRetryKey] = useState(0);
  const groups = useMemo(() => groupLinesByTenant(lines), [lines]);
  const {
    serverCart,
    validation,
    unsyncedOutcomes,
    staleDiffs,
    syncError,
    checking,
    hasDiffs,
    serverReady,
  } = useServerCartSync(lines, hydrated, retryKey);

  const reconcile = () => {
    if (!validation) return;
    applyReconciliation(validationTruthMap(validation.lines));
  };

  if (lines.length === 0) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
        <h1 className="text-xl font-semibold text-foreground">Your cart is empty</h1>
        <p className="text-sm text-muted-foreground">
          Browse the catalog and add parts to get started.
        </p>
        <Button asChild className="mt-2 min-h-10 px-4 text-sm">
          <Link to={ROUTES.home}>Browse parts</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground">
          Cart{' '}
          <span className="text-sm font-normal text-muted-foreground">
            {itemCount} {itemCount === 1 ? 'item' : 'items'}
          </span>
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Review items per seller before checkout.
        </p>
      </div>

      {syncError !== null && (
        <AppErrorState
          error={syncError}
          title="Cart synchronization unavailable"
          description="Your items are still saved on this device and nothing has been removed. They will synchronize again when the connection recovers."
          onRetry={() => setRetryKey((key) => key + 1)}
        />
      )}

      {unsyncedOutcomes.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-foreground"
        >
          <p className="font-medium">Some items could not be synchronized:</p>
          <ul className="mt-1 list-disc pl-5 text-muted-foreground">
            {unsyncedOutcomes.map((outcome, index) => (
              <li key={`${outcome.variantId}-${index}`}>
                {outcome.reason ?? `Line ${outcome.variantId} is ${outcome.outcome}`}
              </li>
            ))}
          </ul>
        </div>
      )}

      {staleDiffs.length > 0 && (
        <div className="flex flex-col gap-3 rounded-lg border border-warning/40 bg-warning/10 p-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium text-foreground">
              {staleDiffs.length} line{staleDiffs.length === 1 ? '' : 's'} changed since you added
              them
            </p>
            <p className="text-xs text-muted-foreground">
              Review the differences below. Updating applies current prices and availability.
            </p>
          </div>
          <Button
            size="sm"
            className="text-sm min-h-10 w-full sm:min-h-9 sm:w-auto"
            onClick={reconcile}
            disabled={!serverReady || checking}
          >
            Update my cart
          </Button>
        </div>
      )}

      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-6">
          {groups.map((group) => (
            <CartTenantGroup
              key={group.tenantId}
              group={group}
              diffs={staleDiffs}
              onUpdateQuantity={updateQuantity}
              onRemove={removeLine}
            />
          ))}
        </div>

        <aside className="lg:sticky lg:top-20 lg:w-72 lg:shrink-0">
          <CartSummary
            subtotal={subtotal}
            itemCount={itemCount}
            sellerCount={groups.length}
            checking={checking || !serverReady}
            hasStaleDiffs={hasDiffs || validation?.checkoutReady === false}
          />
        </aside>
      </div>

      {serverCart && serverCart.itemCount !== itemCount && (
        <p className="text-xs text-muted-foreground">
          Server cart currently holds {serverCart.itemCount} item
          {serverCart.itemCount === 1 ? '' : 's'}; resolve synchronization issues before checkout.
        </p>
      )}
    </div>
  );
}
