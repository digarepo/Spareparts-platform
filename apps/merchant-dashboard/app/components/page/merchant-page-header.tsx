import type { ReactNode } from 'react';

import { cn } from '@spareparts/ui/lib/utils';

import { MobileNotificationBell } from '../layout/mobile-notification-bell';

interface MerchantPageHeaderProps {
  title: string;
  eyebrow?: ReactNode;
  description?: ReactNode;
  metadata?: ReactNode;
  actions?: ReactNode;
  titleAs?: 'h1' | 'h2';
  /**
   * Compose notification access into the title row below the desktop
   * breakpoint. Reserved for primary destinations, which render no shell
   * header; detail screens align the bell with the shell back row instead.
   */
  mobileBell?: boolean;
  className?: string;
}

/**
 * Renders the standard hierarchy and responsive action layout for an admin page header.
 *
 * @param props - Component props.
 * @param props.title - Visible page title.
 * @param props.eyebrow - Optional short contextual label displayed above the title.
 * @param props.description - Optional explanatory page description.
 * @param props.metadata - Optional non-interactive metadata or status content.
 * @param props.actions - Optional page-level actions.
 * @param props.titleAs - Optional heading level for nested or compact usage.
 * @param props.className - Optional additional classes for the header element.
 * @returns The responsive page-header element.
 *
 * @remarks
 * Actions receive a minimum 44px touch height on small screens and may become inline
 * actions from the small breakpoint upward.
 */
export function MerchantPageHeader({
  title,
  eyebrow,
  description,
  metadata,
  actions,
  titleAs: TitleComponent = 'h1',
  mobileBell = false,
  className,
}: MerchantPageHeaderProps) {
  return (
    <header
      className={cn(
        'flex flex-col gap-3 border-b border-border pb-3 sm:pb-4 lg:flex-row lg:items-end lg:justify-between',
        className,
      )}
    >
      <div className="min-w-0 max-w-3xl space-y-2">
        {eyebrow ? (
          <div className="text-xs leading-5 font-medium tracking-wide text-muted-foreground uppercase">
            {eyebrow}
          </div>
        ) : null}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <TitleComponent className="text-lg leading-7 font-semibold tracking-tight text-balance sm:text-xl">
              {title}
            </TitleComponent>
            {mobileBell ? <MobileNotificationBell /> : null}
          </div>
          {description ? (
            <div className="text-xs leading-5 text-pretty text-muted-foreground">{description}</div>
          ) : null}
        </div>
        {metadata ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs leading-5 text-muted-foreground">
            {metadata}
          </div>
        ) : null}
      </div>
      {actions ? (
        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center lg:justify-end [&_a]:min-h-11 sm:[&_a]:min-h-7 [&_a]:w-full [&_button]:min-h-11 sm:[&_button]:min-h-7 [&_button]:w-full sm:[&_a]:w-auto sm:[&_button]:w-auto">
          {actions}
        </div>
      ) : null}
    </header>
  );
}
