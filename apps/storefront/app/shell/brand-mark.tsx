import { cn } from '@spareparts/ui/lib/utils';

interface BrandMarkProps {
  size?: 'sm' | 'md';
  className?: string;
}

/**
 * Approved LeMekina symbol plus temporary replaceable text wordmark.
 *
 * The final wordmark typography is intentionally not established here. The
 * split-color text mirrors the approved symbol colors until that wordmark is
 * approved. Both image variants are rendered so the correct asset follows the
 * pre-paint `dark` class, including system theme resolution.
 *
 * @param props - Brand mark sizing and layout options.
 * @returns The approved symbol and split-color temporary wordmark.
 */
export function BrandMark(props: BrandMarkProps) {
  const imageClass = props.size === 'sm' ? 'size-6' : 'size-7';
  const textClass = props.size === 'sm' ? 'text-base' : 'text-lg';

  return (
    <span className={cn('inline-flex items-center gap-2', props.className)}>
      <img
        src="/brand/lemekina-mark-light.svg"
        alt=""
        width="28"
        height="28"
        className={cn(imageClass, 'dark:hidden')}
      />
      <img
        src="/brand/lemekina-mark-dark.svg"
        alt=""
        width="28"
        height="28"
        className={cn(imageClass, 'hidden dark:block')}
      />
      <span className={cn(textClass, 'font-semibold tracking-tight')}>
        <span className="text-foreground">Le</span>
        <span className="text-brand-accent">Mekina</span>
      </span>
    </span>
  );
}
