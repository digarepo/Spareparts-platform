import { SetMetadata } from '@nestjs/common';

/**
 * Requires a durable permission grant for the calling account.
 *
 * @remarks
 * - **Authority:** role grants in the durable authorization model, evaluated
 *   in the caller's own scope (a tenant account's `act:inventory` is the
 *   tenant-scoped permission; a platform account's is platform-scoped).
 * - **Invariants:** deny-by-default. The grant must exist at request time;
 *   no caching of authorization decisions across requests.
 *
 * Industry alignment: Amazon Seller Central's per-area View / View & Edit
 * levels map to the `view:` / `act:` code prefixes. Scope is never taken
 * from the client; it derives from the verified auth context.
 *
 * @example
 * ```typescript
 * @RequiresPermission('act:inventory')
 * @Post('adjust')
 * adjustStock() { ... }
 * ```
 */
export const RequiresPermission = (code: string) => SetMetadata(REQUIRES_PERMISSION_KEY, code);

export const REQUIRES_PERMISSION_KEY = 'requiresPermission';
