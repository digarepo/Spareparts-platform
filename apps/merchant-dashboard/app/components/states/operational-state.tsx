import { useId, type ReactNode } from 'react';

import { cn } from '@spareparts/ui/lib/utils';

export type OperationalStateTone = 'neutral' | 'warning' | 'error' | 'info';

interface OperationalStateProps {
  title: string;
  description: string;
  eyebrow?: string;
  detail?: string;
  action?: ReactNode;
  icon?: ReactNode;
  tone?: OperationalStateTone;
  compact?: boolean;
  titleAs?: 'h1' | 'h2';
  className?: string;
}

const toneClasses: Record<OperationalStateTone, string> = {
  neutral: 'border-border bg-muted text-muted-foreground',
  info: 'border-primary/25 bg-primary/10 text-primary',
  warning: 'border-warning-border bg-warning text-warning-foreground',
  error: 'border-destructive/25 bg-destructive/10 text-destructive',
};

export function OperationalState({
  title,
  description,
  eyebrow = 'Platform administration',
  detail,
  action,
  icon,
  tone = 'neutral',
  compact = false,
  titleAs,
  className,
}: OperationalStateProps) {
  const titleId = useId();
  const TitleComponent = titleAs ?? (compact ? 'h2' : 'h1');

  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        'flex w-full items-center justify-center px-4 py-5 sm:px-6 lg:px-8',
        compact ? 'min-h-0' : 'min-h-[calc(100dvh-3rem)]',
        className,
      )}
    >
      <div className="w-full max-w-xl rounded-xl border border-border bg-card p-4 text-card-foreground shadow-sm sm:p-5">
        <div className="flex flex-col gap-4">
          <div className="flex items-start gap-4">
            {icon ? (
              <div
                aria-hidden="true"
                className={cn(
                  'flex size-8 shrink-0 items-center justify-center rounded-md border [&_svg:not([class*=size-])]:size-4',
                  toneClasses[tone],
                )}
              >
                {icon}
              </div>
            ) : null}
            <div className="min-w-0 flex-1 space-y-3">
              <p className="text-xs font-medium tracking-wide text-muted-foreground">{eyebrow}</p>
              <div className="space-y-2">
                <TitleComponent
                  id={titleId}
                  className="text-lg font-semibold tracking-tight sm:text-xl"
                >
                  {title}
                </TitleComponent>
                <p className="text-xs leading-5 text-muted-foreground">{description}</p>
              </div>
            </div>
          </div>

          {detail ? (
            <p className="rounded-xl border border-border bg-muted px-3 py-2 font-mono text-xs leading-5 break-all text-muted-foreground">
              {detail}
            </p>
          ) : null}

          {action ? (
            <div className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center">{action}</div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
