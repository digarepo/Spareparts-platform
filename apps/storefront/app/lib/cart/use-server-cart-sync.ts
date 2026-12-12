import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';

import { normalizeApiError } from '../api';
import { useCustomer } from '../auth/customer-context';
import type { CartValidationReport, ServerCartView, SyncLineOutcome } from '../contracts';
import type { CartLine, StaleLineDiff } from './cart-model';
import {
  guestMergeStateVersion,
  isGuestCartMergeBlocking,
  subscribeGuestMergeState,
} from './guest-merge-state';
import {
  staleDiffsFromServerCart,
  staleDiffsFromValidation,
  syncLinesToServer,
  validateServerCart,
} from './server-cart';

/**
 * Synchronizes local cart intent to the authoritative server cart and keeps
 * a fresh validation report for the current line set.
 *
 * @remarks
 * - Sync requests are serialized so rapid edits cannot complete out of
 *   order; the final queued snapshot is always the newest local intent.
 * - Local lines are never mutated here. Diffs expose where server truth
 *   diverges and require explicit customer reconciliation.
 * - `retryKey` can be incremented by callers to retry after a failure
 *   without requiring a cart mutation.
 */
export function useServerCartSync(lines: CartLine[], hydrated: boolean, retryKey = 0) {
  const { status: authStatus, session } = useCustomer();
  const [serverCart, setServerCart] = useState<ServerCartView | null>(null);
  const [validation, setValidation] = useState<CartValidationReport | null>(null);
  const [syncOutcomes, setSyncOutcomes] = useState<SyncLineOutcome[]>([]);
  const [staleDiffs, setStaleDiffs] = useState<StaleLineDiff[]>([]);
  const [syncError, setSyncError] = useState<unknown>(null);
  const [checking, setChecking] = useState(false);
  const syncQueue = useRef<Promise<void>>(Promise.resolve());
  const authOwnerKey =
    authStatus === 'authenticated' && session
      ? `customer:${session.accountId}`
      : authStatus === 'loading'
        ? 'pending'
        : 'guest';

  // Guest-to-account conversion gate: `PUT /carts/lines` is a full-replacement
  // sync, so it must not run while a cart merge for this account is owed or in
  // flight. Running it early would overwrite the merged server cart with
  // pre-merge local intent and silently destroy merged content. The gate is
  // computed synchronously, so it is already closed on the first render of a
  // sign-in transition before any effect fires.
  useSyncExternalStore(subscribeGuestMergeState, guestMergeStateVersion, () => 0);
  const mergeBlocking =
    authStatus === 'authenticated' && session ? isGuestCartMergeBlocking(session.accountId) : false;

  useEffect(() => {
    if (!hydrated || authOwnerKey === 'pending') return;

    if (mergeBlocking) {
      // Server cart ownership is mid-transition; any prior validation was
      // computed against the pre-merge cart and is not authoritative. Clearing
      // it keeps checkout honestly blocked until the post-merge sync completes.
      setServerCart(null);
      setValidation(null);
      setSyncOutcomes([]);
      setStaleDiffs([]);
      setSyncError(null);
      setChecking(false);
      return;
    }

    if (lines.length === 0) {
      setServerCart(null);
      setValidation(null);
      setSyncOutcomes([]);
      setStaleDiffs([]);
      setSyncError(null);
      setChecking(false);
      return;
    }

    let cancelled = false;
    const snapshot = lines.map((line) => ({ ...line }));

    const synchronize = async (): Promise<void> => {
      setChecking(true);
      try {
        const synced = await syncLinesToServer(snapshot);
        const report = await validateServerCart();
        if (cancelled) return;

        const validationDiffs = staleDiffsFromValidation(report.lines, snapshot);
        const snapshotDiffs = staleDiffsFromServerCart(synced.cart, snapshot);
        const merged = new Map<string, StaleLineDiff>();
        for (const diff of snapshotDiffs) merged.set(diff.lineId, diff);
        // Validation drift is newer than the sync snapshot and wins ties.
        for (const diff of validationDiffs) merged.set(diff.lineId, diff);

        setServerCart(synced.cart);
        setValidation(report);
        setSyncOutcomes(synced.outcomes);
        setStaleDiffs([...merged.values()]);
        setSyncError(null);
      } catch (error) {
        if (cancelled) return;
        setSyncError(normalizeApiError(error));
        setValidation(null);
        setStaleDiffs([]);
      } finally {
        if (!cancelled) setChecking(false);
      }
    };

    syncQueue.current = syncQueue.current.catch(() => undefined).then(synchronize);
    return () => {
      cancelled = true;
    };
  }, [lines, hydrated, retryKey, authOwnerKey, mergeBlocking]);

  const unsyncedOutcomes = useMemo(
    () => syncOutcomes.filter((outcome) => outcome.outcome !== 'synced'),
    [syncOutcomes],
  );

  return {
    serverCart,
    validation,
    syncOutcomes,
    unsyncedOutcomes,
    staleDiffs,
    syncError,
    checking,
    hasDiffs: staleDiffs.length > 0 || unsyncedOutcomes.length > 0,
    serverReady: validation !== null && syncError === null,
  };
}
