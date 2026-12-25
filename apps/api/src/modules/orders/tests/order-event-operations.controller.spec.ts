import { describe, expect, it, vi } from 'vitest';

import { OrderEventOperationsController } from '../order-events/order-event-operations.controller';

vi.mock('../../../infrastructure/request-context', () => ({
  getRequestContext: vi.fn(() => ({ correlationId: 'correlation-1' })),
}));

describe('OrderEventOperationsController', () => {
  it('delegates metrics, dead letters, and replay to the operations service', async () => {
    const service = {
      metrics: vi.fn().mockResolvedValue({ backlogDepth: 0 }),
      listDeadLetters: vi.fn().mockResolvedValue({ items: [] }),
      replay: vi.fn().mockResolvedValue({ status: 'pending' }),
    };
    const controller = new OrderEventOperationsController(service as never);
    const auth = { accountId: 'account-1', identityId: 'identity-1', scope: 'platform' };

    await controller.metrics({ auth } as never);
    await controller.deadLetters({ cursor: 'cursor' }, { auth } as never);
    await controller.replay('delivery-1', { reason: 'operator verified recovery' }, {
      auth,
    } as never);

    expect(service.metrics).toHaveBeenCalledWith(auth);
    expect(service.listDeadLetters).toHaveBeenCalledWith({ cursor: 'cursor' }, auth);
    expect(service.replay).toHaveBeenCalledWith(
      'delivery-1',
      { reason: 'operator verified recovery' },
      auth,
      { correlationId: 'correlation-1' },
    );
  });
});
