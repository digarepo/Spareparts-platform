import { cn } from '@spareparts/ui';

type Tone = 'neutral' | 'success' | 'warning' | 'destructive' | 'info';

const TONE_CLASSES: Record<Tone, string> = {
  neutral: 'bg-muted text-muted-foreground',
  success: 'bg-success/10 text-success',
  warning: 'bg-warning/10 text-warning',
  destructive: 'bg-destructive/10 text-destructive',
  info: 'bg-info/10 text-info',
};

const STATUS_TONES: Record<string, Tone> = {
  draft: 'neutral',
  published: 'success',
  archived: 'neutral',
  pending: 'warning',
  confirmed: 'info',
  processing: 'info',
  shipped: 'info',
  completed: 'success',
  succeeded: 'success',
  authorized: 'info',
  held: 'info',
  refunded: 'warning',
  delivered: 'success',
  cancelled: 'destructive',
  failed: 'destructive',
  eligible: 'success',
  converted: 'info',
  expired: 'warning',
};

/**
 * Order/product status pill (STOREUI12-035 foundation).
 *
 * @remarks
 * Color is never the only signal — the label always carries meaning.
 */
export function StatusPill({
  status,
  label,
  className,
}: {
  status: string;
  label?: string;
  className?: string;
}) {
  const tone = STATUS_TONES[status.toLowerCase()] ?? 'neutral';
  return (
    <span
      className={cn(
        'inline-flex h-5 items-center rounded-full px-2 text-[0.625rem] font-medium uppercase tracking-wide',
        TONE_CLASSES[tone],
        className,
      )}
    >
      {label ?? status}
    </span>
  );
}
