/**
 * Provides the merchant mobile shell footer composition contract.
 *
 * @remarks
 * - **Scope:** merchant-dashboard mobile shell.
 * - **Authority:** the active route decides whether a contextual action bar
 *   exists; the shell alone owns layout and navigation chrome.
 * - **Invariants:** composition uses a portal into the shell-owned host
 *   element, so live workflow state in footers never causes registration
 *   loops and unmounting a route removes its footer automatically.
 */

import { createContext, useContext, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** Host element the shell provides for route-owned footers. */
export const MerchantMobileFooterHostContext = createContext<HTMLElement | null>(null);

/**
 * Portals a contextual footer into the mobile shell's footer region.
 *
 * @param props - Component props.
 * @param props.children - The footer composition, typically a ContextActionBar.
 * @returns A portal into the shell footer host, or the children inline when
 *   no host exists (desktop shell).
 *
 * @remarks
 * The footer renders outside the scrollable content region so the primary
 * action stays put while content scrolls and rests above the software
 * keyboard through the shell's viewport tracking. Rendered output still
 * belongs to the calling route's React tree, so hooks, state and context
 * behave exactly as if the bar were inline. Outside the mobile shell (the
 * desktop layout provides no footer host) the children render inline so the
 * workflow's primary action never disappears at desktop widths.
 */
export function MerchantMobileFooter({ children }: { children: ReactNode }) {
  const host = useContext(MerchantMobileFooterHostContext);
  if (!host) return <>{children}</>;
  return createPortal(children, host);
}
