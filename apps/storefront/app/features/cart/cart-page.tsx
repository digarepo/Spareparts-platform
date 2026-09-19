import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';

import { Button } from '@spareparts/ui';
import {
  useCart,
  diffCartAgainstTruth,
  groupLinesByTenant,
  type StaleLineDiff,
} from '../../lib/cart';
import { api } from '../../lib/api';
import { VariantViewSchema } from '../../lib/contracts';
import { formatMoney } from '../../lib/format';
import { ROUTES } from '../../shell/nav';
import { CartTenantGroup } from './components/cart-tenant-group';
import { CartSummary } from './components/cart-summary';

/**
 * Cart route (STOREUI12-080/033): tenant grouping + staleness check.
 *
 * @remarks
 * - On mount, observed prices are re-validated against the API.
 * - Divergences render explicitly and require customer confirmation
 *   before checkout — nothing is silently corrected.
 */
export function CartPage() {
  const {
    lines,
    itemCount,
    subtotal,
    updateQuantity,
    removeLine,
    applyReconciliation,
  } = useCart();
  const groups = useMemo(() => groupLinesByTenant(lines), [lines]);

  const [staleDiffs, setStaleDiffs] = useState<StaleLineDiff[]>([]);
  const [checking, setChecking] = useState(false);

  /** Re-fetch current truth for every cart line. */
  const fetchTruth = async () => {
    const entries = await Promise.all(
      lines.map(async (line) => {
        try {
          const variant = await api.get(
            `/catalog/variants/${line.catalogVariantId}`,
            { actorKind: 'public' },
            VariantViewSchema,
          );
          return [
            line.catalogVariantId,
            { price: variant.price, quantity: variant.quantity },
          ] as const;
        } catch {
          return [line.catalogVariantId, {}] as const;
        }
      }),
    );
    return new Map(entries);
  };

  useEffect(() => {
    if (lines.length === 0) {
      setStaleDiffs([]);
      return;
    }
    let cancelled = false;
    setChecking(true);

    fetchTruth().then((truth) => {
      if (cancelled) return;
      setStaleDiffs(diffCartAgainstTruth(lines, truth));
      setChecking(false);
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines]);

  const confirmReconciliation = async () => {
    const truth = await fetchTruth();
    applyReconciliation(truth);
    setStaleDiffs([]);
  };

  if (lines.length === 0) {
    return (
      <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-16 text-center">
        <h1 className="text-xl font-semibold text-foreground">
          Your cart is empty
        </h1>
        <p className="text-sm text-muted-foreground">
          Browse the catalog and add parts to get started.
        </p>
        <Button asChild className="mt-2">
          <Link to={ROUTES.home}>Browse parts</Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-6">
      <h1 className="text-xl font-semibold tracking-tight text-foreground">
        Cart{' '}
        <span className="text-sm font-normal text-muted-foreground">
          {itemCount} {itemCount === 1 ? 'item' : 'items'}
        </span>
      </h1>

      {staleDiffs.length > 0 && (
        <div
          role="alert"
          className="rounded-lg border border-warning/50 bg-warning/10 p-4"
        >
          <h2 className="text-sm font-semibold text-foreground">
            Some items changed since you added them
          </h2>
          <ul className="mt-2 space-y-1 text-sm text-muted-foreground">
            {staleDiffs.map((d) => {
              const line = lines.find((l) => l.lineId === d.lineId);
              if (!line) return null;
              return (
                <li key={d.lineId}>
                  {line.productName} — {line.variantName}:{' '}
                  {d.kind === 'price_changed' &&
                    `price changed from ${formatMoney(d.observedPrice)} to ${formatMoney(d.currentPrice)}`}
                  {d.kind === 'unavailable' && 'no longer available'}
                  {d.kind === 'quantity_reduced' &&
                    `only ${d.currentQuantity ?? 0} left in stock`}
                </li>
              );
            })}
          </ul>
          <Button
            type="button"
            onClick={confirmReconciliation}
            className="mt-3"
            size="sm"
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
            checking={checking}
            hasStaleDiffs={staleDiffs.length > 0}
          />
        </aside>
      </div>
    </div>
  );
}
