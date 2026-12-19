import { MetricsHooks } from '../../../infrastructure/observability';
import { describe, expect, it, vi } from 'vitest';
import { IdempotencyState } from '../../../shared/services/idempotency.service';
import { PaymentsService } from '../payments.service';

const payload = {
  provider: 'sandbox',
  providerEventId: 'evt-redis-pointer',
  eventType: 'provider.unsupported',
  occurredAt: new Date().toISOString(),
  payload: {},
};

describe('payment webhook Redis replay pointer validation', () => {
  it('does not trust a poisoned Redis pointer and continues authoritative processing', async () => {
    const repository = repositoryDouble(null);
    const service = serviceWith(repository, {
      state: IdempotencyState.SUCCESS,
      reference: { type: 'payment_provider_event', id: 'inbox-poisoned' },
      timestamp: Date.now(),
    });

    const result = await service.processWebhook(payload, 'signature', 'sandbox');

    expect(result).toEqual({
      accepted: true,
      duplicate: false,
      providerEventId: payload.providerEventId,
    });
    expect(repository.insertProviderEvent).toHaveBeenCalledOnce();
    expect(repository.markProviderEventObserved).toHaveBeenCalledWith('inbox-1');
  });

  it('honors a Redis pointer only when Postgres confirms exact completed inbox state', async () => {
    const repository = repositoryDouble({ id: 'inbox-1', processed: true });
    const service = serviceWith(repository, {
      state: IdempotencyState.SUCCESS,
      reference: { type: 'payment_provider_event', id: 'inbox-1' },
      timestamp: Date.now(),
    });

    const result = await service.processWebhook(payload, 'signature', 'sandbox');

    expect(result).toEqual({
      accepted: true,
      duplicate: true,
      providerEventId: payload.providerEventId,
    });
    expect(repository.findProcessedProviderEvent).toHaveBeenCalledWith({
      id: 'inbox-1',
      provider: 'sandbox',
      providerEventId: payload.providerEventId,
    });
    expect(repository.insertProviderEvent).not.toHaveBeenCalled();
  });
});

function repositoryDouble(completion: { id: string; processed: boolean } | null) {
  return {
    findProcessedProviderEvent: vi.fn(async () => completion),
    insertProviderEvent: vi.fn(async () => ({ id: 'inbox-1', duplicate: false })),
    markProviderEventObserved: vi.fn(async () => undefined),
    findSessionForWebhook: vi.fn(async () => null),
    findAttemptForWebhook: vi.fn(async () => null),
  };
}

function serviceWith(repository: unknown, cachedResult: unknown): PaymentsService {
  const provider = {
    name: 'sandbox',
    verifyWebhookSignature: () => true,
    normalizeWebhook: (value: unknown) => value,
  };
  return new PaymentsService(
    {} as never,
    repository as never,
    { get: () => provider, paymentsDisabled: () => false } as never,
    {} as never,
    {
      withLock: async (_key: string, _ttl: number, operation: () => Promise<unknown>) =>
        await operation(),
    } as never,
    {
      getResult: async () => cachedResult,
      saveSuccessReference: async () => undefined,
    } as never,
    new MetricsHooks(),
  );
}
