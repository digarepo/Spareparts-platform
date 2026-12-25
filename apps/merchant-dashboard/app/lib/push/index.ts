/**
 * Browser-side web push enrollment lifecycle.
 *
 * @remarks
 * - Subscription is always opt-in and user-initiated.
 * - iOS requires the app installed to the Home Screen before the push
 *   permission can even be requested; detection here drives the guidance UI
 *   and never silently pretends enrollment succeeded.
 * - The browser admits one subscription per origin, so enrollment always
 *   reuses the existing browser subscription when present and the server
 *   upsert reassigns endpoint ownership to the current account.
 */

export type PushSupportState =
  | 'supported'
  | 'unsupported-browser'
  | 'ios-requires-installation'
  | 'insecure-context';

export function detectPushSupport(): PushSupportState {
  if (typeof window === 'undefined') return 'unsupported-browser';
  if (!window.isSecureContext) return 'insecure-context';
  const hasApi =
    'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (!hasApi) return 'unsupported-browser';

  const isIos =
    /iPad|iPhone|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (isIos) {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as { standalone?: boolean }).standalone === true;
    if (!standalone) return 'ios-requires-installation';
  }
  return 'supported';
}

function base64UrlToUint8Array(value: string): Uint8Array {
  const padding = '='.repeat((4 - (value.length % 4)) % 4);
  const base64 = (value + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const output = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) {
    output[index] = raw.charCodeAt(index);
  }
  return output;
}

export async function registerPushServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  } catch {
    return null;
  }
}

export interface BrowserPushEnrollment {
  endpoint: string;
  keys: { p256dh: string; auth: string };
  expirationTime: string | null;
}

function bufferToBase64Url(buffer: ArrayBuffer | null): string {
  if (!buffer) return '';
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return window.btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Performs the browser half of enrollment: service worker, permission, and
 * the browser-level subscription. Never throws for a denied permission; the
 * caller renders the denial state instead.
 */
export async function enrollBrowserPush(input: {
  vapidPublicKey: string;
}): Promise<
  | { kind: 'enrolled'; enrollment: BrowserPushEnrollment }
  | { kind: 'permission-denied' }
  | { kind: 'permission-dismissed' }
  | { kind: 'failed'; reason: string }
> {
  const registration = await registerPushServiceWorker();
  if (!registration) return { kind: 'failed', reason: 'service-worker-unavailable' };

  const permission = await Notification.requestPermission();
  if (permission === 'denied') return { kind: 'permission-denied' };
  if (permission !== 'granted') return { kind: 'permission-dismissed' };

  try {
    const existing = await registration.pushManager.getSubscription();
    const subscription =
      existing ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: base64UrlToUint8Array(input.vapidPublicKey) as BufferSource,
      }));
    const p256dh = subscription.getKey('p256dh');
    const auth = subscription.getKey('auth');
    if (!p256dh || !auth) return { kind: 'failed', reason: 'missing-subscription-keys' };
    return {
      kind: 'enrolled',
      enrollment: {
        endpoint: subscription.endpoint,
        keys: { p256dh: bufferToBase64Url(p256dh), auth: bufferToBase64Url(auth) },
        expirationTime: subscription.expirationTime
          ? new Date(subscription.expirationTime).toISOString()
          : null,
      },
    };
  } catch {
    return { kind: 'failed', reason: 'subscribe-rejected' };
  }
}

/**
 * Best-effort browser-side unsubscribe used during sign-out. Server-side
 * removal happens through the API first; this releases the browser slot so
 * a different account on the same device never inherits the subscription.
 */
export async function unsubscribeBrowserPush(): Promise<void> {
  if (!('serviceWorker' in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    await subscription?.unsubscribe();
  } catch {
    // best effort only
  }
}

/** Reads the current browser subscription endpoint, or null. */
export async function currentBrowserPushEndpoint(): Promise<string | null> {
  if (!('serviceWorker' in navigator)) return null;
  try {
    const registration = await navigator.serviceWorker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    return subscription?.endpoint ?? null;
  } catch {
    return null;
  }
}
