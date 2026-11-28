import { cn } from '@spareparts/ui/lib/utils';

import { formatAuditOutcomeLabel, getAuditOutcomeTone, type AuditOutcomeTone } from '@/lib/audit';

interface AuditOutcomeBadgeProps {
  outcome?: string | null;
  className?: string;
}

const toneClasses: Record<AuditOutcomeTone, string> = {
  success: 'border-primary/25 bg-primary/10 text-primary',
  error: 'border-destructive/25 bg-destructive/10 text-destructive',
  warning: 'border-warning-border bg-warning text-warning-foreground',
  neutral: 'border-border bg-muted text-muted-foreground',
};

export function AuditOutcomeBadge({ outcome, className }: AuditOutcomeBadgeProps) {
  const tone = getAuditOutcomeTone(outcome);

  return (
    <span
      className={cn(
        'inline-flex min-h-6 w-fit items-center rounded-full border px-2.5 py-0.5 text-xs leading-5 font-medium',
        toneClasses[tone],
        className,
      )}
    >
      {formatAuditOutcomeLabel(outcome)}
    </span>
  );
}
