import { PrismaClient } from '@prisma/client';
import { AsyncLocalStorage } from 'async_hooks';
import { Logger } from '@nestjs/common';

/**
 * Authentication context interface with internal system support.
 *
 * @remarks
 * - Stores the current request's authentication context
 * - Used by Prisma extension to set database variables
 * - Thread-safe per-request storage
 * - Supports internal system bypass for background jobs
 */
export interface AuthContext {
  accountId: string;
  tenantId?: string;
  scope: string;
  identityId: string;
  isInternalSystem?: boolean; // For CRON jobs, seeding, etc.
}

/**
 * Internal system context for bypass operations.
 *
 * @remarks
 * - Used for background jobs and database seeding
 * - Requires explicit marking and heavy logging
 * - Bypasses fail-closed logic but maintains audit trail
 */
export interface InternalSystemContext extends AuthContext {
  isInternalSystem: true;
  systemType: 'cron' | 'seeder' | 'migration' | 'admin';
  reason: string;
}

/**
 * Pre-authentication boundary context.
 *
 * @remarks
 * - Represents the unauthenticated → authenticated boundary itself
 *   (register, login, refresh, logout).
 * - Carries NO identity: per Domain E there are no provisional identities,
 *   so identity fields are forbidden rather than fabricated.
 * - Established only by server-side auth code — never from request data.
 * - Grants access ONLY to the whitelisted IAM bootstrap operations
 *   (see {@link PRE_AUTH_ALLOWED_OPERATIONS}); everything else stays
 *   fail-closed.
 * - Maps to `app.actor_kind = 'anonymous'` at the database layer, where
 *   RLS bootstrap policies grant the minimum required access.
 */
export interface PreAuthContext {
  isPreAuth: true;
  /** Scope being authenticated (platform | tenant | customer). */
  scope: string;
  /** Tenant context for tenant-scoped auth operations (e.g. tenant login). */
  tenantId?: string;
}

/**
 * Bounded context for unauthenticated storefront catalog reads.
 *
 * @remarks
 * - Maps to `app.actor_kind = 'public'` at the database layer, where the
 *   `public_read_*` policies expose published products, their variants,
 *   taxonomy navigation, and product-taxonomy associations only.
 * - Carries no identity and no tenant binding.
 * - Distinct from {@link PreAuthContext}: 'public' cannot invoke the
 *   `app.*` IAM bootstrap functions (those require 'anonymous').
 */
export interface PublicReadContext {
  isPublicRead: true;
}

/**
 * Union of every context the Prisma extension accepts.
 */
export type PrismaAuthContext = AuthContext | PreAuthContext | PublicReadContext;

/**
 * Type guard distinguishing a pre-auth boundary context from an
 * authenticated identity context.
 */
export function isPreAuthContext(
  context: PrismaAuthContext | undefined,
): context is PreAuthContext {
  return (context as PreAuthContext | undefined)?.isPreAuth === true;
}

/**
 * Type guard distinguishing a public storefront read context.
 */
export function isPublicReadContext(
  context: PrismaAuthContext | undefined,
): context is PublicReadContext {
  return (context as PublicReadContext | undefined)?.isPublicRead === true;
}

/**
 * Models and operations permitted under a {@link PreAuthContext}.
 *
 * @remarks
 * - Reads for Account/Session go through SECURITY DEFINER bootstrap
 *   functions at the database layer (raw queries), so only the Prisma
 *   operations actually used by the auth bootstrap are whitelisted here.
 * - `raw` permits `$queryRaw`/`$executeRaw` calls (model is undefined for
 *   those) so the auth service can invoke `app.*` bootstrap functions.
 * - Anything not listed remains fail-closed.
 */
const PRE_AUTH_ALLOWED_OPERATIONS: Readonly<Record<string, readonly string[]>> = {
  // Identity/PasswordCredential carry no RLS (scope-agnostic lookup tables);
  // all Account/Session access goes through app.* SECURITY DEFINER
  // bootstrap functions invoked via raw queries.
  // findUnique only: callers resolve an identity by unique key (id/email);
  // findFirst/findMany would permit arbitrary `where` enumeration.
  Identity: ['findUnique'],
  AuthEvent: ['create'],
  // MFA challenge completion: the identity comes from a verified signed
  // ticket, so lookups are keyed by the unique identityId, not arbitrary
  // caller input. findMany on recovery codes is bounded to that identity.
  MfaEnrollment: ['findUnique', 'update'],
  MfaRecoveryCode: ['findMany', 'update'],
  // Staff invitation acceptance: the token row is resolved by its unique
  // SHA-256 hash (the bearer secret itself), then consumed via update.
  // Credential creation is bounded to the verified token's identityId.
  StaffInvitationToken: ['findUnique', 'update'],
  PasswordResetToken: ['create', 'findUnique', 'update', 'updateMany'],
  NotificationEvent: ['create'],
  PasswordCredential: ['create', 'findUnique', 'update'],
  PasswordHistory: ['create', 'findMany'],
  // Raw operations are NOT a general escape hatch: they are only permitted
  // when the statement exclusively invokes whitelisted bootstrap functions
  // (see isPreAuthRawAllowed).
  raw: ['$queryRaw', '$executeRaw'],
};

/**
 * The complete registry of bootstrap functions callable under a pre-auth
 * context. Any `app.*` reference outside this set is denied.
 */
const PRE_AUTH_ALLOWED_FUNCTIONS = new Set([
  'lookup_auth_account',
  'get_auth_session',
  'session_matches_account',
  'has_active_successor_session',
  'bootstrap_register_customer',
  'bootstrap_register_tenant',
  'insert_auth_session',
  'revoke_auth_sessions',
  'revoke_sessions_by_token_family',
  'revoke_sessions_by_reset_token',
  'issue_email_verification_token',
  'consume_email_verification_token',
  'create_guest_session',
  'resolve_guest_session',
]);

/**
 * Extracts the raw SQL text from Prisma raw-operation args.
 *
 * @remarks Tagged templates arrive as `{ strings: [...], values: [...] }`;
 * `*RawUnsafe` arrives as a plain string.
 */
function extractRawSql(args: unknown): string | undefined {
  const first = Array.isArray(args) ? args[0] : args;
  if (typeof first === 'string') return first;
  if (first && typeof first === 'object') {
    const strings = (first as { strings?: unknown }).strings;
    if (Array.isArray(strings)) return strings.join('');
    const sql = (first as { sql?: unknown }).sql;
    if (typeof sql === 'string') return sql;
    const text = (first as { text?: unknown }).text;
    if (typeof text === 'string') return text;
  }
  return undefined;
}

/**
 * Decides whether a raw query is allowed under a pre-auth context.
 *
 * @remarks
 * The statement must be a single `SELECT` whose EVERY function call is a
 * whitelisted `app.*` bootstrap function — not merely every `app.*`
 * reference. Checking all call expressions closes the smuggling hole
 * where e.g. `SELECT app.get_auth_session($1), set_config(...)` would
 * pass a whitelist that only inspects `app.*` names. Quoted identifiers
 * and stacked statements are rejected so the statement cannot touch
 * tables directly or piggyback additional statements.
 *
 * This is a heuristic gate on top of the real enforcement: RLS policies
 * and EXECUTE privileges still bound what the functions can do.
 */
function isPreAuthRawAllowed(args: unknown): boolean {
  const sql = extractRawSql(args);
  if (!sql) return false;
  const trimmed = sql.trim();
  if (!/^select\b/i.test(trimmed)) return false;
  if (
    trimmed.includes(';') ||
    trimmed.includes('"') ||
    trimmed.includes('--') ||
    trimmed.includes('/*')
  ) {
    return false;
  }
  // Every call expression must be app.<whitelisted fn>. Bare identifiers
  // (set_config, now, ...) and non-app schemas are rejected outright.
  const callRefs = [
    ...trimmed.matchAll(/\b([a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)?)\s*\(/g),
  ].map((m) => m[1]);
  if (callRefs.length === 0) return false;
  return callRefs.every(
    (fn) =>
      fn !== undefined && fn.startsWith('app.') && PRE_AUTH_ALLOWED_FUNCTIONS.has(fn.slice(4)),
  );
}

function isPreAuthOperationAllowed(
  model: string | undefined,
  operation: string,
  args: unknown,
): boolean {
  const key = model ?? 'raw';
  const allowed = PRE_AUTH_ALLOWED_OPERATIONS[key];
  if (!allowed || !allowed.includes(operation)) return false;
  if (key === 'raw') return isPreAuthRawAllowed(args);
  return true;
}

/**
 * Models and operations permitted under a {@link PublicReadContext}.
 *
 * @remarks
 * Mirrors the `public_read_*` RLS policies: published products, their
 * variants, taxonomy navigation, and product-taxonomy associations.
 * Reads only — no writes, no general raw SQL, no IAM models. Raw unsafe
 * queries are admitted only for explicitly bounded server-controlled read
 * operations inside withRlsTransaction, where the same connection has
 * already been bound to actor_kind='public' and database RLS is the
 * enforcing boundary.
 */
const PUBLIC_READ_ALLOWED_OPERATIONS: Readonly<Record<string, readonly string[]>> = {
  Product: ['findUnique', 'findFirst', 'findMany', 'count'],
  Variant: ['findUnique', 'findFirst', 'findMany'],
  Taxonomy: ['findUnique', 'findFirst', 'findMany'],
  ProductTaxonomy: ['findUnique', 'findFirst', 'findMany'],
  // Active media assets are public-read capability objects (Domain G2 §4.4).
  MediaAsset: ['findUnique', 'findFirst', 'findMany'],
  ProductMedia: ['findUnique', 'findFirst', 'findMany'],
  // Storefront merchant profiles project active tenants only; row visibility
  // is enforced by the tenant_public_read_active RLS policy and column
  // selection stays bounded at the service layer.
  Tenant: ['findUnique', 'findFirst'],
  // Domain AO: shared vehicle reference definitions are readable by every
  // actor, and fitment edges mirror the catalog visibility posture through
  // the fitment_edges_published_select RLS policy (published products only).
  Vehicle: ['findUnique', 'findFirst', 'findMany', 'count'],
  FitmentEdge: ['findUnique', 'findFirst', 'findMany', 'count'],
};

function isPublicReadOperationAllowed(
  model: string | undefined,
  operation: string,
  transactionState?: { hasRlsContext: boolean },
): boolean {
  if (
    !model &&
    operation === '$queryRawUnsafe' &&
    transactionState?.hasRlsContext &&
    publicReadRawTransactionTracker.getStore()
  ) {
    return true;
  }
  const allowed = model ? PUBLIC_READ_ALLOWED_OPERATIONS[model] : undefined;
  return !!allowed && allowed.includes(operation);
}

/**
 * Logger for RLS operations and security events.
 *
 * @remarks
 * - Used for security monitoring and debugging
 * - Logs all RLS context operations and bypass attempts
 */
const rlsLogger = new Logger('AuthContextExtension');

/**
 * AsyncLocalStorage instance for tracking transaction state.
 *
 * @remarks
 * - Prevents redundant SET LOCAL calls in existing transactions
 * - Tracks if RLS context has been set for current connection
 * - Automatically cleaned up when request completes
 */
const transactionStateTracker = new AsyncLocalStorage<{
  hasRlsContext: boolean;
  transactionId: string;
}>();

/**
 * Prisma operation context for extension.
 *
 * @remarks
 * - Defines the structure of operation parameters
 * - Used for type-safe extension implementation
 */
interface PrismaOperationContext {
  args: Record<string, unknown>;
  query: (args: Record<string, unknown>) => Promise<unknown>;
  model?: string;
  operation: string;
}

/**
 * Prisma transaction context for RLS operations.
 *
 * @remarks
 * - Defines the transaction interface for setting context
 * - Used for type-safe transaction operations
 */
interface PrismaTransactionContext {
  $executeRaw: (template: TemplateStringsArray, ...values: unknown[]) => Promise<number>;
}

/**
 * AsyncLocalStorage instance for per-request auth context.
 *
 * @remarks
 * - Ensures context isolation between concurrent requests
 * - Automatically cleaned up when request completes
 * - Works across async/await boundaries
 */
const authContextStorage = new AsyncLocalStorage<PrismaAuthContext | undefined>();

/**
 * AsyncLocalStorage instance for tracking RLS recursion depth.
 *
 * @remarks
 * - Prevents infinite loops in nested Prisma operations
 * - Shared across all RLS operations in the same request
 * - Automatically cleaned up when request completes
 */
const rlsRecursionTracker = new AsyncLocalStorage<number>();

/**
 * Marks raw statements issued by the extension itself (SET LOCAL session
 * variables inside a transaction) so they are not mistaken for
 * service-level raw queries subject to the pre-auth whitelist.
 */
const internalRlsOpTracker = new AsyncLocalStorage<boolean>();

/**
 * Explicit opt-in boundary for server-controlled raw read statements under
 * public-read. The marker is never derived from request input and is used
 * only together with an active transaction-local RLS binding.
 */
const publicReadRawTransactionTracker = new AsyncLocalStorage<boolean>();

/**
 * Prisma extension that automatically sets RLS context.
 *
 * @remarks
 * - **Scope:** platform
 * - **Authority:** Infrastructure layer
 * - **Invariants:** Sets database variables before every operation
 * - **Threading/Async:** Uses AsyncLocalStorage for request isolation
 * - **Side effects:** Executes SET LOCAL commands in Postgres
 * - **Tenancy:** Enforces tenant isolation at database level
 *
 * @example
 * ```typescript
 * const prisma = createPrismaClient(process.env.DATABASE_URL).$extends(withAuthContext);
 *
 * // Set context for request
 * authContextStorage.run({ accountId: '...', tenantId: '...', scope: 'tenant', identityId: '...' }, async () => {
 *   // All queries here will have RLS context set automatically
 *   const products = await prisma.product.findMany();
 * });
 * ```
 */
export const withAuthContext = (client: PrismaClient) => {
  return client.$extends({
    name: 'auth-context',
    client: {
      $setAuthContext(context: PrismaAuthContext) {
        // Store context in AsyncLocalStorage for this request
        authContextStorage.enterWith(context);
      },
      $getAuthContext(): PrismaAuthContext | undefined {
        return authContextStorage.getStore();
      },
    },
    query: {
      $allOperations: ({ args, query, model, operation }: PrismaOperationContext) => {
        // Get current auth context
        const authContext = authContextStorage.getStore();
        const transactionState = transactionStateTracker.getStore();

        // FAIL-CLOSED LOGIC: Require auth context for protected models
        if (!authContext) {
          // Check if this is a system model that can operate without context
          if (isSystemModel(model)) {
            // System models can proceed without auth context
            return query(args);
          }

          // Fail-closed: Block access to protected models without auth context
          const error = new Error(
            `Access denied: Model '${model}' requires authentication context`,
          );
          error.name = 'PrismaClientKnownRequestError';
          (error as any).code = 'P2002'; // Unique constraint violation (for consistency)
          (error as any).meta = {
            model,
            operation,
            reason: 'AUTH_CONTEXT_REQUIRED',
            timestamp: new Date().toISOString(),
          };
          throw error;
        }

        // Internal plumbing (SET LOCAL session vars) is not subject to the
        // pre-auth whitelist — it is issued by this extension, not services.
        if (internalRlsOpTracker.getStore()) {
          return query(args);
        }

        // PRE-AUTH BOUNDARY: the authentication bootstrap context carries no
        // identity and may only touch the whitelisted IAM bootstrap operations.
        if (isPreAuthContext(authContext)) {
          if (!isPreAuthOperationAllowed(model, operation, args)) {
            const error = new Error(
              `Access denied: Operation '${model ?? 'raw'}.${operation}' is not permitted in pre-auth context`,
            );
            error.name = 'PrismaClientKnownRequestError';
            (error as any).meta = {
              model,
              operation,
              reason: 'PRE_AUTH_OPERATION_DENIED',
              timestamp: new Date().toISOString(),
            };
            throw error;
          }

          rlsLogger.log(
            `PRE-AUTH OPERATION: ${model ?? 'raw'}.${operation} (scope=${authContext.scope})`,
            {
              scope: authContext.scope,
              model,
              operation,
              timestamp: new Date().toISOString(),
            },
          );

          if (transactionState?.hasRlsContext) {
            return query(args);
          }

          // Raw bootstrap calls carry no Prisma model, so shouldSetRlsContext
          // would skip them — but they must run under actor_kind='anonymous'
          // for the in-function boundary guards. Always wrap them.
          const needsRlsContext = model === undefined || shouldSetRlsContext(model, operation);
          if (!needsRlsContext) {
            return query(args);
          }

          return executeQueryWithContext(
            client,
            query as (args: Record<string, unknown>) => Promise<unknown>,
            args,
            authContext,
            model,
            operation,
          );
        }

        // PUBLIC READ BOUNDARY: anonymous storefront catalog access. No
        // identity; only the whitelisted catalog read models may execute,
        // mapped to actor_kind='public' at the DB layer.
        if (isPublicReadContext(authContext)) {
          if (!isPublicReadOperationAllowed(model, operation, transactionState)) {
            const error = new Error(
              `Access denied: Operation '${model ?? 'raw'}.${operation}' is not permitted in public read context`,
            );
            error.name = 'PrismaClientKnownRequestError';
            (error as any).meta = {
              model,
              operation,
              reason: 'PUBLIC_READ_OPERATION_DENIED',
              timestamp: new Date().toISOString(),
            };
            throw error;
          }

          if (transactionState?.hasRlsContext) {
            return query(args);
          }

          return executeQueryWithContext(
            client,
            query as (args: Record<string, unknown>) => Promise<unknown>,
            args,
            authContext,
            model,
            operation,
          );
        }

        // Log internal system bypasses heavily
        if (authContext.isInternalSystem) {
          const internalCtx = authContext as InternalSystemContext;
          rlsLogger.warn(
            `INTERNAL SYSTEM BYPASS: ${internalCtx.systemType} accessing ${model}.${operation} - Reason: ${internalCtx.reason}`,
            {
              systemType: internalCtx.systemType,
              model,
              operation,
              accountId: internalCtx.accountId,
              timestamp: new Date().toISOString(),
            },
          );
        }

        // Check if we need to set RLS context (transaction optimization)
        if (shouldSetRlsContext(model, operation)) {
          // Check if we're already in a transaction with RLS context set
          if (transactionState?.hasRlsContext) {
            // Reuse existing transaction context
            return query(args);
          }

          return executeQueryWithContext(
            client,
            query as (args: Record<string, unknown>) => Promise<unknown>,
            args,
            authContext,
            model,
            operation,
          );
        }

        return query(args);
      },
    },
  });
};

/**
 * Determines if a model is a system model that can operate without auth context.
 *
 * @param model - Prisma model name
 * @returns true if model is a system model
 */
function isSystemModel(model?: string): boolean {
  const systemModels = ['AuthEvent', 'Migration', 'authEvent', 'migration'];
  return systemModels.includes(model || '');
}

/**
 * Binds the canonical RLS session variables transaction-locally inside an
 * already-open transaction. Shared by the per-operation wrapper and by
 * interactive transactions so both execution paths apply identical context.
 */
export async function applyRlsContextVars(
  tx: PrismaTransactionContext,
  authContext: PrismaAuthContext,
): Promise<void> {
  await internalRlsOpTracker.run(true, async () => {
    if (isPreAuthContext(authContext)) {
      // Pre-auth bootstrap maps to the 'anonymous' actor kind defined in
      // packages/db/rls/000-context.sql. RLS bootstrap policies grant the
      // minimum IAM access; everything else remains denied.
      await tx.$executeRaw`SELECT set_config('app.actor_kind', 'anonymous', true)`;
      await tx.$executeRaw`SELECT set_config('app.tenant_id', '', true)`;
    } else if (isPublicReadContext(authContext)) {
      // Storefront catalog reads map to the 'public' actor kind
      // consumed by the public_read_* policies.
      await tx.$executeRaw`SELECT set_config('app.actor_kind', 'public', true)`;
      await tx.$executeRaw`SELECT set_config('app.tenant_id', '', true)`;
    } else {
      // Map the authenticated context onto the canonical RLS session
      // variables consumed by the policies in packages/db/rls/*.sql.
      const tenantId = authContext.tenantId ?? '';
      await tx.$executeRaw`SELECT set_config('app.actor_kind', ${authContext.scope}, true)`;
      await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      await tx.$executeRaw`SELECT set_config('app.account_id', ${authContext.accountId}, true)`;
      if (authContext.scope === 'customer') {
        // Cart/order RLS keys on app.current_customer_id. For a
        // real customer this is the Account id; for a guest
        // possession context it is the synthetic guest:<id>
        // resolved from the cart session token.
        await tx.$executeRaw`SELECT set_config('app.current_customer_id', ${authContext.accountId}, true)`;
      } else {
        await tx.$executeRaw`SELECT set_config('app.current_customer_id', '', true)`;
      }
    }
  });
}

/**
 * Runs a callback marked as executing inside a transaction whose RLS context
 * is already bound. Operations in scope take the direct execution path on
 * their invoking client instead of opening per-operation wrapper
 * transactions, which is what makes interactive transactions atomic.
 */
export function runWithBoundRlsTransaction<T>(callback: () => Promise<T>): Promise<T> {
  const transactionId = `tx_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  return transactionStateTracker.run({ hasRlsContext: true, transactionId }, callback);
}

/**
 * Executes operation with RLS context, recursion prevention, and transaction state tracking.
 *
 * @param client - Prisma client instance
 * @param query - Original Prisma query function
 * @param args - Query arguments
 * @param authContext - Authentication context
 * @returns Query result with RLS applied
 */
async function executeQueryWithContext(
  client: PrismaClient,
  query: (args: Record<string, unknown>) => Promise<unknown>,
  args: Record<string, unknown>,
  authContext: PrismaAuthContext,
  model: string | undefined,
  operation: string,
): Promise<unknown> {
  // Get current recursion depth from shared tracker
  const currentDepth = rlsRecursionTracker.getStore() || 0;
  const transactionState = transactionStateTracker.getStore();

  if (currentDepth > 2) {
    // Prevent deep recursion that might cause infinite loops
    rlsLogger.warn('RLS recursion depth exceeded, falling back to direct query');
    return query(args);
  }

  // Generate transaction ID for tracking
  const transactionId = `tx_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

  // Execute with incremented recursion depth and transaction state
  return await rlsRecursionTracker.run(currentDepth + 1, async () => {
    return await transactionStateTracker.run({ hasRlsContext: true, transactionId }, async () => {
      // Use transaction to ensure context is set atomically
      return await client.$transaction(async (tx: PrismaTransactionContext) => {
        await applyRlsContextVars(tx, authContext);

        // Execute the original operation ON the transaction client.
        // Calling the extension `query` continuation here would run
        // OUTSIDE this transaction on a different pooled connection,
        // losing the session variables — a known Prisma extension
        // limitation — so the operation is re-dispatched on `tx`.
        const txAny = tx as unknown as Record<string, unknown>;
        if (model === undefined) {
          const rawOp = txAny[operation] as (a: unknown) => Promise<unknown>;
          return await rawOp.call(tx, args);
        }
        const delegate = model.charAt(0).toLowerCase() + model.slice(1);
        const modelOps = txAny[delegate] as Record<string, (a: unknown) => Promise<unknown>>;
        return await modelOps[operation]!(args);
      });
    });
  });
}

/**
 * Cache for RLS context decisions to optimize performance.
 *
 * @remarks
 * - Stores decisions per model/operation combination
 * - Reduces repeated evaluation overhead
 * - Thread-safe for concurrent operations
 */
const rlsContextCache = new Map<string, boolean>();

/**
 * Determines if operation needs RLS context with caching optimization.
 *
 * @param model - Prisma model name
 * @param operation - Operation type (find, create, update, delete)
 * @returns true if RLS context should be set
 */
function shouldSetRlsContext(model?: string, operation?: string): boolean {
  // Create cache key
  const cacheKey = `${model || 'unknown'}:${operation || 'unknown'}`;

  // Check cache first
  if (rlsContextCache.has(cacheKey)) {
    return rlsContextCache.get(cacheKey)!;
  }

  // Skip RLS for system-level operations.
  // AuthEvent stays exempt: it is append-only forensic evidence written
  // inside flows that predate a resolved identity. Tenant is NOT exempt:
  // since RLS-84 the table is force-protected and every query must carry
  // a resolved actor context, failing closed at the database otherwise.
  //
  // count/groupBy/aggregate are ordinary reads and must carry actor context
  // exactly like findMany: exempting them made every aggregation executed
  // outside an RLS transaction fail closed to zero rows under the restricted
  // production database role, corrupting pagination totals, dashboards, and
  // count-based invariants. The raw-family entries are inert for
  // authenticated contexts (model-less operations are always wrapped) but
  // document that raw callers own their boundary semantics.
  const systemModels = ['AuthEvent'];
  const systemOperations = ['raw', 'queryRaw', 'executeRaw'];

  let shouldSet = true;

  if (systemModels.includes(model || '')) {
    shouldSet = false;
  } else if (systemOperations.includes(operation || '')) {
    shouldSet = false;
  } else if (!model || !operation) {
    // Skip for undefined model/operation (edge cases)
    shouldSet = false;
  }

  // Cache the decision
  rlsContextCache.set(cacheKey, shouldSet);

  return shouldSet;
}

/**
 * Utility class for managing auth context with validation and debugging.
 *
 * @remarks
 * - Provides helper methods for context management
 * - Ensures consistent context setting across the application
 * - Includes validation and debugging capabilities
 */
export class AuthContextManager {
  /**
   * Sets auth context for the current request with validation.
   *
   * @param context - Authentication context
   * @throws Error - When context validation fails
   */
  static setContext(context: PrismaAuthContext): void {
    this.validateContext(context);
    authContextStorage.enterWith(context);
  }

  /**
   * Gets current auth context.
   *
   * @returns Current auth context or undefined
   */
  static getContext(): PrismaAuthContext | undefined {
    return authContextStorage.getStore();
  }

  /**
   * Clears auth context for the current asynchronous execution branch.
   *
   * `AsyncLocalStorage.disable()` is process-wide until the storage is
   * re-enabled, so using it at request completion can unlawfully erase the
   * context of unrelated concurrent requests. Entering an undefined store
   * affects only this execution branch; scoped `run` boundaries remain the
   * authoritative lifecycle mechanism.
   */
  static clearContext(): void {
    authContextStorage.enterWith(undefined);
  }

  /**
   * Runs a synchronous operation within an AsyncLocalStorage auth scope.
   *
   * Unlike enterWith, this binds the context to the execution scope in which
   * downstream handlers and their async continuations are created. Request
   * interceptors must use this form when wrapping lazy Observable pipelines.
   */
  static runWithContext<T>(context: PrismaAuthContext, operation: () => T): T {
    this.validateContext(context);
    return authContextStorage.run(context, operation);
  }

  /**
   * Runs operation with auth context and error handling.
   *
   * @param context - Authentication context
   * @param operation - Operation to run
   * @returns Result of the operation
   */
  static async withContext<T>(context: PrismaAuthContext, operation: () => Promise<T>): Promise<T> {
    this.validateContext(context);
    // The operation must be awaited INSIDE the run scope: PrismaPromises
    // are lazy — if the caller's promise is awaited outside `run`, the
    // query executes after the store has been restored and the extension
    // sees no context. Awaiting inside keeps the whole async chain in
    // the context.
    return await authContextStorage.run(context, async () => await operation());
  }

  /**
   * Runs an operation inside the pre-authentication boundary context.
   *
   * @param scope - Scope being authenticated (platform | tenant | customer)
   * @param operation - Operation to run (typically the auth service's
   *   register/login/refresh/logout persistence work)
   * @param tenantId - Tenant context for tenant-scoped auth (optional)
   * @returns Result of the operation
   *
   * @remarks
   * - Establishes an explicit pre-auth context — not an identity.
   * - Only whitelisted IAM bootstrap operations may execute inside.
   * - Intended for internal auth flow code only; it must never be
   *   installed from request data, headers, or client input.
   */
  static async withPreAuthContext<T>(
    scope: string,
    tenantId: string | undefined,
    operation: () => Promise<T>,
  ): Promise<T> {
    const context: PreAuthContext = { isPreAuth: true, scope, tenantId };
    this.validateContext(context);

    rlsLogger.log('PRE-AUTH BOUNDARY OPERATION STARTED', {
      scope,
      tenantId,
      timestamp: new Date().toISOString(),
    });

    try {
      // Await inside `run` — see withContext for why the lazy
      // PrismaPromise must resolve within the AsyncLocalStorage scope.
      return await authContextStorage.run(context, async () => await operation());
    } finally {
      rlsLogger.log('PRE-AUTH BOUNDARY OPERATION COMPLETED', {
        scope,
        timestamp: new Date().toISOString(),
      });
    }
  }

  /**
   * Runs an operation inside the public storefront read boundary.
   *
   * @param operation - Operation to run (catalog reads only)
   * @returns Result of the operation
   *
   * @remarks
   * - Maps to `app.actor_kind = 'public'` — the `public_read_*` policies
   *   expose published catalog data only.
   * - Server-side code establishes this for unauthenticated catalog reads;
   *   it must never be installed from request data.
   */
  static async withPublicReadContext<T>(
    operation: () => Promise<T>,
    options?: { allowTransactionalRawReads?: boolean },
  ): Promise<T> {
    const context: PublicReadContext = { isPublicRead: true };
    const execute = async () =>
      await authContextStorage.run(context, async () => await operation());
    if (options?.allowTransactionalRawReads) {
      return await publicReadRawTransactionTracker.run(true, execute);
    }
    // Await inside `run` — see withContext for why the lazy PrismaPromise
    // must resolve within the AsyncLocalStorage scope.
    return await execute();
  }

  /**
   * Runs a multi-statement unit of work in ONE transaction with the
   * ambient context's RLS session variables applied once.
   *
   * @param client - Extended Prisma client (`prisma.db`)
   * @param operation - Transaction body; receives the interactive tx client
   * @returns Result of the operation
   *
   * @remarks
   * - Must be called inside `withContext` / `withPreAuthContext` /
   *   `withInternalContext` — it uses the ambient context and refuses to
   *   run without one (fail-closed).
   * - Inner `tx.*` operations pass through the extension, see the
   *   transaction marker, and execute directly on this transaction —
   *   preserving atomicity and ensuring the session variables apply to
   *   the same connection as the queries.
   * - Per-op `SET LOCAL` on a separate connection would silently lose the
   *   RLS context, so multi-statement flows must use this helper.
   */
  static async withRlsTransaction<T>(
    client: PrismaClient,
    operation: (tx: unknown) => Promise<T>,
  ): Promise<T> {
    const context = authContextStorage.getStore();
    if (!context) {
      throw new Error('withRlsTransaction requires an active auth context (fail-closed)');
    }
    this.validateContext(context);

    const transactionId = `tx_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    return await rlsRecursionTracker.run(1, async () => {
      return await transactionStateTracker.run({ hasRlsContext: true, transactionId }, async () => {
        return await client.$transaction(async (tx) => {
          const txClient = tx as unknown as PrismaTransactionContext;
          await internalRlsOpTracker.run(true, async () => {
            if (isPreAuthContext(context)) {
              await txClient.$executeRaw`SELECT set_config('app.actor_kind', 'anonymous', true)`;
              await txClient.$executeRaw`SELECT set_config('app.tenant_id', '', true)`;
            } else if (isPublicReadContext(context)) {
              await txClient.$executeRaw`SELECT set_config('app.actor_kind', 'public', true)`;
              await txClient.$executeRaw`SELECT set_config('app.tenant_id', '', true)`;
            } else {
              const tenantId = context.tenantId ?? '';
              const customerId = context.scope === 'customer' ? context.accountId : '';
              await txClient.$executeRaw`SELECT set_config('app.actor_kind', ${context.scope}, true)`;
              await txClient.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
              await txClient.$executeRaw`SELECT set_config('app.account_id', ${context.accountId}, true)`;
              await txClient.$executeRaw`SELECT set_config('app.current_customer_id', ${customerId}, true)`;
            }
          });
          return operation(tx);
        });
      });
    });
  }

  /**
   * Validates auth context structure.
   *
   * @param context - Authentication context to validate
   * @throws Error - When context is invalid
   */
  private static validateContext(context: PrismaAuthContext): void {
    if (!context) {
      throw new Error('Auth context cannot be null or undefined');
    }

    // Pre-auth boundary contexts carry no identity by design.
    if (isPreAuthContext(context)) {
      if (!context.scope || typeof context.scope !== 'string') {
        throw new Error('Pre-auth context must have a valid scope');
      }
      if (context.tenantId !== undefined && typeof context.tenantId !== 'string') {
        throw new Error('Pre-auth context tenantId must be a string if provided');
      }
      return;
    }

    // Public read contexts carry no identity and no fields to validate.
    if (isPublicReadContext(context)) {
      return;
    }

    if (!context.accountId || typeof context.accountId !== 'string') {
      throw new Error('Auth context must have a valid accountId');
    }

    if (!context.scope || typeof context.scope !== 'string') {
      throw new Error('Auth context must have a valid scope');
    }

    if (!context.identityId || typeof context.identityId !== 'string') {
      throw new Error('Auth context must have a valid identityId');
    }

    // tenantId is optional, but if present must be a string
    if (context.tenantId !== undefined && typeof context.tenantId !== 'string') {
      throw new Error('Auth context tenantId must be a string if provided');
    }
  }

  /**
   * Debug method to check current context state.
   *
   * @returns Debug information about current context
   */
  static debugInfo(): {
    hasContext: boolean;
    contextInfo?: Partial<AuthContext> & { isPreAuth?: boolean; isPublicRead?: boolean };
    timestamp: string;
  } {
    const context = this.getContext();
    return {
      hasContext: !!context,
      contextInfo: context
        ? isPreAuthContext(context)
          ? { isPreAuth: true, scope: context.scope, tenantId: context.tenantId }
          : isPublicReadContext(context)
            ? { isPublicRead: true }
            : {
                accountId: context.accountId,
                scope: context.scope,
                identityId: context.identityId,
                tenantId: context.tenantId,
              }
        : undefined,
      timestamp: new Date().toISOString(),
    };
  }

  /**
   * Creates an internal system context for background operations.
   *
   * @param systemType - Type of internal system operation
   * @param accountId - Account ID to associate with the operation
   * @param reason - Reason for the bypass
   * @returns Internal system context
   */
  static createInternalContext(
    systemType: 'cron' | 'seeder' | 'migration' | 'admin',
    accountId: string,
    reason: string,
  ): InternalSystemContext {
    const context: InternalSystemContext = {
      accountId,
      scope: 'platform', // Internal systems always have platform scope
      identityId: 'system', // System identity
      isInternalSystem: true,
      systemType,
      reason,
    };

    this.validateContext(context);
    return context;
  }

  /**
   * Runs operation with internal system context and heavy logging.
   *
   * @param systemType - Type of internal system operation
   * @param accountId - Account ID to associate with the operation
   * @param reason - Reason for the bypass
   * @param operation - Operation to run
   * @returns Result of the operation
   */
  static async withInternalContext<T>(
    systemType: 'cron' | 'seeder' | 'migration' | 'admin',
    accountId: string,
    reason: string,
    operation: () => Promise<T>,
  ): Promise<T> {
    const context = this.createInternalContext(systemType, accountId, reason);

    rlsLogger.warn(`INTERNAL SYSTEM OPERATION STARTED: ${systemType}`, {
      systemType,
      accountId,
      reason,
      timestamp: new Date().toISOString(),
    });

    try {
      const result = await this.withContext(context, operation);

      rlsLogger.log(`INTERNAL SYSTEM OPERATION COMPLETED: ${systemType}`, {
        systemType,
        accountId,
        success: true,
        timestamp: new Date().toISOString(),
      });

      return result;
    } catch (error) {
      rlsLogger.error(`INTERNAL SYSTEM OPERATION FAILED: ${systemType}`, {
        systemType,
        accountId,
        error: error instanceof Error ? error.message : 'Unknown error',
        timestamp: new Date().toISOString(),
      });
      throw error;
    }
  }
}
