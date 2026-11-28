import { useId, type ReactNode } from 'react';

import { cn } from '@spareparts/ui/lib/utils';

interface AdminSectionProps {
  children: ReactNode;
  title?: string;
  description?: ReactNode;
  actions?: ReactNode;
  id?: string;
  className?: string;
  contentClassName?: string;
}

export function AdminSection({
  children,
  title,
  description,
  actions,
  id,
  className,
  contentClassName,
}: AdminSectionProps) {
  const generatedHeadingId = useId();
  const headingId = id ?? generatedHeadingId;
  const hasHeader = Boolean(title || description || actions);

  return (
    <section
      aria-labelledby={title ? headingId : undefined}
      className={cn('flex flex-col gap-4 sm:gap-5', className)}
    >
      {hasHeader ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="min-w-0 max-w-3xl space-y-1.5">
            {title ? (
              <h2
                id={headingId}
                className="text-lg leading-7 font-semibold tracking-tight sm:text-xl"
              >
                {title}
              </h2>
            ) : null}
            {description ? (
              <div className="text-sm leading-6 text-pretty text-muted-foreground">
                {description}
              </div>
            ) : null}
          </div>
          {actions ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2 [&_a]:min-h-11 [&_button]:min-h-11">
              {actions}
            </div>
          ) : null}
        </div>
      ) : null}
      <div className={cn('min-w-0', contentClassName)}>{children}</div>
    </section>
  );
}
