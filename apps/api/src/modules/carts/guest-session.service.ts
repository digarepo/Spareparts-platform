import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { AuthContextManager } from '../../prisma/auth-context.extension';

/**
 * Guest cart session service.
 *
 * @remarks
 * - **Scope:** Guest possession lifecycle for storefront carts.
 * - **Authority:** Delegates to the `app.*` SECURITY DEFINER bootstrap
 *   functions (`create_guest_session`, `resolve_guest_session`) under the
 *   anonymous pre-auth boundary — the same pattern as IAM bootstrap.
 * - **Invariants:** The plaintext token is returned exactly once; only its
 *   SHA-256 hash persists. Resolution grants ONLY the synthetic guest
 *   customer context (`guest:<id>`) — never account, tenant, or other
 *   carts' access.
 * - **Transport:** the token travels in the `x-cart-session` header and is
 *   stored client-side. An HttpOnly cookie is not viable while the API and
 *   storefront are on different origins without TLS; the token's blast
 *   radius is limited to that guest's carts/orders.
 */
@Injectable()
export class GuestSessionService {
  private readonly logger = new Logger(GuestSessionService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Mints a guest session via the database bootstrap function.
   *
   * @returns The plaintext token (shown once), synthetic customer id, expiry
   */
  async createSession(): Promise<{ token: string; customerId: string; expiresAt: Date }> {
    const rows = await AuthContextManager.withPreAuthContext(
      'customer',
      undefined,
      () =>
        this.prisma.db.$queryRaw<Array<{ token: string; customerId: string; expiresAt: Date }>>`
        SELECT * FROM app.create_guest_session()
      `,
    );

    const row = rows[0];
    if (!row) {
      throw new Error('Guest session bootstrap returned no row');
    }

    this.logger.log(`Guest session created for customer context: ${row.customerId}`);
    return row;
  }

  /**
   * Resolves a possession token to its guest customer context.
   *
   * @param token - Opaque `x-cart-session` token
   * @returns The guest customer id, or null when unknown/expired
   */
  async resolveSession(token: string): Promise<string | null> {
    const rows = await AuthContextManager.withPreAuthContext(
      'customer',
      undefined,
      () =>
        this.prisma.db.$queryRaw<Array<{ customerId: string }>>`
        SELECT * FROM app.resolve_guest_session(${token})
      `,
    );

    const customerId = rows[0]?.customerId ?? null;
    if (!customerId) {
      this.logger.debug('Guest session token did not resolve');
    }
    return customerId;
  }
}
