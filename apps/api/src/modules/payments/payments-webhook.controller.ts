import { Body, Controller, Headers, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PaymentsService } from './payments.service';

/**
 * Provider webhook boundary.
 *
 * @remarks This endpoint intentionally does not use customer/tenant
 * authentication. Authority is established by provider signature verification
 * before any business payload is trusted or processed.
 */
@ApiTags('payments')
@Controller('payments/webhook')
export class PaymentsWebhookController {
  constructor(private readonly payments: PaymentsService) {}

  @Post()
  receiveWebhook(
    @Body() payload: unknown,
    @Headers('x-payment-signature') signature: string | undefined,
  ) {
    return this.payments.processWebhook(payload, signature);
  }
}
