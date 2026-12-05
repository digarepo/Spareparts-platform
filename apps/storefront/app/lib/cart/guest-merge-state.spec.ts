// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';

import {
  beginGuestCartMerge,
  guestCartMergePhase,
  isGuestCartMergeBlocking,
  resetGuestCartMergeState,
  settleGuestCartMergeFailed,
  settleGuestCartMergeSucceeded,
} from './guest-merge-state';

function plantGuestToken(token = 'guest-token-1') {
  window.localStorage.setItem('sf.cartSession', token);
  window.localStorage.setItem(
    'sf.cartSession.expiresAt',
    new Date(Date.now() + 60 * 60 * 1000).toISOString(),
  );
}

describe('guest cart merge state', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetGuestCartMergeState();
  });

  it('does not block the sync gate when no guest possession token exists', () => {
    expect(isGuestCartMergeBlocking('acc-1')).toBe(false);
  });

  it('does not block the gate for an expired stored token', () => {
    window.localStorage.setItem('sf.cartSession', 'stale-token');
    window.localStorage.setItem(
      'sf.cartSession.expiresAt',
      new Date(Date.now() - 1000).toISOString(),
    );
    expect(isGuestCartMergeBlocking('acc-1')).toBe(false);
  });

  it('blocks the gate synchronously for a required merge before any effect runs', () => {
    plantGuestToken();
    // No record exists yet: this is the exact state of the first render of a
    // sign-in transition, so the full-replacement sync must already be held.
    expect(guestCartMergePhase('acc-1', 'guest-token-1')).toBe('required');
    expect(isGuestCartMergeBlocking('acc-1')).toBe(true);
  });

  it('keeps the gate closed while in flight and opens it on success or failure', () => {
    plantGuestToken();
    expect(beginGuestCartMerge('acc-1', 'guest-token-1')).toBe(true);
    expect(isGuestCartMergeBlocking('acc-1')).toBe(true);
    expect(beginGuestCartMerge('acc-1', 'guest-token-1')).toBe(false);

    settleGuestCartMergeSucceeded('acc-1', 'guest-token-1', {
      requiresValidation: false,
      absorbed: true,
    });
    expect(isGuestCartMergeBlocking('acc-1')).toBe(false);
    expect(guestCartMergePhase('acc-1', 'guest-token-1')).toBe('succeeded');
  });

  it('opens the gate on failure so ordinary guest cart behavior resumes', () => {
    plantGuestToken();
    beginGuestCartMerge('acc-1', 'guest-token-1');
    settleGuestCartMergeFailed('acc-1', 'guest-token-1');
    expect(isGuestCartMergeBlocking('acc-1')).toBe(false);
    expect(guestCartMergePhase('acc-1', 'guest-token-1')).toBe('failed');
  });

  it('re-arms exactly one attempt per transition after a reset', () => {
    plantGuestToken();
    beginGuestCartMerge('acc-1', 'guest-token-1');
    settleGuestCartMergeSucceeded('acc-1', 'guest-token-1', {
      requiresValidation: false,
      absorbed: true,
    });
    expect(guestCartMergePhase('acc-1', 'guest-token-1')).toBe('succeeded');

    // Sign-out transition: records are cleared so the next sign-in re-arms.
    resetGuestCartMergeState();
    expect(guestCartMergePhase('acc-1', 'guest-token-1')).toBe('required');
    expect(isGuestCartMergeBlocking('acc-1')).toBe(true);
  });

  it('scopes attempts per account so a different customer is never skipped', () => {
    plantGuestToken();
    beginGuestCartMerge('acc-1', 'guest-token-1');
    settleGuestCartMergeSucceeded('acc-1', 'guest-token-1', {
      requiresValidation: false,
      absorbed: true,
    });
    expect(guestCartMergePhase('acc-2', 'guest-token-1')).toBe('required');
  });
});
