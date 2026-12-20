/**
 * Data access for the platform shared-category governance surface.
 *
 * @remarks
 * - **Scope:** platform-admin catalog reference management.
 * - **Authority:** validated admin catalog taxonomy API responses (Domain I).
 * - **Invariants:** mutations always carry a governance reason, the tree is
 *   built client-side from the flat shared list, and deactivated nodes stay
 *   visible with their lifecycle state.
 */

import { useQuery } from '@tanstack/react-query';
import {
  AdminTaxonomyListResponseSchema,
  AdminTaxonomyMutationResponseSchema,
  type AdminTaxonomyNode,
} from '@spareparts/contracts/catalog';
import { apiClient } from './api';
import { adminQueryKeys } from './query/keys';

export function useSharedTaxonomiesQuery(enabled = true) {
  return useQuery({
    queryKey: adminQueryKeys.catalogReference(),
    queryFn: () =>
      apiClient.get('/admin/catalog/taxonomies', {
        schema: AdminTaxonomyListResponseSchema,
        auth: 'required',
      }),
    enabled,
    staleTime: 15_000,
  });
}

export function createSharedTaxonomy(input: unknown) {
  return apiClient.post('/admin/catalog/taxonomies', input, {
    schema: AdminTaxonomyMutationResponseSchema,
    auth: 'required',
  });
}

export function updateSharedTaxonomy(taxonomyId: string, input: unknown) {
  return apiClient.patch(`/admin/catalog/taxonomies/${taxonomyId}`, input, {
    schema: AdminTaxonomyMutationResponseSchema,
    auth: 'required',
  });
}

export function deactivateSharedTaxonomy(taxonomyId: string, input: unknown) {
  return apiClient.post(`/admin/catalog/taxonomies/${taxonomyId}/deactivate`, input, {
    schema: AdminTaxonomyMutationResponseSchema,
    auth: 'required',
  });
}

export interface TaxonomyTreeNode {
  node: AdminTaxonomyNode;
  children: TaxonomyTreeNode[];
}

/**
 * Builds a display tree from the flat shared taxonomy list.
 *
 * @param nodes - Flat shared taxonomy nodes in any order.
 * @returns Root-first tree ordered by sortOrder then label; nodes whose
 * parent is missing from the list surface as roots so no row ever disappears.
 */
export function buildTaxonomyTree(nodes: readonly AdminTaxonomyNode[]): TaxonomyTreeNode[] {
  const byParent = new Map<string | null, AdminTaxonomyNode[]>();
  const ids = new Set(nodes.map((node) => node.id));
  for (const node of nodes) {
    const key = node.parentId && ids.has(node.parentId) ? node.parentId : null;
    const siblings = byParent.get(key) ?? [];
    siblings.push(node);
    byParent.set(key, siblings);
  }
  const sortSiblings = (entries: AdminTaxonomyNode[]) =>
    [...entries].sort(
      (a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.label.localeCompare(b.label),
    );
  const build = (parentKey: string | null): TaxonomyTreeNode[] =>
    sortSiblings(byParent.get(parentKey) ?? []).map((node) => ({
      node,
      children: build(node.id),
    }));
  return build(null);
}
