import type { ReactNode } from 'react';

import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
} from '@spareparts/ui/components/ui/card';
import { cn } from '@spareparts/ui/lib/utils';

interface AdminCardProps {
  title?: string;
  description?: ReactNode;
  icon?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  tone?: 'default' | 'muted';
  className?: string;
  contentClassName?: string;
}

export function AdminCard({
  title,
  description,
  icon,
  action,
  children,
  footer,
  tone = 'default',
  className,
  contentClassName,
}: AdminCardProps) {
  const hasHeader = Boolean(title || description || icon || action);

  return (
    <Card className={cn('min-w-0', tone === 'muted' && 'bg-muted/55', className)}>
      {hasHeader ? (
        <CardHeader>
          {action ? (
            <CardAction className="[&_a]:min-h-11 [&_button]:min-h-11">{action}</CardAction>
          ) : null}
          <div className="flex min-w-0 items-start gap-3">
            {icon ? (
              <div
                aria-hidden="true"
                className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-muted-foreground"
              >
                {icon}
              </div>
            ) : null}
            <div className="min-w-0 space-y-1">
              {title ? (
                <h3 className="text-base leading-snug font-semibold tracking-tight text-balance">
                  {title}
                </h3>
              ) : null}
              {description ? (
                <CardDescription className="leading-6 text-pretty">{description}</CardDescription>
              ) : null}
            </div>
          </div>
        </CardHeader>
      ) : null}
      {children ? (
        <CardContent className={cn('leading-6', contentClassName)}>{children}</CardContent>
      ) : null}
      {footer ? (
        <CardFooter className="text-sm leading-6 text-muted-foreground">{footer}</CardFooter>
      ) : null}
    </Card>
  );
}
