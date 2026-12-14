/**
 * Renders administrative breadcrumb hierarchies using the shared shadcn primitives.
 *
 * @remarks
 * - **Scope:** merchant-dashboard navigation presentation.
 * - **Authority:** breadcrumb items supplied by the authoritative route inventory or leaf-route record context.
 * - **Invariants:** the current page is never a link, hierarchy order is preserved, and record identifiers are not inferred.
 */

import { Fragment } from 'react';
import { Link } from 'react-router';

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@spareparts/ui/components/ui/breadcrumb';
import { cn } from '@spareparts/ui/lib/utils';

/**
 * Describes one item consumed by the administrative breadcrumb renderer.
 */
export interface MerchantBreadcrumbsItem {
  /** Stable item key, normally the inventory route identifier. */
  readonly id: string;
  /** Visible, non-sensitive breadcrumb label. */
  readonly title: string;
  /** Internal application href for navigable ancestor items. */
  readonly href?: string;
  /** Whether this item represents the current page. */
  readonly current?: boolean;
}

/**
 * Properties for the administrative breadcrumb renderer.
 */
export interface MerchantBreadcrumbsProps {
  /** Ordered breadcrumb items from highest ancestor to current page. */
  readonly items: readonly MerchantBreadcrumbsItem[];
  /** Optional additional navigation classes. */
  readonly className?: string;
}

/**
 * Renders an accessible administrative breadcrumb hierarchy.
 *
 * @param props - Component props.
 * @param props.items - Ordered breadcrumb items from highest ancestor to current page.
 * @param props.className - Optional additional navigation classes.
 * @returns The breadcrumb navigation element, or `null` when no items are available.
 *
 * @remarks
 * Items without an href are rendered as text rather than guessed navigation targets. Current
 * items use `aria-current="page"` through the shared breadcrumb primitive.
 */
export function MerchantBreadcrumbs({ items, className }: MerchantBreadcrumbsProps) {
  if (items.length === 0) return null;

  return (
    <Breadcrumb className={cn('min-w-0', className)}>
      <BreadcrumbList className="text-xs">
        {items.map((item, index) => (
          <Fragment key={item.id}>
            <BreadcrumbItem>
              {item.current ? (
                <BreadcrumbPage>{item.title}</BreadcrumbPage>
              ) : item.href ? (
                <BreadcrumbLink asChild>
                  <Link to={item.href}>{item.title}</Link>
                </BreadcrumbLink>
              ) : (
                <span className="inline-flex min-h-11 items-center sm:min-h-0">{item.title}</span>
              )}
            </BreadcrumbItem>
            {index < items.length - 1 ? <BreadcrumbSeparator /> : null}
          </Fragment>
        ))}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
