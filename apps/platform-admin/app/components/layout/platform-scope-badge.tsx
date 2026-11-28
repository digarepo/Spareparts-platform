import { ShieldCheck } from 'lucide-react';

import { Badge } from '@spareparts/ui/components/ui/badge';
import { cn } from '@spareparts/ui/lib/utils';

interface PlatformScopeBadgeProps {
  className?: string;
}

/**
 * Renders the permanent platform-scope indicator required in the admin shell header.
 *
 * @param props - Component props.
 * @param props.className - Optional additional classes for layout integration.
 * @returns A non-interactive badge identifying the administrative authority scope.
 *
 * @remarks
 * The indicator is intentionally textual as well as visual so scope is never conveyed
 * by color or iconography alone.
 */
export function PlatformScopeBadge({ className }: PlatformScopeBadgeProps) {
  return (
    <Badge
      variant="secondary"
      className={cn(
        'h-8 shrink-0 gap-1.5 px-2.5 text-xs font-semibold whitespace-nowrap sm:px-3 sm:text-sm',
        className,
      )}
    >
      <ShieldCheck aria-hidden="true" className="size-4" />
      <span>Platform Scope</span>
    </Badge>
  );
}
