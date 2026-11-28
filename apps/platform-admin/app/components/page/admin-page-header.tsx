import type { ReactNode } from 'react';

import { cn } from '@spareparts/ui/lib/utils';

interface AdminPageHeaderProps {
  title: string;
  eyebrow?: ReactNode;
  description?: ReactNode;
  metadata?: ReactNode;
  actions?: ReactNode;
  titleAs?: 'h1' | 'h2';
  className?: string;
}

export function AdminPageHeader({
  title,
  eyebrow,
  description,
  metadata,
  actions,
  titleAs: TitleComponent = 'h1',
  className,
}: AdminPageHeaderProps) {
  return (
    <header
      className={cn(
        'flex flex-col gap-5 border-b border-border pb-5 sm:pb-6 lg:flex-row lg:items-end lg:justify-between',
        className,
      )}
    >
      <div className="min-w-0 max-w-3xl space-y-3">
        {eyebrow ? (
          <div className="text-xs leading-5 font-medium tracking-wide text-muted-foreground uppercase">
            {eyebrow}
          </div>
        ) : null}
        <div className="space-y-2">
          <TitleComponent className="text-2xl leading-tight font-semibold tracking-tight text-balance sm:text-3xl">
            {title}
          </TitleComponent>
          {description ? (
            <div className="text-base leading-7 text-pretty text-muted-foreground">
              {description}
            </div>
          ) : null}
        </div>
        {metadata ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm leading-6 text-muted-foreground">
            {metadata}
          </div>
        ) : null}
      </div>
      {actions ? (
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center lg:justify-end [&_a]:min-h-11 [&_a]:w-full [&_button]:min-h-11 [&_button]:w-full sm:[&_a]:w-auto sm:[&_button]:w-auto">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
