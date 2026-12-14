import { describe, expect, it, vi } from 'vitest';

import { NotificationsController } from './notifications.controller';

describe('NotificationsController', () => {
  it('returns only delivery events addressed to the authenticated identity email', async () => {
    const createdAt = new Date('2026-01-01T10:00:00.000Z');
    const notificationEvent = {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'event-1',
          channel: 'email',
          template: 'order_confirmation',
          status: 'queued',
          correlationId: 'order-1',
          createdAt,
        },
      ]),
    };
    const prisma = {
      db: {
        identity: { findUnique: vi.fn().mockResolvedValue({ email: 'customer@example.com' }) },
        notificationEvent,
      },
    };
    const controller = new NotificationsController(prisma as never);

    const result = await controller.list({ user: { identityId: 'identity-1' } } as never);

    expect(notificationEvent.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { recipient: { equals: 'customer@example.com', mode: 'insensitive' } },
        take: 50,
      }),
    );
    expect(result.notifications[0]).toMatchObject({
      id: 'event-1',
      template: 'order_confirmation',
      correlationId: 'order-1',
      createdAt: createdAt.toISOString(),
    });
    expect(result.notifications[0]).not.toHaveProperty('recipient');
  });
});
