/**
 * Provides the standard bounded page container for administrative routes.
 *
 * @remarks
 * - **Scope:** merchant-dashboard presentation.
 * - **Authority:** caller-composed route content only.
 * - **Invariants:** the component remains presentation-only, never creates another main landmark, and renders operational uncertainty only through caller-supplied banners.
 */

import type { ReactNode } from 'react';

import { cn } from '@spareparts/ui/lib/utils';

interface MerchantPageProps {
  children: ReactNode;
  banner?: ReactNode;
  width?: 'narrow' | 'default' | 'wide';
  className?: string;
}

const widthClasses = {
  narrow: 'max-w-4xl',
  default: 'max-w-none',
  wide: 'max-w-[90rem]',
} as const;

/**
 * Provides the bounded, mobile-first outer container for an administrative page.
 *
 * @param props - Component props.
 * @param props.children - Page content rendered inside the bounded container.
 * @param props.banner - Optional page-level operational or degraded-data banner.
 * @param props.width - Optional maximum-width variant for the page.
 * @param props.className - Optional additional classes for the inner page container.
 * @returns The bounded content container for an admin route.
 *
 * @remarks
 * The container owns page spacing and maximum width only; the application shell owns
 * the document's semantic main landmark, navigation, authentication, and data boundaries.
 */
export function MerchantPage({
  children,
  banner,
  width = 'default',
  className,
}: MerchantPageProps) {
  return (
    <div data-slot="merchant-page" className="bg-background text-foreground">
      <div
        className={cn(
          'mx-auto flex w-full flex-col gap-5 px-4 py-4 sm:gap-6 sm:px-6 sm:py-6 lg:px-8 lg:py-8',
          widthClasses[width],
          className,
        )}
      >
        {banner}
        {children}
      </div>
    </div>
  );
}
