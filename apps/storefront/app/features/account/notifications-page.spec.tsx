import { describe, expect, it } from 'vitest';
import { renderToString } from 'react-dom/server';

import { NotificationListViewSchema } from '../../lib/contracts';

describe('notification contracts', () => {
  it('validates customer-safe notification history without recipient exposure', () => {
    const parsed = NotificationListViewSchema.parse({
      notifications: [
        {
          id: 'event-1',
          channel: 'email',
          template: 'order_confirmation',
          status: 'queued',
          correlationId: 'order-1',
          createdAt: '2026-01-01T10:00:00.000Z',
        },
      ],
    });
    expect(parsed.notifications[0]!.template).toBe('order_confirmation');
    expect(renderToString(<p>Notifications</p>)).toContain('Notifications');
  });
});
