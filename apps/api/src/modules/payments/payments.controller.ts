import {
  Body,
  ConflictException,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AuthGuard } from '../../auth/guards/auth.guard';
import { ScopesGuard } from '../../auth/guards/scopes.guard';
import { Scopes } from '../../auth/decorators/scopes.decorator';
import { CustomerContextGuard } from '../carts/customer-context.guard';
import { PaymentsService } from './payments.service';
import { PaymentReconciliationScheduler } from './payment-reconciliation.scheduler';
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
  constructor(
    private readonly payments: PaymentsService,
    private readonly reconciliationScheduler: PaymentReconciliationScheduler,
  ) {}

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

  /** Initiates one customer-facing payment session across order obligations. */
  @Post('sessions')
  @UseGuards(CustomerContextGuard, ScopesGuard)
  @Scopes('customer')
  initiatePaymentSession(
    @Body() body: unknown,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Request() request: AuthenticatedRequest,
  ) {
    return this.payments.initiatePaymentSession({
      customerId: request.user.sub,
      body,
      idempotencyKeyHeader: idempotencyKey,
    });
  }

  /** Lists customer-visible payment sessions covering one order. */
  @Get('sessions/order/:orderId')
  @UseGuards(CustomerContextGuard, ScopesGuard)
  @Scopes('customer')
  getOrderPaymentSessions(@Param('orderId') orderId: string) {
    return this.payments.getOrderPaymentSessions(orderId);
  }

  /** Retrieves one customer-visible payment session. */
  @Get('sessions/:id')
  @UseGuards(CustomerContextGuard, ScopesGuard)
  @Scopes('customer')
  getPaymentSession(@Param('id') id: string) {
    return this.payments.getPaymentSession(id);
  }

  /** Evaluates customer-visible payment coverage for one order obligation. */
  @Get('coverage/order/:orderId')
  @UseGuards(CustomerContextGuard, ScopesGuard)
  @Scopes('customer')
  getOrderCoverage(@Param('orderId') orderId: string) {
    return this.payments.getOrderCoverage(orderId);
  }

  /** Evaluates tenant-visible payment coverage for one tenant obligation. */
  @Get('tenant/coverage/order/:orderId')
  @UseGuards(AuthGuard, ScopesGuard)
  @Scopes('tenant')
  getTenantOrderCoverage(@Param('orderId') orderId: string) {
    return this.payments.getOrderCoverage(orderId);
  }

  /** Lists customer-visible escrow controls for one payment session. */
  @Get('escrow/session/:sessionId')
  @UseGuards(CustomerContextGuard, ScopesGuard)
  @Scopes('customer')
  getSessionEscrowControls(@Param('sessionId') sessionId: string) {
    return this.payments.getSessionEscrowControls(sessionId);
  }

  /** Releases escrow to the tenant under explicit platform authority. */
  @Post('escrow/:id/release')
  @UseGuards(AuthGuard, ScopesGuard)
  @Scopes('platform')
  releaseEscrow(
    @Param('id') id: string,
    @Body() body: unknown,
    @Request() request: AuthenticatedRequest,
  ) {
    return this.payments.resolveEscrow({
      escrowId: id,
      action: 'release',
      actorId: request.user.sub,
      body,
    });
  }

  /** Returns escrow to the customer under explicit platform authority. */
  @Post('escrow/:id/return')
  @UseGuards(AuthGuard, ScopesGuard)
  @Scopes('platform')
  returnEscrow(
    @Param('id') id: string,
    @Body() body: unknown,
    @Request() request: AuthenticatedRequest,
  ) {
    return this.payments.resolveEscrow({
      escrowId: id,
      action: 'return',
      actorId: request.user.sub,
      body,
    });
  }

  /** Lists bounded durable coverage projections for platform finance operations. */
  @Get('reconciliation/coverage')
  @UseGuards(AuthGuard, ScopesGuard)
  @Scopes('platform')
  listCoverageProjections(
    @Query('tenantId') tenantId?: string,
    @Query('coverageStatus') coverageStatus?: string,
    @Query('limit') limit?: string,
  ) {
    return this.payments.listCoverageProjections({ tenantId, coverageStatus, limit });
  }

  /** Runs one bounded provider-verification reconciliation pass under platform authority. */
  @Post('reconciliation/run')
  @UseGuards(AuthGuard, ScopesGuard)
  @Scopes('platform')
  async runPaymentReconciliation(@Body() body: unknown) {
    const result = await this.reconciliationScheduler.runWithDistributedLock(body);
    if (!result) {
      throw new ConflictException('Another payment reconciliation pass is already running');
    }
    return result;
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
