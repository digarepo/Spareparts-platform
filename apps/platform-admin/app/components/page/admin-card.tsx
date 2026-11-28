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

/**
 * Renders a reusable administrative summary or detail card using shared UI card primitives.
 *
 * @param props - Component props.
 * @param props.title - Optional card title rendered with subsection heading semantics.
 * @param props.description - Optional explanatory card description.
 * @param props.icon - Optional decorative icon displayed beside the title.
 * @param props.action - Optional card-level action.
 * @param props.children - Optional detailed card body content.
 * @param props.footer - Optional supporting or reference metadata.
 * @param props.tone - Optional visual tone for the card surface.
 * @param props.className - Optional additional classes for the card element.
 * @param props.contentClassName - Optional additional classes for the content area.
 * @returns A design-system card with consistent spacing, typography, and semantic hierarchy.
 *
 * @remarks
 * The card is presentation-only. Operational trust states such as stale or degraded data
 * must be supplied explicitly by the calling route.
 */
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
