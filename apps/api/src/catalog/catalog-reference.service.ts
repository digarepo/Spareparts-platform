import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import type {
  RequestContext,
  AdminTaxonomyNode,
  AdminTaxonomyCreateRequest,
  AdminTaxonomyUpdateRequest,
} from '@spareparts/contracts';

import { CatalogRepository } from './catalog.repository';

/**
 * Platform shared-taxonomy governance service.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** Domain I ownership isolation — shared nodes are platform
 *   reference structure (`tenantId` null, `isPlatformOwned` true); tenant
 *   actors can never reach this surface, and this surface never touches
 *   tenant-owned nodes.
 * - **Invariants:** hierarchy stays acyclic, labels stay unique among live
 *   siblings, deactivation is soft and reversible in data, ownership is
 *   immutable, and every mutation is audit-recorded with a mandatory reason.
 */
@Injectable()
export class CatalogReferenceService {
  private readonly logger = new Logger(CatalogReferenceService.name);

  constructor(private readonly catalogRepository: CatalogRepository) {}

  /**
   * Lists every shared taxonomy node including soft-deleted rows.
   *
   * @param ctx - Platform request context
   * @returns Flat list of shared nodes for client-side tree construction
   */
  async listSharedTaxonomies(ctx: RequestContext): Promise<{
    taxonomies: AdminTaxonomyNode[];
    total: number;
  }> {
    const rows = await this.catalogRepository.listSharedTaxonomies();
    this.logger.debug(`Listed ${rows.length} shared taxonomy nodes`);
    return {
      taxonomies: rows.map((row) => mapAdminTaxonomy(row)),
      total: rows.length,
    };
  }

  /**
   * Creates a shared taxonomy node under platform governance.
   *
   * @param request - Validated creation payload
   * @param ctx - Platform request context
   * @param reason - Mandatory governance reason
   * @returns The created node plus its audit reference
   *
   * @throws NotFoundException - When the parent is not a live shared node
   * @throws ConflictException - When the label already exists in the parent scope
   */
  async createSharedTaxonomy(
    request: AdminTaxonomyCreateRequest,
    ctx: RequestContext,
    reason: string,
  ): Promise<{ taxonomy: AdminTaxonomyNode; auditReference: string }> {
    if (request.parentId) {
      const parent = await this.catalogRepository.findSharedTaxonomyById(request.parentId);
      if (!parent || parent.deletedAt) {
        throw new NotFoundException(
          `Parent taxonomy with ID '${request.parentId}' is not an active shared category`,
        );
      }
    }

    const existingSibling = await this.catalogRepository.findSharedTaxonomyByLabelAndParent(
      request.label,
      request.parentId,
    );
    if (existingSibling) {
      throw new ConflictException(
        `Category '${request.label}' already exists in this parent scope`,
      );
    }

    const created = await this.catalogRepository.createTaxonomy(
      {
        parentId: request.parentId,
        label: request.label,
        metadata: request.metadata,
        isPlatformOwned: true,
        ...(request.sortOrder !== undefined ? { sortOrder: request.sortOrder } : {}),
      },
      ctx,
    );

    const audit = await this.catalogRepository.recordPlatformAudit({
      actorAccountId: ctx.actor.kind === 'platform' ? ctx.actor.userId : 'unknown',
      action: 'catalog_reference.taxonomy_create',
      entityId: created.id,
      detail: {
        label: created.label,
        parentId: created.parentId,
        sortOrder: request.sortOrder ?? null,
      },
      reason,
      correlationId: ctx.correlationId,
    });

    this.logger.log(`Shared taxonomy created: ${created.id} label: ${created.label}`);
    return { taxonomy: mapAdminTaxonomy(created), auditReference: audit.id };
  }

  /**
   * Refines a shared taxonomy node under platform governance.
   *
   * @param taxonomyId - Shared node to refine
   * @param request - Validated refinement payload
   * @param ctx - Platform request context
   * @param reason - Mandatory governance reason
   * @returns The refined node plus its audit reference
   *
   * @throws NotFoundException - When the node is not shared platform structure
   * @throws BadRequestException - When the refinement would create a cycle
   * @throws ConflictException - When the label conflicts within the parent scope
   */
  async updateSharedTaxonomy(
    taxonomyId: string,
    request: AdminTaxonomyUpdateRequest,
    ctx: RequestContext,
    reason: string,
  ): Promise<{ taxonomy: AdminTaxonomyNode; auditReference: string }> {
    const existing = await this.catalogRepository.findSharedTaxonomyById(taxonomyId);
    if (!existing) {
      throw new NotFoundException('Shared category not found');
    }

    if (request.parentId !== undefined) {
      if (request.parentId) {
        if (request.parentId === taxonomyId) {
          throw new BadRequestException('A category cannot be its own parent');
        }
        const parent = await this.catalogRepository.findSharedTaxonomyById(request.parentId);
        if (!parent || parent.deletedAt) {
          throw new NotFoundException(
            `Parent taxonomy with ID '${request.parentId}' is not an active shared category`,
          );
        }
        if (await this.catalogRepository.isTaxonomyDescendant(request.parentId, taxonomyId, ctx)) {
          throw new BadRequestException(
            'Cannot set parent: would create a cycle in taxonomy hierarchy',
          );
        }
      }
    }

    if (request.label && request.label !== existing.label) {
      const parentId =
        request.parentId !== undefined ? request.parentId : existing.parentId;
      const conflict = await this.catalogRepository.findSharedTaxonomyByLabelAndParent(
        request.label,
        parentId,
      );
      if (conflict && conflict.id !== taxonomyId) {
        throw new ConflictException(
          `Category '${request.label}' already exists in this parent scope`,
        );
      }
    }

    const updatePayload: {
      parentId?: string | null;
      label?: string;
      sortOrder?: number;
      metadata?: Record<string, unknown>;
    } = {};
    if (request.parentId !== undefined) updatePayload.parentId = request.parentId;
    if (request.label !== undefined) updatePayload.label = request.label;
    if (request.sortOrder !== undefined) updatePayload.sortOrder = request.sortOrder;
    if (request.metadata !== undefined) updatePayload.metadata = request.metadata;

    const updated = await this.catalogRepository.updateTaxonomy(
      taxonomyId,
      updatePayload,
      ctx,
    );

    const audit = await this.catalogRepository.recordPlatformAudit({
      actorAccountId: ctx.actor.kind === 'platform' ? ctx.actor.userId : 'unknown',
      action: 'catalog_reference.taxonomy_update',
      entityId: taxonomyId,
      detail: { changedFields: Object.keys(updatePayload) },
      reason,
      correlationId: ctx.correlationId,
    });

    this.logger.log(`Shared taxonomy updated: ${taxonomyId}`);
    return { taxonomy: mapAdminTaxonomy(updated), auditReference: audit.id };
  }

  /**
   * Soft-deactivates a shared taxonomy node under platform governance.
   *
   * @param taxonomyId - Shared node to deactivate
   * @param ctx - Platform request context
   * @param reason - Mandatory governance reason
   * @returns The deactivated node plus its audit reference
   *
   * @throws NotFoundException - When the node is not shared platform structure
   * @throws ConflictException - When active child categories still reference it
   *
   * @remarks Deactivation never removes historical classification meaning.
   * Nodes with active children cannot be deactivated so the shared tree never
   * contains orphaned live structure; operators re-parent or deactivate
   * children first.
   */
  async deactivateSharedTaxonomy(
    taxonomyId: string,
    ctx: RequestContext,
    reason: string,
  ): Promise<{ taxonomy: AdminTaxonomyNode; auditReference: string }> {
    const existing = await this.catalogRepository.findSharedTaxonomyById(taxonomyId);
    if (!existing) {
      throw new NotFoundException('Shared category not found');
    }
    if (existing.deletedAt) {
      throw new ConflictException('Category is already deactivated');
    }

    const activeChildren = (existing.children ?? []).filter(
      (child: { deletedAt: Date | null }) => !child.deletedAt,
    );
    if (activeChildren.length > 0) {
      throw new ConflictException(
        'Category has active child categories; re-parent or deactivate them first',
      );
    }

    const updated = await this.catalogRepository.softDeleteTaxonomy(taxonomyId, ctx);

    const audit = await this.catalogRepository.recordPlatformAudit({
      actorAccountId: ctx.actor.kind === 'platform' ? ctx.actor.userId : 'unknown',
      action: 'catalog_reference.taxonomy_deactivate',
      entityId: taxonomyId,
      detail: { label: existing.label },
      reason,
      correlationId: ctx.correlationId,
    });

    this.logger.log(`Shared taxonomy deactivated: ${taxonomyId}`);
    return { taxonomy: mapAdminTaxonomy(updated), auditReference: audit.id };
  }
}

/**
 * Maps a taxonomy persistence row to the admin surface projection.
 *
 * @param row - Taxonomy row with optional include relations
 * @returns Admin taxonomy node with ISO timestamp strings
 */
function mapAdminTaxonomy(row: {
  id: string;
  parentId: string | null;
  label: string;
  sortOrder?: number | null;
  metadata?: unknown;
  deletedAt?: Date | null;
  createdAt?: Date;
  updatedAt?: Date;
}): AdminTaxonomyNode {
  return {
    id: row.id,
    parentId: row.parentId,
    label: row.label,
    sortOrder: row.sortOrder ?? null,
    metadata: (row.metadata as Record<string, unknown>) ?? {},
    isPlatformOwned: true,
    deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
    createdAt: row.createdAt ? row.createdAt.toISOString() : '',
    updatedAt: row.updatedAt ? row.updatedAt.toISOString() : '',
  };
}
