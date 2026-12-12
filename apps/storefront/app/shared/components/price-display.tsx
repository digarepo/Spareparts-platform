import { formatMoney } from '../../lib/format';
import { cn } from '@spareparts/ui/lib/utils';

/**
 * Consistent price rendering (Domain J display convention).
 *
 * @remarks
 * - Never renders a fabricated price: missing/invalid → em dash.
 * - `strikethrough` marks an observed (stale) cart price next to truth.
 */
export function PriceDisplay({
  amount,
  className,
  muted,
  strikethrough,
}: {
  amount: string | number | undefined | null;
  className?: string;
  muted?: boolean;
  strikethrough?: boolean;
}) {
  return (
    <span
      className={cn(
        'font-semibold whitespace-nowrap tabular-nums',
        muted && 'font-normal text-muted-foreground',
        strikethrough && 'text-muted-foreground line-through',
        className,
      )}
    >
      {formatMoney(amount)}
    </span>
  );
}
