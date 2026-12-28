/**
 * Shared scroll-position restoration for merchant shell scrollers.
 *
 * @remarks
 * - **Scope:** merchant-dashboard mobile shell container and desktop window.
 * - **Invariants:** restoration never fights the user — any direct scroll
 *   input cancels pending retries; zero targets apply immediately without
 *   retry; retries stop as soon as the content is tall enough for the
 *   remembered position to stick, or after a bounded deadline.
 */

/**
 * Applies a remembered scroll position to a scrollable element, retrying
 * while asynchronously loaded content grows tall enough to accept it.
 *
 * @param node - The scrolling element.
 * @param target - The remembered scroll offset in pixels.
 * @returns A cleanup function cancelling pending retries and listeners.
 */
export function restoreElementScroll(node: HTMLElement, target: number): () => void {
  if (target <= 0) {
    node.scrollTop = 0;
    return () => {};
  }
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
  };
  // Direct input means the user has taken control of the position; pending
  // restoration must yield immediately.
  node.addEventListener('touchstart', cancel, { passive: true });
  node.addEventListener('wheel', cancel, { passive: true });
  node.addEventListener('pointerdown', cancel, { passive: true });

  const deadline = performance.now() + 2500;
  const apply = () => {
    if (cancelled) return;
    node.scrollTop = target;
    // Applied once the offset sticks; otherwise the content is still too
    // short (async list data) and the retry continues until the deadline.
    if (node.scrollTop >= target - 1) return;
    if (performance.now() < deadline) window.setTimeout(apply, 60);
  };
  apply();

  return () => {
    cancelled = true;
    node.removeEventListener('touchstart', cancel);
    node.removeEventListener('wheel', cancel);
    node.removeEventListener('pointerdown', cancel);
  };
}
