/**
 * Tracks the browser visual viewport for keyboard-aware mobile layouts.
 *
 * @remarks
 * - **Scope:** shared mobile interaction infrastructure.
 * - **Authority:** the browser `visualViewport` object with `innerHeight` fallback.
 * - **Invariants:** never manipulates scroll position or zoom; pinch-zoomed
 *   sessions (scale != 1) suppress all keyboard inference; no keyboard height
 *   is ever hardcoded — everything derives from the live viewport.
 */

import * as React from 'react';

export interface VisualViewportState {
  /** Current visual viewport height in CSS pixels. */
  height: number;
  /** Visual viewport vertical offset within the layout viewport. */
  offsetTop: number;
  /** True when a text-editing element has focus. */
  editing: boolean;
  /**
   * True when an editing session coincides with a real software keyboard:
   * the visual viewport is meaningfully shorter than the layout viewport.
   * Focus alone (hardware keyboards, emulators, assistive input) never sets
   * this, so consumers must not restructure layout on `editing` alone.
   */
  keyboardOpen: boolean;
  /** True when the viewport is pinch-zoomed (scale significantly differs from 1). */
  zoomed: boolean;
}

const EDITING_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

function isEditingElement(element: Element | null): boolean {
  if (!element) return false;
  if (!EDITING_TAGS.has(element.tagName)) {
    return (element as HTMLElement).isContentEditable === true;
  }
  if (element.tagName === 'INPUT') {
    const type = (element as HTMLInputElement).type;
    return !['checkbox', 'radio', 'file', 'button', 'submit', 'range', 'color'].includes(type);
  }
  return true;
}

/**
 * Minimum visual-viewport shrink before a focused field counts as a software
 * keyboard session. Software keyboards remove well over a hundred pixels;
 * browser chrome collapses and accessory bars stay well under this.
 */
const KEYBOARD_SHRINK_PX = 120;

function readViewport(editing: boolean): VisualViewportState {
  if (typeof window === 'undefined') {
    return { height: 0, offsetTop: 0, editing, keyboardOpen: false, zoomed: false };
  }
  const viewport = window.visualViewport;
  const height = viewport?.height ?? window.innerHeight;
  const zoomed = viewport ? Math.abs(viewport.scale - 1) > 0.02 : false;
  return {
    height,
    offsetTop: viewport?.offsetTop ?? 0,
    editing,
    keyboardOpen: editing && !zoomed && window.innerHeight - height > KEYBOARD_SHRINK_PX,
    zoomed,
  };
}

/**
 * Subscribes to visual viewport changes and focus state for keyboard-aware layouts.
 *
 * @returns Live viewport dimensions, editing state and zoom state.
 *
 * @remarks
 * The hook listens to `visualViewport` resize/scroll, window resize as a
 * fallback for older engines, and document focusin/focusout. The focusout
 * re-evaluation is delayed by 80ms so input-to-input focus transitions do not
 * flicker the editing state. Pinch-zoomed sessions still update dimensions but
 * consumers must not infer keyboard presence from height changes while zoomed.
 * Keyboard presence requires both editing focus and a meaningful viewport
 * shrink; focus alone must never collapse navigation layout.
 */
export function useVisualViewport(): VisualViewportState {
  const [state, setState] = React.useState<VisualViewportState>(() => readViewport(false));

  React.useEffect(() => {
    let focusTimer: ReturnType<typeof setTimeout> | undefined;

    const update = () => {
      setState(readViewport(isEditingElement(document.activeElement)));
    };
    const onFocusOut = () => {
      clearTimeout(focusTimer);
      focusTimer = setTimeout(update, 80);
    };

    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', onFocusOut);
    update();

    return () => {
      clearTimeout(focusTimer);
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, []);

  return state;
}
