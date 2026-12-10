import { describe, expect, it, vi } from 'vitest';

import type { MailProvider } from './mail.provider';
import { MailService } from './mail.service';

function makeService(sendImpl: MailProvider['send']) {
  const create = vi.fn().mockResolvedValue({});
  const service = new MailService({ db: { notificationEvent: { create } } } as never, {
    send: sendImpl,
  });
  return { service, create };
}

describe('MailService', () => {
  it('records a queued event with the provider reference on success', async () => {
    const send = vi.fn().mockResolvedValue({ providerMessageId: 'res-1' });
    const { service, create } = makeService(send);

    const result = await service.send({
      template: 'staff_invite',
      correlationId: 'corr-1',
      message: { to: 'a@b.c', subject: 'Hi', text: 'body' },
    });

    expect(result.status).toBe('queued');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          channel: 'email',
          template: 'staff_invite',
          recipient: 'a@b.c',
          status: 'queued',
          providerMessageId: 'res-1',
          correlationId: 'corr-1',
        }),
      }),
    );
  });

  it('records a failed event and never propagates provider errors', async () => {
    const send = vi.fn().mockRejectedValue(new Error('Resend rejected the message (403)'));
    const { service, create } = makeService(send);

    const result = await service.send({
      template: 'staff_invite',
      message: { to: 'a@b.c', subject: 'Hi', text: 'body' },
    });

    expect(result.status).toBe('failed');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'failed',
          failureReason: expect.stringContaining('Resend'),
        }),
      }),
    );
  });

  it('still returns a result when ledger recording itself fails', async () => {
    const send = vi.fn().mockResolvedValue({ providerMessageId: null });
    const service = new MailService(
      {
        db: { notificationEvent: { create: vi.fn().mockRejectedValue(new Error('db down')) } },
      } as never,
      { send },
    );

    const result = await service.send({
      template: 'staff_invite',
      message: { to: 'a@b.c', subject: 'Hi', text: 'body' },
    });

    expect(result.status).toBe('queued');
  });
});
