import { Badge } from '@spareparts/ui/components/ui/badge';

import { formatAuditOutcomeLabel, getAuditOutcomeTone, type AuditOutcomeTone } from '@/lib/audit';

interface AuditOutcomeBadgeProps {
  outcome?: string | null;
  className?: string;
}

const toneVariants = {
  success: 'success',
  error: 'destructive',
  warning: 'warning',
  neutral: 'neutral',
} as const satisfies Record<AuditOutcomeTone, string>;

export function AuditOutcomeBadge({ outcome, className }: AuditOutcomeBadgeProps) {
  return (
    <Badge variant={toneVariants[getAuditOutcomeTone(outcome)]} className={className}>
      {formatAuditOutcomeLabel(outcome)}
    </Badge>
  );
}
