import { Button, type ButtonProps } from '@spareparts/ui/components/ui/button';
import { cn } from '@spareparts/ui/lib/utils';

/**
 * Canonical admin button: one sizing contract for every action in the shell.
 *
 * @remarks
 * - Text buttons: `min-h-11` on touch layouts (44px minimum target),
 *   `sm:min-h-7` on desktop to match the compact `mira` density.
 * - Icon buttons (`size="icon*"`): square `size-11 sm:size-7` so the target
 *   stays square instead of stretching vertically.
 * - Callers keep layout classes (`w-full`, `flex-1`, margins); height
 *   utilities belong here and must not be re-specified at call sites.
 */
export function MerchantButton({ className, size, ...props }: ButtonProps) {
  const isIcon = typeof size === 'string' && size.startsWith('icon');
  return (
    <Button
      size={size}
      className={cn(isIcon ? 'size-11 sm:size-7' : 'min-h-11 sm:min-h-7', className)}
      {...props}
    />
  );
}
