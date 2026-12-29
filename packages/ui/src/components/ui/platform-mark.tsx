/**
 * The LeMekina platform mark: original LM monogram geometry from the brand
 * kit flat masters. The navy L inverts to white in dark mode while the
 * amber M is constant, matching the kit duotone and duotone-reversed
 * variants. Rendered inline so theme switching is instant and no asset
 * serving or cache behavior is involved. The circular merchant identity is
 * a separate concern and never uses this mark.
 */

export function PlatformMark({
  size = 24,
  className = '',
  title,
}: {
  /** Rendered edge length in pixels; geometry scales losslessly. */
  size?: number;
  className?: string;
  /** Accessible name when the mark is meaningful alone; omit when decorative beside a wordmark. */
  title?: string;
}) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 104 104"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={className}
    >
      <g transform="translate(2 0)">
        <path
          className="fill-[#10243A] dark:fill-white"
          fillRule="evenodd"
          d="M10.00000 92.00000 L10.00195 92.12305 L10.00781 92.24219 L10.01758 92.35742 L10.03125 92.46875 L10.04883 92.57617 L10.07031 92.67969 L10.09570 92.77930 L10.12500 92.87500 L10.15820 92.96680 L10.19531 93.05469 L10.23633 93.13867 L10.28125 93.21875 L10.33008 93.29492 L10.38281 93.36719 L10.43945 93.43555 L10.50000 93.50000 L10.56445 93.56055 L10.63281 93.61719 L10.70508 93.66992 L10.78125 93.71875 L10.86133 93.76367 L10.94531 93.80469 L11.03320 93.84180 L11.12500 93.87500 L11.22070 93.90430 L11.32031 93.92969 L11.42383 93.95117 L11.53125 93.96875 L11.64258 93.98242 L11.75781 93.99219 L11.87695 93.99805 L12.00000 94.00000 L70.00000 94.00000 L88.23810 94.00000 L69.19048 74.00000 L30.00000 74.00000 L30.00000 32.85000 L11.05172 12.95431 L12.50000 11.57500 L11.00000 10.00000 L10.00000 10.00000 L10.00000 27.00000 L10.00000 92.00000 Z"
        />
        <path fill="#F59E0B" fillRule="evenodd" d="M13.94828 10.19569 L30.00000 27.05000 L30.00000 27.00000 L50.00000 48.00000 L70.00000 31.00000 L70.00000 69.05000 L90.00000 90.05000 L90.00000 74.00000 L90.00000 12.00000 L89.99805 11.87695 L89.99219 11.75781 L89.98242 11.64258 L89.96875 11.53125 L89.95117 11.42383 L89.92969 11.32031 L89.90430 11.22070 L89.87500 11.12500 L89.84180 11.03320 L89.80469 10.94531 L89.76367 10.86133 L89.71875 10.78125 L89.66992 10.70508 L89.61719 10.63281 L89.56055 10.56445 L89.50000 10.50000 L89.43555 10.43945 L89.36719 10.38281 L89.29492 10.33008 L89.21875 10.28125 L89.13867 10.23633 L89.05469 10.19531 L88.96680 10.15820 L88.87500 10.12500 L88.77930 10.09570 L88.67969 10.07031 L88.57617 10.04883 L88.46875 10.03125 L88.35742 10.01758 L88.24219 10.00781 L88.12305 10.00195 L88.00000 10.00000 L70.00000 10.00000 L50.00000 31.00000 L30.00000 10.00000 L11.00000 10.00000 L12.50000 11.57500 L13.94828 10.19569 Z" />
      </g>
    </svg>
  );
}

/** Platform mark paired with the LeMekina wordmark for navbars and footers. */
export function PlatformBrand({
  size = 24,
  className = '',
  wordmarkClassName = '',
}: {
  size?: number;
  className?: string;
  wordmarkClassName?: string;
}) {
  return (
    <span className={`inline-flex items-center gap-2 ${className}`}>
      <PlatformMark size={size} />
      <span className={`font-semibold tracking-tight ${wordmarkClassName}`}>LeMekina</span>
    </span>
  );
}
