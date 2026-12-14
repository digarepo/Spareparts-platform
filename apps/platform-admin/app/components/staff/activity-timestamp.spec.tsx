// @vitest-environment jsdom

import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActivityTimestamp } from '@spareparts/ui/components/ui/activity-timestamp';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

describe('activity timestamp lifecycle', () => {
  afterEach(() => vi.useRealTimers());
  it('updates relative labels as time passes and retains the exact ISO and full timestamp', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-30T12:00:00Z'));
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
      await act(async () => root.render(<ActivityTimestamp value="2026-11-30T12:00:00Z" />));
      expect(container.textContent).toBe('Just now');
      const time = container.querySelector('time')!;
      expect(time.dateTime).toBe('2026-11-30T12:00:00.000Z');
      expect(time.title).toContain('30 Nov 2026');
      await act(async () => vi.advanceTimersByTime(60_000));
      expect(container.textContent).toBe('A minute ago');
      await act(async () => vi.advanceTimersByTime(60_000));
      expect(container.textContent).toBe('2 minutes ago');
      expect(container.textContent).not.toMatch(/online|active now/i);
      vi.setSystemTime(new Date('2026-11-30T12:02:30Z'));
      await act(async () => root.render(<ActivityTimestamp value="2026-11-30T12:02:30Z" />));
      expect(container.textContent).toBe('Just now');
      expect(vi.getTimerCount()).toBe(1);
    } finally {
      await act(async () => root.unmount());
    }
    expect(vi.getTimerCount()).toBe(0);
  });
});
