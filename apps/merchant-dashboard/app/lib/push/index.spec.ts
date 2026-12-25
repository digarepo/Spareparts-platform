// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest';

import { detectPushSupport } from './index';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function stubNavigator(overrides: Record<string, unknown>) {
  const base = {
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64) Chrome/120.0',
    platform: 'Linux x86_64',
    maxTouchPoints: 0,
  };
  Object.defineProperty(window, 'navigator', {
    value: { ...window.navigator, ...base, ...overrides },
    configurable: true,
  });
}

function stubSupportApis(present: boolean) {
  if (present) {
    Object.defineProperty(window, 'PushManager', { value: class {}, configurable: true });
    Object.defineProperty(window, 'Notification', {
      value: { permission: 'default', requestPermission: async () => 'granted' },
      configurable: true,
    });
    Object.defineProperty(window.navigator, 'serviceWorker', {
      value: { register: async () => ({}), getRegistration: async () => undefined },
      configurable: true,
    });
  }
}

function stubMatchMedia(standaloneMatches: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    value: (query: string) =>
      ({
        matches: query === '(display-mode: standalone)' ? standaloneMatches : false,
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
    configurable: true,
  });
}

describe('detectPushSupport', () => {
  it('reports supported for secure desktop browsers with push APIs', () => {
    stubNavigator({});
    stubSupportApis(true);
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    expect(detectPushSupport()).toBe('supported');
  });

  it('requires Home Screen installation on iOS Safari', () => {
    stubNavigator({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1',
      platform: 'iPhone',
    });
    stubSupportApis(true);
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    stubMatchMedia(false);
    expect(detectPushSupport()).toBe('ios-requires-installation');
  });

  it('accepts installed iOS PWAs as supported', () => {
    stubNavigator({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1',
      platform: 'iPhone',
    });
    stubSupportApis(true);
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    stubMatchMedia(true);
    expect(detectPushSupport()).toBe('supported');
  });

  it('reports unsupported browsers without push APIs', () => {
    stubNavigator({});
    Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
    delete (window as { PushManager?: unknown }).PushManager;
    delete (window as { Notification?: unknown }).Notification;
    expect(detectPushSupport()).toBe('unsupported-browser');
  });
});
