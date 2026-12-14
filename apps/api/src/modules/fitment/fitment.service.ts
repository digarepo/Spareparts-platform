import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type {
  RequestContext,
  Vehicle,
  VehicleCreateRequest,
  VehicleUpdateRequest,
  FitmentEdge,
  FitmentEdgeDeclareRequest,
  FitmentEvaluationState,
  FitmentConflict,
  PartNumber,
  PartNumberDeclareRequest,
  CustomerVehicle,
  CustomerVehicleSaveRequest,
} from '@spareparts/contracts';
import { normalizePartNumber } from '@spareparts/contracts';

import { FitmentRepository } from './fitment.repository';

type VehicleRow = {
  id: string;
  make: string;
  model: string;
  generation: string;
  yearStart: number;
  yearEnd: number;
  marketVariant: string;
  createdAt: Date;
  updatedAt: Date;
};

type EdgeRow = {
  id: string;
  productId: string;
  vehicleId: string;
  kind: string;
  yearStart: number | null;
  yearEnd: number | null;
  source: string;
  note: string | null;
  createdAt: Date;
  updatedAt: Date;
  vehicle: VehicleRow;
};

function mapVehicle(row: VehicleRow): Vehicle {
  return {
    id: row.id,
    make: row.make,
    model: row.model,
    generation: row.generation,
    yearStart: row.yearStart,
    yearEnd: row.yearEnd,
    marketVariant: row.marketVariant,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

function mapEdge(row: EdgeRow): FitmentEdge {
  return {
    id: row.id,
    productId: row.productId,
    vehicleId: row.vehicleId,
    kind: row.kind as FitmentEdge['kind'],
    yearStart: row.yearStart,
    yearEnd: row.yearEnd,
    source: row.source as FitmentEdge['source'],
    note: row.note,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    vehicle: mapVehicle(row.vehicle),
  };
}

/**
 * Whether two edge scopes overlap on the same vehicle. An unconstrained
 * scope covers the whole definition span and therefore overlaps everything;
 * two constrained scopes overlap when their year ranges intersect.
 */
function scopesOverlap(
  a: { yearStart: number | null; yearEnd: number | null },
  b: { yearStart: number | null; yearEnd: number | null },
): boolean {
  if (a.yearStart === null || b.yearStart === null) return true;
  return a.yearStart <= (b.yearEnd ?? b.yearStart) && b.yearStart <= (a.yearEnd ?? a.yearStart);
}

/**
 * Whether an edge covers a buyer query. Unconstrained edges cover the whole
 * vehicle. Constrained edges can only confirm when the buyer supplied a
 * year inside the subrange: without a year they remain unconfirmed rather
 * than silently broadening, per Domain AO section 5.2.
 */
function edgeCovers(
  edge: { yearStart: number | null; yearEnd: number | null },
  year?: number,
): boolean {
  if (edge.yearStart === null) return true;
  if (year === undefined) return false;
  return year >= edge.yearStart && year <= (edge.yearEnd ?? edge.yearStart);
}

/**
 * Returns the tenant id from a request context or throws. Tenant fitment
 * methods are only reachable through ActiveTenantGuard, so an absent tenant
 * binding is an invariant violation rather than a client error.
 */
function requireTenantId(ctx: RequestContext): string {
  if (!ctx.tenantId) {
    throw new BadRequestException('Tenant context is required for fitment operations');
  }
  return ctx.tenantId;
}

/**
 * Fitment domain service (Domain AO).
 *
 * @remarks
 * - **Authority:** enforces the blueprint truth rules above the RLS boundary:
 *   subrange containment, exclusion precedence, conflict surfacing, and the
 *   three-state buyer evaluation. Edges are only ever created here through
 *   accountable declarations.
 * - **Invariants:** the absence of edges is unconfirmed, never incompatible;
 *   constrained edges never evaluate as fit without a buyer year.
 */
@Injectable()
export class FitmentService {
  private readonly logger = new Logger(FitmentService.name);

  constructor(private readonly repository: FitmentRepository) {}

  // ---------------------------------------------------------------- vehicles

  async listVehicles(query: { make?: string; model?: string; limit: number; offset: number }) {
    const { vehicles, total } = await this.repository.listVehicles(query);
    return { vehicles: vehicles.map((v: VehicleRow) => mapVehicle(v)), total };
  }

  async createVehicle(
    input: VehicleCreateRequest,
    ctx: RequestContext,
    reason: string,
  ): Promise<{ vehicle: Vehicle; auditReference: string }> {
    const created = await this.repository.createVehicle({
      make: input.make,
      model: input.model,
      generation: input.generation,
      yearStart: input.yearStart,
      yearEnd: input.yearEnd,
      marketVariant: input.marketVariant,
    });
    const audit = await this.repository.recordPlatformAudit({
      actorAccountId: ctx.actor.kind === 'platform' ? ctx.actor.userId : 'unknown',
      action: 'fitment_reference.vehicle_create',
      entityId: created.id,
      detail: {
        make: created.make,
        model: created.model,
        generation: created.generation,
        yearStart: created.yearStart,
        yearEnd: created.yearEnd,
        marketVariant: created.marketVariant,
      },
      reason,
      correlationId: ctx.correlationId,
    });
    return { vehicle: mapVehicle(created), auditReference: audit.id };
  }

  async updateVehicle(
    vehicleId: string,
    input: VehicleUpdateRequest,
    ctx: RequestContext,
    reason: string,
  ): Promise<{ vehicle: Vehicle; auditReference: string }> {
    const existing = await this.repository.findVehicleById(vehicleId);
    if (!existing) throw new NotFoundException('Vehicle definition not found');

    // Year range refinements must never invalidate edges already asserted
    // against the definition: narrowing is rejected once edges reference it.
    const narrowsRange =
      (input.yearStart !== undefined && input.yearStart > existing.yearStart) ||
      (input.yearEnd !== undefined && input.yearEnd < existing.yearEnd);
    if (narrowsRange) {
      const edgeCount = await this.repository.countEdgesForVehicle(vehicleId);
      if (edgeCount > 0) {
        throw new ConflictException(
          'Year range cannot narrow while compatibility edges reference this definition',
        );
      }
    }

    const updated = await this.repository.updateVehicle(vehicleId, input);
    const audit = await this.repository.recordPlatformAudit({
      actorAccountId: ctx.actor.kind === 'platform' ? ctx.actor.userId : 'unknown',
      action: 'fitment_reference.vehicle_update',
      entityId: updated.id,
      detail: { changedFields: Object.keys(input) },
      reason,
      correlationId: ctx.correlationId,
    });
    return { vehicle: mapVehicle(updated), auditReference: audit.id };
  }

  // ------------------------------------------------------------- tenant edges

  async listTenantEdges(
    productId: string,
  ): Promise<{ edges: FitmentEdge[]; conflicts: FitmentConflict[] }> {
    const rows: EdgeRow[] = await this.repository.listEdgesForProduct(productId);
    const edges = rows.map(mapEdge);
    const conflicts: FitmentConflict[] = [];
    const fits = edges.filter((edge) => edge.kind === 'fit');
    const exclusions = edges.filter((edge) => edge.kind === 'exclusion');
    for (const fit of fits) {
      for (const exclusion of exclusions) {
        if (fit.vehicleId === exclusion.vehicleId && scopesOverlap(fit, exclusion)) {
          conflicts.push({
            vehicleId: fit.vehicleId,
            fitEdgeId: fit.id,
            exclusionEdgeId: exclusion.id,
          });
        }
      }
    }
    return { edges, conflicts };
  }

  async declareEdge(
    productId: string,
    input: FitmentEdgeDeclareRequest,
    ctx: RequestContext,
  ): Promise<{ edge: FitmentEdge; auditReference: string }> {
    if (!(await this.repository.productExistsInTenant(productId))) {
      throw new NotFoundException('Product not found');
    }
    const vehicle = await this.repository.findVehicleById(input.vehicleId);
    if (!vehicle) throw new BadRequestException('Vehicle definition does not exist');

    if (input.yearStart !== undefined && input.yearEnd !== undefined) {
      if (input.yearStart < vehicle.yearStart || input.yearEnd > vehicle.yearEnd) {
        throw new BadRequestException('Year subrange must sit inside the vehicle definition span');
      }
    }

    try {
      const created = await this.repository.createEdge({
        tenantId: requireTenantId(ctx),
        productId,
        vehicleId: input.vehicleId,
        kind: input.kind,
        yearStart: input.yearStart ?? null,
        yearEnd: input.yearEnd ?? null,
        source: ctx.actor.kind === 'platform' ? 'platform' : 'merchant',
        assertedBy:
          ctx.actor.kind === 'tenant' || ctx.actor.kind === 'platform'
            ? ctx.actor.userId
            : 'unknown',
        note: input.note ?? null,
      });
      const audit = await this.repository.recordCatalogAudit({
        tenantId: requireTenantId(ctx),
        productId,
        action: 'fitment.declare',
        actorAccountId:
          ctx.actor.kind === 'tenant' || ctx.actor.kind === 'platform' ? ctx.actor.userId : null,
        actorType: ctx.actor.kind,
        reason: input.note ?? null,
        correlationId: ctx.correlationId,
      });
      return { edge: mapEdge(created), auditReference: audit.id };
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes('fitment_edges_product_vehicle_kind_scope_key')
      ) {
        throw new ConflictException('An identical assertion already exists for this vehicle scope');
      }
      throw error;
    }
  }

  async retractEdge(
    productId: string,
    edgeId: string,
    ctx: RequestContext,
  ): Promise<{ auditReference: string }> {
    const existing = await this.repository.findEdgeById(edgeId);
    if (!existing || existing.productId !== productId) {
      // RLS already hides other tenants' rows; a missing row is simply absent.
      throw new NotFoundException('Fitment assertion not found');
    }
    await this.repository.deleteEdge(edgeId);
    const audit = await this.repository.recordCatalogAudit({
      tenantId: requireTenantId(ctx),
      productId,
      action: 'fitment.retract',
      actorAccountId:
        ctx.actor.kind === 'tenant' || ctx.actor.kind === 'platform' ? ctx.actor.userId : null,
      actorType: ctx.actor.kind,
      reason: null,
      correlationId: ctx.correlationId,
    });
    return { auditReference: audit.id };
  }

  // ------------------------------------------------------------- part numbers

  async listPartNumbers(productId: string): Promise<PartNumber[]> {
    const rows = await this.repository.listPartNumbers(productId);
    return rows.map((row: any) => ({
      id: row.id,
      productId: row.productId,
      variantId: row.variantId,
      kind: row.kind,
      value: row.value,
      normalizedValue: row.normalizedValue,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  async declarePartNumber(
    productId: string,
    input: PartNumberDeclareRequest,
    ctx: RequestContext,
  ): Promise<{ partNumber: PartNumber; auditReference: string }> {
    if (!(await this.repository.productExistsInTenant(productId))) {
      throw new NotFoundException('Product not found');
    }
    if (
      input.variantId &&
      !(await this.repository.variantBelongsToProduct(input.variantId, productId))
    ) {
      throw new BadRequestException('Variant does not belong to this product');
    }
    const normalizedValue = normalizePartNumber(input.value);
    if (!normalizedValue) {
      throw new BadRequestException('Part number must contain alphanumeric characters');
    }
    try {
      const created = await this.repository.createPartNumber({
        tenantId: requireTenantId(ctx),
        productId,
        variantId: input.variantId ?? null,
        kind: input.kind,
        value: input.value,
        normalizedValue,
      });
      const audit = await this.repository.recordCatalogAudit({
        tenantId: requireTenantId(ctx),
        productId,
        action: 'part_number.declare',
        actorAccountId:
          ctx.actor.kind === 'tenant' || ctx.actor.kind === 'platform' ? ctx.actor.userId : null,
        actorType: ctx.actor.kind,
        reason: null,
        correlationId: ctx.correlationId,
      });
      return {
        partNumber: {
          id: created.id,
          productId: created.productId,
          variantId: created.variantId,
          kind: created.kind,
          value: created.value,
          normalizedValue: created.normalizedValue,
          createdAt: created.createdAt.toISOString(),
          updatedAt: created.updatedAt.toISOString(),
        },
        auditReference: audit.id,
      };
    } catch (error) {
      if (error instanceof Error && error.message.includes('part_numbers_')) {
        throw new ConflictException('This part number is already declared for the same scope');
      }
      throw error;
    }
  }

  async removePartNumber(
    productId: string,
    partNumberId: string,
    ctx: RequestContext,
  ): Promise<{ auditReference: string }> {
    const existing = await this.repository.findPartNumberById(partNumberId);
    if (!existing || existing.productId !== productId) {
      throw new NotFoundException('Part number not found');
    }
    await this.repository.deletePartNumber(partNumberId);
    const audit = await this.repository.recordCatalogAudit({
      tenantId: requireTenantId(ctx),
      productId,
      action: 'part_number.remove',
      actorAccountId:
        ctx.actor.kind === 'tenant' || ctx.actor.kind === 'platform' ? ctx.actor.userId : null,
      actorType: ctx.actor.kind,
      reason: null,
      correlationId: ctx.correlationId,
    });
    return { auditReference: audit.id };
  }

  // ------------------------------------------------------------- public reads

  /**
   * Evaluates buyer-facing fitment truth for one published product.
   *
   * @remarks Exclusions are evaluated first because they win over overlapping
   * positive edges. Without a vehicle context the evaluation is null and the
   * caller renders declared edges only. Absence of edges is unconfirmed,
   * never incompatible.
   */
  async evaluatePublic(
    productId: string,
    query: { vehicleId?: string; year?: number },
  ): Promise<{
    productId: string;
    evaluation: FitmentEvaluationState | null;
    edges: FitmentEdge[];
  }> {
    const rows: EdgeRow[] = await this.repository.listPublicEdgesForProduct(productId);
    const edges = rows.map(mapEdge);
    if (!query.vehicleId) {
      return { productId, evaluation: null, edges };
    }
    const relevant = edges.filter((edge) => edge.vehicleId === query.vehicleId);
    const excluded = relevant.some(
      (edge) => edge.kind === 'exclusion' && edgeCovers(edge, query.year),
    );
    if (excluded) return { productId, evaluation: 'excluded', edges };
    const fits = relevant.some((edge) => edge.kind === 'fit' && edgeCovers(edge, query.year));
    return { productId, evaluation: fits ? 'fit' : 'unconfirmed', edges };
  }

  /**
   * Tier-2 relatedness: products with a declared fit for one vehicle
   * (Domain AO). The derivation mirrors buyer evaluation exactly —
   * exclusions win, constrained edges need a buyer year to confirm — and
   * the output is bounded discovery input, never a fitment statement on
   * its own. Products are deduplicated in declaration recency order.
   */
  async listPublicFitProductsForVehicle(
    vehicleId: string,
    query: { year?: number; excludeProductId?: string; limit: number },
  ): Promise<{ productIds: string[] }> {
    const rows: EdgeRow[] = await this.repository.listPublicEdgesForVehicle(vehicleId);
    const byProduct = new Map<string, EdgeRow[]>();
    for (const row of rows) {
      if (query.excludeProductId && row.productId === query.excludeProductId) continue;
      const group = byProduct.get(row.productId) ?? [];
      group.push(row);
      byProduct.set(row.productId, group);
    }
    const productIds: string[] = [];
    for (const [productId, productEdges] of byProduct) {
      const excluded = productEdges.some(
        (edge) => edge.kind === 'exclusion' && edgeCovers(edge, query.year),
      );
      if (excluded) continue;
      const fits = productEdges.some((edge) => edge.kind === 'fit' && edgeCovers(edge, query.year));
      if (fits) productIds.push(productId);
      if (productIds.length >= query.limit) break;
    }
    return { productIds };
  }

  // --------------------------------------------------------- customer vehicles

  async listCustomerVehicles(): Promise<CustomerVehicle[]> {
    const rows = await this.repository.listCustomerVehicles();
    return rows.map((row: any) => ({
      id: row.id,
      vehicleId: row.vehicleId,
      year: row.year,
      label: row.label,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      vehicle: mapVehicle(row.vehicle),
    }));
  }

  async saveCustomerVehicle(
    input: CustomerVehicleSaveRequest,
    accountId: string,
  ): Promise<CustomerVehicle> {
    const vehicle = await this.repository.findVehicleById(input.vehicleId);
    if (!vehicle) throw new BadRequestException('Vehicle definition does not exist');
    if (
      input.year !== undefined &&
      (input.year < vehicle.yearStart || input.year > vehicle.yearEnd)
    ) {
      throw new BadRequestException('Year must sit inside the vehicle definition range');
    }
    try {
      const created = await this.repository.createCustomerVehicle({
        accountId,
        vehicleId: input.vehicleId,
        year: input.year ?? null,
        label: input.label ?? null,
      });
      return {
        id: created.id,
        vehicleId: created.vehicleId,
        year: created.year,
        label: created.label,
        createdAt: created.createdAt.toISOString(),
        updatedAt: created.updatedAt.toISOString(),
        vehicle: mapVehicle(created.vehicle),
      };
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.includes('customer_vehicles_account_vehicle_year_key')
      ) {
        throw new ConflictException('This vehicle selection is already saved');
      }
      throw error;
    }
  }

  async deleteCustomerVehicle(customerVehicleId: string): Promise<void> {
    const existing = await this.repository.findCustomerVehicleById(customerVehicleId);
    if (!existing) throw new NotFoundException('Vehicle selection not found');
    await this.repository.deleteCustomerVehicle(customerVehicleId);
  }
}
