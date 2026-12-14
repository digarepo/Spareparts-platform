import {
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  GuestCartMergeResponseSchema,
  GuestConversionRequestSchema,
  GuestOrderClaimResponseSchema,
  type GuestCartMergeResponse,
  type GuestOrderClaimResponse,
} from '@spareparts/contracts/customer';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager, type AuthContext } from '../../prisma/auth-context.extension';

/**
 * Authenticated customer guest-conversion authority.
 *
 * @remarks
 * Scope is persistent customer Accounts only. The cart guest-context guard is
 * deliberately not used here, so a guest token can never authenticate as an
 * account. `x-cart-session` is a second credential passed only to narrow
 * SECURITY DEFINER functions and is never logged or persisted. Row selection,
 * eligibility, locking, ownership changes, and audit insertion happen
 * atomically inside the database functions. Payment amounts, provider
 * references, lifecycle state, and immutable guest attribution are not
 * rewritten.
 */
@Injectable()
export class GuestConversionService {
  /**
   * Creates the conversion service.
   *
   * @param prisma - Prisma service whose deferred RLS transactions set the verified customer context.
   */
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Merges all active carts owned by the token-resolved guest into the
   * verified customer's carts.
   *
   * @param input - Strict empty request payload.
   * @param auth - Verified customer JWT/cookie-derived context.
   * @param guestToken - Plaintext possession token from `x-cart-session`.
   * @param correlationId - Server/request correlation reference.
   * @returns Contract-validated merge result.
   */
  async mergeGuestCart(
    input: unknown,
    auth: AuthContext,
    guestToken: string,
    correlationId: string,
  ): Promise<GuestCartMergeResponse> {
    GuestConversionRequestSchema.parse(input ?? {});
    return await this.executeConversion(
      async (tx) => {
        const rows = await tx.$queryRaw<Array<{ result: unknown }>>`
          SELECT app.merge_guest_cart(
            ${guestToken},
            ${auth.accountId},
            ${auth.identityId},
            ${correlationId}
          ) AS result`;
        return GuestCartMergeResponseSchema.parse(parseJsonValue(rows[0]?.result));
      },
      auth,
      { operation: 'cart_merge', guestToken, correlationId },
    );
  }

  /**
   * Claims the bounded server-selected set of currently guest-owned orders
   * whose checkout contact email matches the verified account identity email.
   *
   * @param input - Strict empty request payload.
   * @param auth - Verified customer JWT/cookie-derived context.
   * @param guestToken - Plaintext possession token from `x-cart-session`.
   * @param correlationId - Server/request correlation reference.
   * @returns Contract-validated claim result.
   */
  async claimGuestOrders(
    input: unknown,
    auth: AuthContext,
    guestToken: string,
    correlationId: string,
  ): Promise<GuestOrderClaimResponse> {
    GuestConversionRequestSchema.parse(input ?? {});
    return await this.executeConversion(
      async (tx) => {
        const rows = await tx.$queryRaw<Array<{ result: unknown }>>`
          SELECT app.claim_guest_orders(
            ${guestToken},
            ${auth.accountId},
            ${auth.identityId},
            ${correlationId}
          ) AS result`;
        return GuestOrderClaimResponseSchema.parse(parseJsonValue(rows[0]?.result));
      },
      auth,
      { operation: 'order_claim', guestToken, correlationId },
    );
  }

  /**
   * Executes one database conversion inside the verified customer RLS transaction.
   *
   * @param operation - Transactional conversion invocation.
   * @param auth - Verified customer context.
   * @param attempt - Credential-derived audit attempt metadata.
   * @param attempt.operation - Conversion operation being attempted.
   * @param attempt.guestToken - Plaintext possession token used only inside the transaction.
   * @param attempt.correlationId - Server/request correlation reference.
   * @returns Contract-validated conversion result.
   */
  private async executeConversion<T>(
    operation: (tx: Prisma.TransactionClient) => Promise<T>,
    auth: AuthContext,
    attempt: { operation: 'cart_merge' | 'order_claim'; guestToken: string; correlationId: string },
  ): Promise<T> {
    try {
      return await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
        return await operation(txUnknown as Prisma.TransactionClient);
      });
    } catch (error) {
      await this.recordFailureBestEffort(error, auth, attempt);
      throw mapConversionError(error);
    }
  }

  /**
   * Writes expected denial evidence after the mutating transaction rolls back.
   * Failure audit is deliberately best-effort: audit persistence must never
   * convert an already correct fail-closed denial into a success or mask the
   * original authorization outcome.
   *
   * @param error - Original conversion error.
   * @param auth - Verified customer context.
   * @param attempt - Credential-derived audit attempt metadata.
   * @param attempt.operation - Conversion operation being attempted.
   * @param attempt.guestToken - Plaintext possession token used only inside the transaction.
   * @param attempt.correlationId - Server/request correlation reference.
   */
  private async recordFailureBestEffort(
    error: unknown,
    auth: AuthContext,
    attempt: { operation: 'cart_merge' | 'order_claim'; guestToken: string; correlationId: string },
  ): Promise<void> {
    const reason = conversionFailureReason(error);
    if (!reason) return;
    try {
      await AuthContextManager.withRlsTransaction(this.prisma.db, async (txUnknown) => {
        const tx = txUnknown as Prisma.TransactionClient;
        await tx.$executeRaw`
          SELECT app.record_guest_conversion_failure(
            ${attempt.operation},
            ${attempt.guestToken},
            ${auth.accountId},
            ${auth.identityId},
            ${reason},
            ${attempt.correlationId}
          )`;
      });
    } catch {
      // Best-effort denial evidence; the original denial remains authoritative.
    }
  }
}

function conversionFailureReason(error: unknown): string | null {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes('GUEST_CONVERSION_UNAUTHENTICATED')) return 'invalid_guest_session';
  if (message.includes('GUEST_CONVERSION_UNVERIFIED')) return 'email_unverified';
  if (message.includes('GUEST_CONVERSION_EMAIL_MISMATCH')) return 'contact_email_mismatch';
  if (message.includes('GUEST_CONVERSION_CONFLICT')) return 'conversion_conflict';
  if (message.includes('GUEST_CONVERSION_FORBIDDEN')) return 'conversion_forbidden';
  return null;
}

function parseJsonValue(value: unknown): unknown {
  if (typeof value === 'string') return JSON.parse(value);
  return value;
}

function mapConversionError(error: unknown): Error {
  if (error instanceof HttpException) return error;
  const message = error instanceof Error ? error.message : String(error);

  if (message.includes('GUEST_CONVERSION_UNAUTHENTICATED')) {
    return new UnauthorizedException({
      code: 'UNAUTHORIZED',
      message: 'Invalid or expired cart session',
      details: { reason: 'invalid_guest_session' },
    });
  }
  if (message.includes('GUEST_CONVERSION_UNVERIFIED')) {
    return new ForbiddenException({
      code: 'FORBIDDEN',
      message: 'Verify your email before claiming guest orders',
      details: { reason: 'email_unverified' },
    });
  }
  if (message.includes('GUEST_CONVERSION_EMAIL_MISMATCH')) {
    return new ForbiddenException({
      code: 'FORBIDDEN',
      message: 'Guest order contact email does not match the verified account email',
      details: { reason: 'contact_email_mismatch' },
    });
  }
  if (message.includes('GUEST_CONVERSION_CONFLICT')) {
    return new ConflictException({
      code: 'CONFLICT',
      message: 'Guest conversion conflicts with current customer state',
      details: { reason: 'conversion_conflict' },
    });
  }
  if (message.includes('GUEST_CONVERSION_FORBIDDEN')) {
    return new ForbiddenException({
      code: 'FORBIDDEN',
      message: 'Guest conversion is not available for this customer',
      details: { reason: 'conversion_forbidden' },
    });
  }

  return error instanceof Error ? error : new Error('Guest conversion failed');
}
