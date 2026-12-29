/**
 * Durable retry identity for governed merchant operations.
 *
 * @remarks
 * One logical operation (one sale, one receipt, one count) carries one
 * caller-stable ULID. The identity survives retries, re-renders and page
 * reloads so a repeated submission can never double-apply a stock effect.
 * It is cleared only after the server confirms the outcome.
 */

import { useCallback, useEffect, useState } from 'react';
import { ulid } from 'ulid';

import { useMerchantAuth } from '../auth';

const operationIdPattern = /^[0-9A-HJKMNP-TV-Z]{26}$/;

type OperationStorage = Pick<Storage, 'getItem' | 'removeItem' | 'setItem'>;

/** Reads or creates the durable retry identity for one operator operation draft. */
export function resolvePersistentOperationId(
  storage: OperationStorage,
  key: string,
  createId: () => string = ulid,
): string {
  try {
    const existing = storage.getItem(key);
    if (existing && operationIdPattern.test(existing)) return existing;
    const created = createId();
    storage.setItem(key, created);
    return created;
  } catch {
    return createId();
  }
}

/** Clears retry identity only after the server confirms the operation outcome. */
export function clearPersistentOperationId(storage: OperationStorage, key: string): void {
  try {
    storage.removeItem(key);
  } catch {
    // Storage may be unavailable in hardened or private browsing contexts.
  }
}

/**
 * Provides the durable operation identity for one governed operation draft,
 * scoped by kind, actor and target so concurrent drafts never share identity.
 */
export function usePersistentOperationId(kind: string, targetId: string) {
  const { state } = useMerchantAuth();
  const actorScope =
    state.status === 'authenticated'
      ? `${state.user.tenantId ?? 'tenant'}:${state.user.accountId}`
      : 'unauthenticated';
  const storageKey = `spareparts:merchant:physical-inventory-operation:${kind}:${actorScope}:${targetId}`;
  const readOperationId = useCallback(
    () =>
      typeof window === 'undefined'
        ? ulid()
        : resolvePersistentOperationId(window.localStorage, storageKey),
    [storageKey],
  );
  const [operationId, setOperationId] = useState(readOperationId);

  useEffect(() => {
    setOperationId(readOperationId());
  }, [readOperationId]);

  const clearOperationId = useCallback(() => {
    if (typeof window !== 'undefined') {
      clearPersistentOperationId(window.localStorage, storageKey);
    }
  }, [storageKey]);
  const startNewOperationId = useCallback(() => {
    const nextOperationId = ulid();
    if (typeof window !== 'undefined') {
      try {
        window.localStorage.setItem(storageKey, nextOperationId);
      } catch {
        // Storage may be unavailable in hardened or private browsing contexts.
      }
    }
    setOperationId(nextOperationId);
  }, [storageKey]);

  return { clearOperationId, operationId, startNewOperationId };
}
