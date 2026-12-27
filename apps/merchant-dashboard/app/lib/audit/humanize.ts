/**
 * Human-language composition for tenant audit events.
 *
 * @remarks
 * - **Scope:** merchant-dashboard audit list and detail presentation.
 * - **Authority:** pure presentation mapping over recorded audit facts; the
 *   machine keys remain authoritative in the payload and export.
 * - **Invariants:** unknown actions degrade to a readable form of the
 *   recorded key, never to invented descriptions; outcomes are shown by the
 *   result badge, so lead phrases name the action rather than asserting it
 *   succeeded.
 */

const CATALOG_ACTIONS: Record<string, string> = {
  'product.create': 'Product created',
  'product.update': 'Product updated',
  'product.publish': 'Product published',
  'variant.create': 'Variant created',
  'variant.update': 'Variant updated',
};

const INVENTORY_ACTIONS: Record<string, string> = {
  inventory_created: 'Stock tracking started',
  inventory_updated: 'Stock levels changed',
};

const SETTINGS_ACTIONS: Record<string, string> = {
  tenant_logo_update: 'Store logo updated',
};

const ORDER_STATUS_PHRASES: Record<string, string> = {
  confirmed: 'Order confirmation',
  cancelled: 'Order cancellation',
  completed: 'Order completion',
  in_progress: 'Order preparation start',
  shipped: 'Order dispatch',
  expired: 'Order expiry',
  pending: 'Order return to pending',
};

const SOURCE_LABELS: Record<string, string> = {
  catalog: 'Catalog',
  inventory: 'Inventory',
  order: 'Order',
  settings: 'Settings',
};

/**
 * Composes the human lead phrase for one audit event.
 *
 * @param source - The audit source domain.
 * @param action - The recorded machine action key.
 * @returns A human-readable action phrase in neutral form.
 */
export function humanizeAuditAction(source: string, action: string): string {
  if (source === 'catalog' && CATALOG_ACTIONS[action]) return CATALOG_ACTIONS[action];
  if (source === 'inventory' && INVENTORY_ACTIONS[action]) return INVENTORY_ACTIONS[action];
  if (source === 'settings' && SETTINGS_ACTIONS[action]) return SETTINGS_ACTIONS[action];
  if (source === 'order' && action.startsWith('order_status_transition:')) {
    const target = action.slice('order_status_transition:'.length);
    if (ORDER_STATUS_PHRASES[target]) return ORDER_STATUS_PHRASES[target];
    return `Order status change to ${target.replaceAll('_', ' ')}`;
  }
  // Unknown recorded actions degrade to readable key words, never invention.
  const readable = action.replaceAll(/[._:]/g, ' ').replaceAll(/\s+/g, ' ').trim();
  return readable.charAt(0).toUpperCase() + readable.slice(1);
}

/**
 * Resolves the human domain label for an audit source.
 *
 * @param source - The audit source key.
 * @returns A human-readable domain label.
 */
export function humanizeAuditSource(source: string): string {
  return SOURCE_LABELS[source] ?? source.charAt(0).toUpperCase() + source.slice(1);
}

/** Human labels for inventory state fields appearing in before/after diffs. */
const INVENTORY_FIELD_LABELS: Record<string, string> = {
  onHand: 'On hand',
  reserved: 'Reserved',
  allocated: 'Allocated',
  available: 'Available',
  isActive: 'Active',
  isSellable: 'Sellable',
  lowStockThreshold: 'Low stock threshold',
};

function formatDiffValue(value: unknown): string {
  if (value === null || value === undefined) return 'none';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'number' || typeof value === 'string') return String(value);
  return JSON.stringify(value);
}

/**
 * Computes readable field changes between two flat state objects.
 *
 * @param beforeState - The recorded state before the change.
 * @param afterState - The recorded state after the change.
 * @param labels - Field label mapping, defaulting to inventory labels.
 * @returns One entry per changed field, in stable key order.
 */
export function diffStateChanges(
  beforeState: Record<string, unknown> | null,
  afterState: Record<string, unknown> | null,
  labels: Record<string, string> = INVENTORY_FIELD_LABELS,
): Array<{ label: string; before: string; after: string }> {
  if (!beforeState || !afterState) return [];
  const keys = [...new Set([...Object.keys(beforeState), ...Object.keys(afterState)])].sort();
  const changes: Array<{ label: string; before: string; after: string }> = [];
  for (const key of keys) {
    const before = beforeState[key];
    const after = afterState[key];
    if (JSON.stringify(before ?? null) === JSON.stringify(after ?? null)) continue;
    const humanKey = labels[key] ?? key.replaceAll(/([A-Z])/g, ' $1').trim();
    changes.push({
      label: humanKey.charAt(0).toUpperCase() + humanKey.slice(1),
      before: formatDiffValue(before),
      after: formatDiffValue(after),
    });
  }
  return changes;
}
