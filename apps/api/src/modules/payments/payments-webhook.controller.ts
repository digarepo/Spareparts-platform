import { Body, Controller, Headers, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PaymentsService } from './payments.service';

interface RawBodyRequest {
  rawBody?: Buffer;
}

/**
 * Provider webhook boundary.
 *
 * @remarks This endpoint intentionally does not use customer/tenant
 * authentication. Authority is established by provider-native signature
 * verification before any business payload is trusted or processed. The
 * provider-specific path is required for real providers whose payload does not
 * contain the platform's internal provider discriminator.
 */
@ApiTags('payments')
@Controller('payments/webhook')
export class PaymentsWebhookController {
  constructor(private readonly payments: PaymentsService) {}

  /** Sandbox/default webhook endpoint retained for the existing development flow. */
  @Post()
  receiveWebhook(
    @Body() payload: unknown,
    @Headers('x-payment-signature') signature: string | undefined,
    @Req() request: RawBodyRequest,
  ) {
    return this.payments.processWebhook(payload, signature, 'sandbox', request.rawBody);
  }

  /** Telebirr notification endpoint; Telebirr retries any non-200 acknowledgement. */
  @HttpCode(200)
  @Post('telebirr')
  async receiveTelebirrWebhook(
    @Body() payload: unknown,
    @Headers('x-payment-signature') paymentSignature: string | undefined,
    @Req() request: RawBodyRequest,
  ) {
    const result = await this.payments.processWebhook(
      payload,
      paymentSignature,
      'telebirr',
      request.rawBody,
    );
    return {
      success: true,
      duplicate: result.duplicate,
      providerEventId: result.providerEventId,
    };
  }

  /** Provider-native webhook endpoint, for example `/payments/webhook/chapa`. */
  @Post(':provider')
  receiveProviderWebhook(
    @Param('provider') provider: string,
    @Body() payload: unknown,
    @Headers('x-payment-signature') paymentSignature: string | undefined,
    @Headers('x-chapa-signature') chapaSignature: string | undefined,
    @Req() request: RawBodyRequest,
  ) {
    return this.payments.processWebhook(
      payload,
      paymentSignature ?? chapaSignature,
      provider,
      request.rawBody,
    );
  }
}
