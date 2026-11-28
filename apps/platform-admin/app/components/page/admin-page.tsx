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

export function AdminPage({ children, width = 'default', className }: AdminPageProps) {
  return (
    <main className="min-h-dvh bg-background text-foreground">
      <div
        className={cn(
          'mx-auto flex w-full flex-col gap-6 px-4 py-6 sm:gap-7 sm:px-6 sm:py-8 lg:px-8 lg:py-10',
          widthClasses[width],
          className,
        )}
      >
        {children}
      </div>
    </main>
  );
}
