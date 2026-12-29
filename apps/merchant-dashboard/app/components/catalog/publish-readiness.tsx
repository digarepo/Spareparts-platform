/**
 * Publishing readiness guide for draft and inactive products.
 *
 * @remarks
 * - **Scope:** merchant-dashboard product detail.
 * - **Authority:** derived only from the loaded product detail contract;
 *   nothing here inventes server-side publication rules, it guides
 *   completion of what the evidence already shows.
 * - **Invariants:** requirements are honest about being guidance; optional
 *   items are never presented as blocking.
 */

import { CircleCheck, CircleDashed, ImageIcon, ListTree, Package, Tag } from 'lucide-react';

import type { MerchantProductDetail } from '../../lib/catalog/catalog';

export interface ReadinessItem {
  /** Stable key. */
  key: string;
  /** Human label. */
  label: string;
  /** Whether the item is satisfied by the recorded product state. */
  satisfied: boolean;
  /** Whether the item is required for a meaningful publication. */
  required: boolean;
  /** Anchor target within the detail page. */
  targetId: string;
  /** Guidance when unsatisfied. */
  guidance: string;
}

/**
 * Derives publishing readiness items from the product detail.
 *
 * @param product - The loaded product detail.
 * @returns Readiness items in display order.
 */
export function deriveReadinessItems(product: MerchantProductDetail): ReadinessItem[] {
  const hasVariant = product.variants.length > 0;
  const hasPrice = product.variants.some((variant) => variant.price !== null);
  const hasImage = product.media.length > 0;
  const hasDescription = Boolean(product.description?.trim());
  return [
    {
      key: 'variant',
      label: 'At least one variant',
      satisfied: hasVariant,
      required: true,
      targetId: 'product-variants',
      guidance: 'A product needs a variant customers can choose.',
    },
    {
      key: 'price',
      label: 'A price customers can pay',
      satisfied: hasPrice,
      required: true,
      targetId: 'product-variants',
      guidance: 'Set a price on a variant so the product is purchasable.',
    },
    {
      key: 'image',
      label: 'A product photo',
      satisfied: hasImage,
      required: false,
      targetId: 'product-media',
      guidance: 'Products with photos sell better. The first image is the primary visual.',
    },
    {
      key: 'description',
      label: 'A description',
      satisfied: hasDescription,
      required: false,
      targetId: 'product-details',
      guidance: 'A short description helps customers understand fit and condition.',
    },
  ];
}

/**
 * Renders the readiness checklist guiding completion before publishing.
 *
 * @param props - Component props.
 * @returns The readiness card.
 */
export function PublishReadinessCard({ product }: { product: MerchantProductDetail }) {
  const items = deriveReadinessItems(product);
  const requiredMissing = items.filter((item) => item.required && !item.satisfied);
  const icons = { variant: Package, price: Tag, image: ImageIcon, description: ListTree };

  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <h3 className="text-sm font-semibold">Publishing readiness</h3>
      {requiredMissing.length === 0 ? (
        <p className="mt-1 text-xs text-muted-foreground">
          Everything required is in place. Review the optional items, then publish when ready.
        </p>
      ) : (
        <p className="mt-1 text-xs text-muted-foreground">
          {requiredMissing.length === 1
            ? 'One requirement is missing before this product can be meaningfully published.'
            : `${requiredMissing.length} requirements are missing before this product can be meaningfully published.`}
        </p>
      )}
      <ul className="mt-3 space-y-2">
        {items.map((item) => {
          const Icon = icons[item.key as keyof typeof icons] ?? Package;
          return (
            <li key={item.key}>
              <a
                href={`#${item.targetId}`}
                className="flex items-start gap-2.5 rounded-lg px-1 py-1 outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                {item.satisfied ? (
                  <CircleCheck aria-hidden="true" className="mt-0.5 size-4 flex-none text-green-600" />
                ) : (
                  <CircleDashed aria-hidden="true" className="mt-0.5 size-4 flex-none text-muted-foreground" />
                )}
                <span className="min-w-0">
                  <span className="flex flex-wrap items-center gap-x-2 text-sm">
                    <span className={item.satisfied ? 'text-foreground' : 'font-medium'}>
                      {item.label}
                    </span>
                    {!item.required ? (
                      <span className="text-xs text-muted-foreground">optional</span>
                    ) : null}
                  </span>
                  {!item.satisfied ? (
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {item.guidance}
                    </span>
                  ) : null}
                </span>
                <Icon aria-hidden="true" className="ml-auto mt-0.5 size-4 flex-none text-muted-foreground" />
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
