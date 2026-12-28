// @vitest-environment jsdom

/**
 * Regression coverage for the eaten-pagination-click defect: the bottom
 * navigation previously hid on input focus alone, so a pointerdown that
 * blurred a search field re-rendered the footer mid-gesture and the
 * pointerup landed on the reappearing navigation instead of the target.
 * The navigation may only hide while a real software keyboard is open
 * (editing focus plus a meaningful visual-viewport shrink).
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MobileShell } from '@spareparts/ui/components/ui/mobile-shell';
import {
  BottomNavigation,
  BottomNavigationItem,
} from '@spareparts/ui/components/ui/bottom-navigation';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
const originalViewport = Object.getOwnPropertyDescriptor(window, 'visualViewport');

function mockViewport(height: number) {
  const target = new EventTarget() as EventTarget & {
    height: number;
    offsetTop: number;
    scale: number;
    width: number;
  };
  target.height = height;
  target.offsetTop = 0;
  target.scale = 1;
  target.width = window.innerWidth;
  Object.defineProperty(window, 'visualViewport', { value: target, configurable: true });
  return target;
}

function renderShell() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => {
    root.render(
      <MobileShell
        header={null}
        footer={
          <BottomNavigation>
            <BottomNavigationItem label="Home" icon={<svg />} />
          </BottomNavigation>
        }
      >
        <input aria-label="Search" />
      </MobileShell>,
    );
  });
  return container;
}

function shellOf(container: HTMLElement) {
  return container.querySelector<HTMLElement>('.group\\/shell');
}

function navOf(container: HTMLElement) {
  return container.querySelector<HTMLElement>('nav[aria-label="Primary"]');
}

describe('MobileShell keyboard-aware navigation', () => {
  beforeEach(() => {
    mockViewport(window.innerHeight);
  });

  afterEach(async () => {
    for (const root of roots.splice(0)) {
      await act(async () => {
        root.unmount();
      });
    }
    document.body.innerHTML = '';
    if (originalViewport) {
      Object.defineProperty(window, 'visualViewport', originalViewport);
    } else {
      delete (window as { visualViewport?: unknown }).visualViewport;
    }
  });

  it('keeps the navigation visible when a field is focused without a keyboard shrink', async () => {
    const viewport = mockViewport(window.innerHeight);
    const container = renderShell();
    const input = container.querySelector('input');
    expect(input).not.toBeNull();

    await act(async () => {
      input?.focus();
      document.dispatchEvent(new FocusEvent('focusin'));
      viewport.dispatchEvent(new Event('resize'));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
    });

    expect(shellOf(container)?.dataset.editing).not.toBe('true');
    expect(navOf(container)).not.toBeNull();
  });

  it('hides the navigation while a real software keyboard shrinks the viewport', async () => {
    const viewport = mockViewport(window.innerHeight - 300);
    const container = renderShell();
    const input = container.querySelector('input');

    await act(async () => {
      input?.focus();
      document.dispatchEvent(new FocusEvent('focusin'));
      viewport.dispatchEvent(new Event('resize'));
    });

    expect(shellOf(container)?.dataset.editing).toBe('true');
  });

  it('restores stable layout after the field blurs', async () => {
    const viewport = mockViewport(window.innerHeight);
    const container = renderShell();
    const input = container.querySelector('input');

    await act(async () => {
      input?.focus();
      document.dispatchEvent(new FocusEvent('focusin'));
      viewport.dispatchEvent(new Event('resize'));
    });
    await act(async () => {
      input?.blur();
      document.dispatchEvent(new FocusEvent('focusout'));
      await new Promise((resolve) => setTimeout(resolve, 100));
    });

    expect(shellOf(container)?.dataset.editing).not.toBe('true');
  });
});
