import { Body, Controller, Get, Headers, Param, Post, Request, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { CustomerContextGuard } from '../carts/customer-context.guard';
import { PaymentsService } from './payments.service';
import type { AuthenticatedRequest } from '../../types/request.types';

/**
 * Customer and tenant payment read/initiation boundary.
 *
 * @remarks Payment initiation is customer-authority driven and obligation
 * scoped. Amounts and tenant ownership are always derived/validated from the
 * server-side order, never trusted from the client.
 */
@ApiTags('payments')
@Controller('payments')
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  /** Initiates payment for one existing order obligation. */
  @Post('intents')
  @UseGuards(CustomerContextGuard, ScopesGuard)
  @Scopes('customer')
  initiatePayment(
    @Body() body: unknown,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Request() request: AuthenticatedRequest,
  ) {
    return this.payments.initiatePayment({
      customerId: request.user.sub,
      body,
      idempotencyKeyHeader: idempotencyKey,
    });
  }

  /** Lists customer-visible payments for one order. */
  @Get('order/:orderId')
  @UseGuards(CustomerContextGuard, ScopesGuard)
  @Scopes('customer')
  getOrderPayments(@Param('orderId') orderId: string) {
    return this.payments.getOrderPayments(orderId);
  }

  /** Retrieves one tenant-scoped payment for merchant observability. */
  @Get('tenant/:id')
  @UseGuards(AuthGuard, ScopesGuard)
  @Scopes('tenant')
  getTenantPayment(@Param('id') id: string) {
    return this.payments.getPayment(id);
  }

  /** Retrieves one customer-visible payment. */
  @Get(':id')
  @UseGuards(CustomerContextGuard, ScopesGuard)
  @Scopes('customer')
  getPayment(@Param('id') id: string) {
    return this.payments.getPayment(id);
  }
}
