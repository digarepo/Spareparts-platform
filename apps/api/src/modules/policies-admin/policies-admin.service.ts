import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import {
  AdminPoliciesListResponseSchema,
  AdminPolicyDetailResponseSchema,
  type AdminPoliciesListResponse,
  type AdminPolicyDetailResponse,
} from '@spareparts/contracts/admin';
import { AuthService } from '../../auth/auth.service';
import type { AuthContext } from '../../prisma/auth-context.extension';
import {
  CART_LIFETIME_DAYS,
  CART_MAX_LINE_QUANTITY,
  DEFAULT_RESERVATION_HOLD_MS,
  RECONCILIATION_MAX_BATCH_SIZE,
  getReconciliationDefaults,
} from '../../policy/operational-policies';

@Injectable()
export class PoliciesAdminService {
  constructor(private readonly authService: AuthService) {}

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

  private async requireViewPermission(auth: AuthContext): Promise<void> {
    if (auth.scope !== 'platform') throw new ForbiddenException('Platform context is required');
    const authorization = await this.authService.getAuthorizationContext(auth.accountId);
    if (!authorization.permissions.includes('view:policies')) {
      throw new ForbiddenException('The view:policies permission is required');
    }
  }

  private catalog(): AdminPoliciesListResponse {
    const reconciliation = getReconciliationDefaults();
    const common = { editable: false, changeManagement: 'deployment' } as const;
    return AdminPoliciesListResponseSchema.parse({
      policies: [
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
          scope:
            'New reservations without an explicit expiry. Existing reservations are unchanged.',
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
}
