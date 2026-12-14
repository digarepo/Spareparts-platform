/**
 * Reports viewport width against the shared responsive sidebar breakpoint.
 *
 * @remarks
 * - **Scope:** shared responsive UI behavior.
 * - **Authority:** the browser viewport and `matchMedia` change events.
 * - **Invariants:** the hook is hydration-safe, listener-clean, and free of application-specific navigation policy.
 */

import * as React from 'react';

const MOBILE_BREAKPOINT = 768;

/**
 * Reports whether the viewport is below the shared shadcn mobile breakpoint.
 *
 * @param breakpoint - Exclusive desktop breakpoint in pixels; defaults to the shadcn 768px breakpoint.
 * @returns `true` when the viewport width is below the breakpoint.
 *
 * @remarks
 * The initial server/static render returns `false`; the value is corrected after hydration.
 */
export function useIsMobile(breakpoint = MOBILE_BREAKPOINT) {
  const [isMobile, setIsMobile] = React.useState<boolean | undefined>(undefined);

  React.useEffect(() => {
    if (typeof window.matchMedia !== 'function') {
      setIsMobile(window.innerWidth < breakpoint);
      return undefined;
    }

    const mediaQueryList = window.matchMedia(`(max-width: ${breakpoint - 1}px)`);
    const onChange = () => {
      setIsMobile(window.innerWidth < breakpoint);
    };
    mediaQueryList.addEventListener('change', onChange);
    setIsMobile(window.innerWidth < breakpoint);
    return () => mediaQueryList.removeEventListener('change', onChange);
  }, [breakpoint]);

  return !!isMobile;
}
