import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AdminPoliciesListResponseSchema,
  AdminPolicyDetailResponseSchema,
  AdminPolicyHistoryResponseSchema,
  AdminPolicyHistoryEntrySchema,
  AdminPolicyAuditResponseSchema,
  AdminPolicyDiffQuerySchema,
  AdminPolicyDiffResponseSchema,
  type AdminPolicyHistoryResponse,
  type AdminPoliciesListResponse,
  type AdminPolicyDetailResponse,
} from '@spareparts/contracts/admin';
import { diffPolicySnapshots } from '../../policy/policy-diff';
import { AuthService } from '../../auth/auth.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { AuthContext } from '../../prisma/auth-context.extension';
import {
  CART_LIFETIME_DAYS,
  CART_MAX_LINE_QUANTITY,
  DEFAULT_RESERVATION_HOLD_MS,
  ORDER_RESERVATION_HOLD_MS,
  RECONCILIATION_MAX_BATCH_SIZE,
  getCheckoutFinancialPolicy,
  getReconciliationDefaults,
} from '../../policy/operational-policies';

@Injectable()
export class PoliciesAdminService {
  constructor(
    private readonly authService: AuthService,
    private readonly prisma: PrismaService,
  ) {}

  async getAuditEvent(auth: AuthContext, eventId: string) {
    await this.requireViewPermission(auth, 'view:audit');
    const row = await this.prisma.db.policyDeploymentSnapshot.findFirst({ where: { id: eventId } });
    if (!row) throw new NotFoundException('Policy audit record not found');
    return AdminPolicyAuditResponseSchema.parse({
      event: { ...row, recordedAt: row.recordedAt.toISOString() },
    });
  }

  async getDiff(auth: AuthContext, policyId: string, input: unknown) {
    const { policy } = await this.getPolicy(auth, policyId);
    const parsed = AdminPolicyDiffQuerySchema.safeParse(input);
    if (!parsed.success) throw new BadRequestException('Select two different valid versions');
    const resolve = async (id: string) => {
      if (id === 'current')
        return {
          version: { id, label: 'Current effective values', recordedAt: null },
          snapshot: policy,
        };
      const row = await this.prisma.db.policyDeploymentSnapshot.findFirst({
        where: { id, policyId },
      });
      if (!row) throw new NotFoundException('Policy snapshot not found');
      const entry = AdminPolicyHistoryEntrySchema.parse({
        ...row,
        recordedAt: row.recordedAt.toISOString(),
      });
      if (entry.snapshot.id !== policyId) throw new NotFoundException('Policy snapshot not found');
      return {
        version: { id: entry.id, label: entry.deploymentRef, recordedAt: entry.recordedAt },
        snapshot: entry.snapshot,
      };
    };
    const from = await resolve(parsed.data.from);
    const to = await resolve(parsed.data.to);
    return AdminPolicyDiffResponseSchema.parse({
      policyId,
      from: from.version,
      to: to.version,
      changes: diffPolicySnapshots(from.snapshot, to.snapshot),
    });
  }

  async getHistory(
    auth: AuthContext,
    id: string,
    cursor?: string,
  ): Promise<AdminPolicyHistoryResponse> {
    await this.getPolicy(auth, id);
    const store = this.prisma.db.policyDeploymentSnapshot;
    if (cursor && !(await store.findFirst({ where: { id: cursor, policyId: id } }))) {
      throw new NotFoundException('History page not found');
    }
    const rows = await store.findMany({
      where: { policyId: id },
      orderBy: [{ recordedAt: 'desc' }, { id: 'desc' }],
      take: 21,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const entries = rows.slice(0, 20).map((row) => ({
      ...row,
      recordedAt: row.recordedAt.toISOString(),
    }));
    return AdminPolicyHistoryResponseSchema.parse({
      entries,
      hasMore: rows.length > 20,
      nextCursor: rows.length > 20 ? entries.at(-1)!.id : null,
    });
  }

  async listPolicies(auth: AuthContext): Promise<AdminPoliciesListResponse> {
    await this.requireViewPermission(auth);
    return this.catalog();
  }

  async getPolicy(auth: AuthContext, id: string): Promise<AdminPolicyDetailResponse> {
    await this.requireViewPermission(auth);
    const policy = this.catalog().policies.find((item) => item.id === id);
    if (!policy) throw new NotFoundException('Policy not found');
    return AdminPolicyDetailResponseSchema.parse({ policy });
  }

  private async requireViewPermission(auth: AuthContext, extraPermission?: string): Promise<void> {
    if (auth.scope !== 'platform') throw new ForbiddenException('Platform context is required');
    const authorization = await this.authService.getAuthorizationContext(auth.accountId);
    if (extraPermission && !authorization.permissions.includes(extraPermission)) {
      throw new ForbiddenException(`The ${extraPermission} permission is required`);
    }
    if (!authorization.permissions.includes('view:policies')) {
      throw new ForbiddenException('The view:policies permission is required');
    }
  }

  private catalog = getOperationalPolicyCatalog;
}

export function getOperationalPolicyCatalog(): AdminPoliciesListResponse {
  const reconciliation = getReconciliationDefaults();
  const checkoutFinancial = getCheckoutFinancialPolicy();
  const common = { editable: false, changeManagement: 'deployment' } as const;
  return AdminPoliciesListResponseSchema.parse({
    policies: [
      {
        ...common,
        id: 'checkout-tax-treatment',
        name: 'Checkout tax treatment',
        description:
          'Server checkout quotes and new orders use the explicitly configured merchandise tax treatment. In inclusive mode the tax component is already included in merchandise prices and is not charged twice.',
        scope:
          'New checkout quotes and orders. Historical order financial snapshots are preserved unchanged. Production tax policy requires a separate business decision.',
        settings: [
          {
            key: 'priceTaxTreatment',
            label: 'Merchandise price tax treatment',
            value: checkoutFinancial.priceTaxTreatment,
            unit: 'mode',
          },
          {
            key: 'vatRate',
            label: 'VAT rate',
            value: checkoutFinancial.vatRate,
            unit: 'rate',
          },
        ],
      },
      {
        ...common,
        id: 'checkout-shipping',
        name: 'Checkout shipping',
        description:
          'Each seller order uses the configured flat delivery charge unless its merchandise subtotal reaches the configured free delivery threshold. No hidden weight or quantity surcharge is applied.',
        scope:
          'New checkout quotes and orders across sellers. Shipping tax treatment, carrier pricing and production shipping policy remain business decisions.',
        settings: [
          {
            key: 'flatAmount',
            label: 'Flat delivery amount',
            value: checkoutFinancial.shippingFlatAmount,
            unit: 'ETB',
          },
          {
            key: 'freeSubtotalThreshold',
            label: 'Free delivery merchandise threshold',
            value: checkoutFinancial.shippingFreeSubtotalThreshold ?? 'disabled',
            unit: 'ETB',
          },
        ],
      },
      {
        ...common,
        id: 'cart-lifetime',
        name: 'Cart lifetime',
        description: 'Carts expire after a fixed period. Expired carts cannot be checked out.',
        scope: 'New carts across the platform. Existing cart expiry timestamps are unchanged.',
        settings: [
          {
            key: 'lifetimeDays',
            label: 'Cart lifetime',
            value: CART_LIFETIME_DAYS,
            unit: 'days',
          },
        ],
      },
      {
        ...common,
        id: 'cart-quantity',
        name: 'Cart quantity limit',
        description:
          'Each cart line has a maximum requested quantity. Available stock may impose a lower limit.',
        scope: 'Cart line updates across the platform.',
        settings: [
          {
            key: 'maximumLineQuantity',
            label: 'Maximum quantity per line',
            value: CART_MAX_LINE_QUANTITY,
            unit: 'items',
          },
        ],
      },
      {
        ...common,
        id: 'reservation-hold',
        name: 'Default inventory hold',
        description:
          'Inventory reservations receive a default expiry when no explicit expiry is supplied.',
        scope: 'New reservations without an explicit expiry. Existing reservations are unchanged.',
        settings: [
          {
            key: 'defaultHoldMinutes',
            label: 'Default hold duration',
            value: DEFAULT_RESERVATION_HOLD_MS / 60_000,
            unit: 'minutes',
          },
        ],
      },
      {
        ...common,
        id: 'order-reservation-hold',
        name: 'Unconfirmed order hold',
        description:
          'Checkout reservations backing unconfirmed orders expire after this window; the expiry sweep cancels the abandoned order and releases its stock.',
        scope:
          'Orders that remain pending. Confirmed orders no longer expire because the merchant has committed to fulfil them.',
        settings: [
          {
            key: 'orderHoldHours',
            label: 'Unconfirmed order hold duration',
            value: ORDER_RESERVATION_HOLD_MS / 3_600_000,
            unit: 'hours',
          },
        ],
      },
      {
        ...common,
        id: 'payment-reconciliation',
        name: 'Payment reconciliation',
        description:
          'Defaults control the minimum record age and the per-phase selection limit for reconciliation.',
        scope:
          'New reconciliation runs. Per-run settings can override defaults. Each phase uses the batch limit, so a run can process multiple batches.',
        settings: [
          {
            key: 'defaultMinimumAgeMinutes',
            label: 'Default minimum age',
            value: reconciliation.olderThanMinutes,
            unit: 'minutes',
          },
          {
            key: 'defaultBatchLimit',
            label: 'Default per-phase batch limit',
            value: reconciliation.limit,
            unit: 'items',
          },
          {
            key: 'maximumBatchLimit',
            label: 'Maximum per-phase batch limit',
            value: RECONCILIATION_MAX_BATCH_SIZE,
            unit: 'items',
          },
        ],
      },
    ],
  });
}
