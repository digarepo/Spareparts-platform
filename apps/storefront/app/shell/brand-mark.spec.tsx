// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { BrandMark } from './brand-mark';

describe('BrandMark', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  function render(ui: React.ReactElement = <BrandMark />) {
    act(() => {
      root.render(ui);
    });
  }

  it('renders both approved symbol assets with theme-specific visibility classes', () => {
    render();

    const light = container.querySelector('img[src="/brand/lemekina-mark-light.svg"]');
    const dark = container.querySelector('img[src="/brand/lemekina-mark-dark.svg"]');

    expect(light?.getAttribute('alt')).toBe('');
    expect(light?.className).toContain('dark:hidden');
    expect(dark?.getAttribute('alt')).toBe('');
    expect(dark?.className).toContain('hidden');
    expect(dark?.className).toContain('dark:block');
  });

  it('renders the temporary wordmark as foreground Le and brand-accent Mekina', () => {
    render();

    const le = container.querySelector('.text-foreground');
    const mekina = container.querySelector('.text-brand-accent');

    expect(container.textContent).toBe('LeMekina');
    expect(le?.textContent).toBe('Le');
    expect(mekina?.textContent).toBe('Mekina');
  });

  it('supports accessible naming from a parent control without named decorative images', () => {
    render(
      <a href="/" aria-label="LeMekina home">
        <BrandMark />
      </a>,
    );

    const link = container.querySelector('a');
    const images = Array.from(container.querySelectorAll('img'));

    expect(link?.getAttribute('aria-label')).toBe('LeMekina home');
    expect(images).toHaveLength(2);
    expect(images.every((image) => image.getAttribute('alt') === '')).toBe(true);
    expect(link?.textContent).toBe('LeMekina');
  });
});
