import type { ReactNode } from 'react';

import { cn } from '@spareparts/ui/lib/utils';

interface AdminPageProps {
  children: ReactNode;
  width?: 'narrow' | 'default' | 'wide';
  className?: string;
}

const widthClasses = {
  narrow: 'max-w-4xl',
  default: 'max-w-7xl',
  wide: 'max-w-[90rem]',
} as const;

/**
 * Provides the bounded, mobile-first outer container for an administrative page.
 *
 * @param props - Component props.
 * @param props.children - Page content rendered inside the bounded container.
 * @param props.width - Optional maximum-width variant for the page.
 * @param props.className - Optional additional classes for the inner page container.
 * @returns The semantic main content container for an admin route.
 *
 * @remarks
 * The container owns page spacing and maximum width only; the application shell owns
 * the document's semantic main landmark, navigation, authentication, and data boundaries.
 */
export function AdminPage({ children, width = 'default', className }: AdminPageProps) {
  return (
    <div data-slot="admin-page" className="bg-background text-foreground">
      <div
        className={cn(
          'mx-auto flex w-full flex-col gap-6 px-4 py-6 sm:gap-7 sm:px-6 sm:py-8 lg:px-8 lg:py-10',
          widthClasses[width],
          className,
        )}
      >
        {children}
      </div>
    </div>
  );
}
