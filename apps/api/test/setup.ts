import { beforeAll, afterAll, beforeEach, afterEach } from 'vitest';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '@spareparts/db/client';
import Redis from 'ioredis';

// Test infrastructure configuration
const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ||
  'postgresql://test_spareparts:test_spareparts@localhost:5434/test_spareparts';
const REDIS_TEST_DB = parseInt(process.env.REDIS_TEST_DB || '15', 10);
const REDIS_KEY_PREFIX = process.env.REDIS_KEY_PREFIX || 'test:idempotency:';

// The delivery worker scheduler must never activate inside test application
// boots: background passes would race fixture control and produce
// nondeterministic interference. Worker behavior is exercised through
// explicit service/scheduler construction in the dedicated suites, which
// re-set this variable per test after the guard has run.
process.env.ORDER_EVENT_DELIVERY_WORKER_ENABLED = 'false';
process.env.ORDER_CONFIRMATION_POLICY_MODE = 'off';

// The application under test must write into the same logical Redis database
// the harness cleans. Without this override the app resolves REDIS_DB=0 from
// the repository .env while cleanup scans the test database — keys leak
// across files and runs, and idempotency/rate-limit state contaminates
// later assertions. Set before any application module can boot.
process.env.REDIS_DB = String(REDIS_TEST_DB);

// Integration suites intentionally exercise many requests through shared
// loopback actors. Keep abuse controls enabled, but use high operational
// ceilings unless a test explicitly overrides them.
for (const name of [
  'RATE_LIMIT_AUTHENTICATION_PER_MINUTE',
  'RATE_LIMIT_WEBHOOK_PER_MINUTE',
  'RATE_LIMIT_PUBLIC_READ_PER_MINUTE',
  'RATE_LIMIT_CUSTOMER_PER_MINUTE',
  'RATE_LIMIT_TENANT_PER_MINUTE',
  'RATE_LIMIT_PLATFORM_PER_MINUTE',
  'RATE_LIMIT_SEARCH_READ_PER_MINUTE',
  'RATE_LIMIT_CART_MUTATION_PER_MINUTE',
  'RATE_LIMIT_CHECKOUT_ATTEMPT_PER_MINUTE',
  'RATE_LIMIT_PAYMENT_ATTEMPT_PER_MINUTE',
  'RATE_LIMIT_AUTH_LOGIN_PER_MINUTE',
  'RATE_LIMIT_AUTH_MFA_VERIFY_PER_MINUTE',
  'RATE_LIMIT_AUTH_PASSWORD_RESET_REQUEST_PER_MINUTE',
  'RATE_LIMIT_AUTH_PASSWORD_RESET_CONFIRM_PER_MINUTE',
  'RATE_LIMIT_AUTH_EMAIL_VERIFICATION_RESEND_PER_MINUTE',
  'RATE_LIMIT_AUTH_EMAIL_VERIFICATION_CONFIRM_PER_MINUTE',
  'RATE_LIMIT_STAFF_PASSWORD_RESET_PER_MINUTE',
  'RATE_LIMIT_STAFF_MFA_RESET_PER_MINUTE',
  'RATE_LIMIT_STAFF_SESSION_REVOKE_PER_MINUTE',
  'RATE_LIMIT_ORDER_EVENT_REPLAY_PER_MINUTE',
]) {
  process.env[name] ??= '10000';
}

// Cleanup/fixture management runs as the privileged migration role — RLS
// would silently filter DELETEs issued by the restricted application role
// (no actor context → zero visible rows → false isolation). Derived from
// the dev superuser URL repointed at the test database.
const DEV_DATABASE_URL = process.env.DATABASE_URL;
const CLEANUP_DATABASE_URL =
  process.env.SEED_DATABASE_URL ||
  (DEV_DATABASE_URL
    ? DEV_DATABASE_URL.replace(
        /\/[^/?]+(\?.*)?$/,
        `/${new URL(TEST_DATABASE_URL).pathname.slice(1)}`,
      )
    : TEST_DATABASE_URL);

// Global test infrastructure
let prisma: PrismaClient;
let adminPrisma: PrismaClient;
let redis: Redis;

/**
 * Initialize Redis client for tests (DB 15 with prefix)
 */
async function initializeRedis(): Promise<Redis> {
  const redisClient = new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: parseInt(process.env.REDIS_PORT || '6379', 10),
    password: process.env.REDIS_PASSWORD,
    db: REDIS_TEST_DB,
    retryDelayOnFailover: 100,
    maxRetriesPerRequest: 3,
  });

  // Test Redis connection
  try {
    const pong = await redisClient.ping();
    console.log(`✅ Redis test connection established (DB ${REDIS_TEST_DB}): ${pong}`);
    return redisClient;
  } catch (error) {
    console.error('❌ Redis test connection failed:', error);
    throw new Error('REDIS_NOT_READY: Unable to connect to Redis test database', {
      cause: error,
    });
  }
}

/**
 * Initialize Prisma client for tests
 */
async function initializePrisma(): Promise<PrismaClient> {
  const testPrisma = createPrismaClient(TEST_DATABASE_URL);

  try {
    await testPrisma.$connect();

    // Test database connection
    await testPrisma.$queryRaw`SELECT 1`;
    console.log('✅ Prisma test connection established');
    return testPrisma;
  } catch (error) {
    console.error('❌ Prisma test connection failed:', error);
    throw new Error('DATABASE_NOT_READY: Unable to connect to test database', { cause: error });
  }
}

/**
 * Clean up Redis test keys
 */
async function cleanupRedis(): Promise<void> {
  if (!redis) return;

  try {
    const keys = new Set<string>();
    // Canonical runtime keys are `spareparts:<environment>:<feature>:...`;
    // the legacy prefix covers direct fixture writes through the harness
    // client. Both patterns stay inside the test-exclusive logical database.
    for (const pattern of [`${REDIS_KEY_PREFIX}*`, 'spareparts:*']) {
      for (const key of await redis.keys(pattern)) keys.add(key);
    }
    if (keys.size > 0) {
      await redis.del(...keys.values());
      console.log(`🧹 Cleaned up ${keys.size} Redis test keys`);
    }
  } catch (error) {
    console.warn('⚠️ Redis cleanup warning:', error);
  }
}

/**
 * Clean up test database tables
 */
/**
 * Tables the test suite may populate, in FK-safe truncation order.
 * Names must match the actual schema (quoted PascalCase for IAM models).
 */
const CLEANUP_TABLES = [
  'customer_vehicles',
  'fitment_edges',
  'part_numbers',
  'vehicles',
  'guest_conversion_audit',
  'guest_sessions',
  'search_audit_log',
  'search_relevance_config',
  'search_index_metadata',
  'delivery_confirmations',
  'tracking_events',
  'shipment_status_history',
  'shipment_items',
  'shipments',
  'fulfillment_status_history',
  'fulfillment_items',
  'fulfillments',
  'buyer_receipt_confirmations',
  'payment_coverage_projections',
  'payment_provider_events',
  'payment_escrow_controls',
  'payment_attempts',
  'payments',
  'payment_session_splits',
  'payment_session_orders',
  'payment_sessions',
  'platform_audit_events',
  'merchant_notification_entries',
  'merchant_push_subscriptions',
  'merchant_notification_preferences',
  'tenant_operating_hours',
  'order_event_deliveries',
  'order_events',
  'order_event_worker_heartbeats',
  'order_status_history',
  'order_items',
  'orders',
  'cart_status_history',
  'cart_items',
  'carts',
  'auth_events',
  'inventory_audit_events',
  'inventory_stock_counts',
  'stock_movements',
  'inventory_allocations',
  'inventory_reservations',
  'inventory_items',
  'AccountRole',
  'Session',
  'password_reset_tokens',
  'email_verification_tokens',
  'PasswordCredential',
  'customer_profiles',
  'customer_addresses',
  'Account',
  'Identity',
  'RolePermission',
  'Permission',
  'Role',
  'product_media',
  'media_assets',
  'ProductStatusHistory',
  'ProductTaxonomyHistory',
  'ProductStatus',
  'ProductTaxonomy',
  'Variant',
  'Product',
  'Taxonomy',
  'TenantMembership',
  'User',
  'Tenant',
  // Mutable operational and test-written audit state. These are never
  // reference data: every row originates from test activity, and residue
  // leaks across files when left behind. The only public tables deliberately
  // absent from this list are CartStatus and OrderStatus, which are
  // provisioned lookup definitions, and the migration ledger itself.
  'merchant_order_views',
  'notification_events',
  'order_confirmation_decisions',
  'tenant_confirmation_preferences',
  'order_payment_collections',
  'search_projection_queue',
  'shipment_item_returns',
  'tenant_compliance_documents',
  'tenant_governance_flags',
  'tenant_governance_events',
  'staff_governance_events',
  'staff_invitation_tokens',
  'staff_profiles',
  'mfa_enrollments',
  'mfa_recovery_codes',
  'password_histories',
  'admin_audit_saved_views',
  'supervisor_access_log',
  'policy_deployment_snapshots',
  'CatalogMutationAudit',
  'OrderTransitionAudit',
  'TenantSettingsAudit',
] as const;

/**
 * Clean up test database tables.
 *
 * Truncates only tables that actually exist (checked against
 * information_schema). A truncation failure on an existing table is a
 * hard error — silent skips would mean false test isolation.
 */
async function cleanupDatabase(): Promise<void> {
  if (!adminPrisma) return;

  const existing = new Set(
    (
      await adminPrisma.$queryRaw<{ tablename: string }[]>`
        SELECT tablename FROM pg_tables WHERE schemaname = 'public'`
    ).map((r) => r.tablename),
  );

  const present = CLEANUP_TABLES.filter((t) => existing.has(t));
  const missing = CLEANUP_TABLES.filter((t) => !existing.has(t));
  if (missing.length > 0) {
    console.warn(`⚠️ Cleanup skipped absent tables: ${missing.join(', ')}`);
  }

  // Runs as the privileged migration role: TRUNCATE is not subject to RLS,
  // and CASCADE clears dependent rows regardless of table order.
  for (const table of present) {
    await adminPrisma.$executeRawUnsafe(`TRUNCATE TABLE "${table}" RESTART IDENTITY CASCADE;`);
  }

  console.log('🧹 Cleaned up test database tables');
}

beforeAll(async () => {
  console.log('🚀 Setting up test infrastructure...');

  try {
    // Initialize Redis (DB 15)
    redis = await initializeRedis();

    // Initialize Prisma (test database)
    prisma = await initializePrisma();
    adminPrisma = createPrismaClient(CLEANUP_DATABASE_URL);
    await adminPrisma.$connect();
    (globalThis as any).prisma = prisma;
    (globalThis as any).redis = redis;
    (globalThis as any).REDIS_KEY_PREFIX = REDIS_KEY_PREFIX;

    // Initial cleanup
    await cleanupRedis();
    await cleanupDatabase();

    console.log('✅ Test infrastructure ready');
  } catch (error) {
    console.error('❌ Test infrastructure setup failed:', error);
    process.exit(1);
  }
});

beforeEach(async () => {
  // Clean up before each test to ensure isolation
  await cleanupRedis();
});

afterEach(async () => {
  // Clean up after each test
  await cleanupRedis();
});

afterAll(async () => {
  console.log('🧹 Tearing down test infrastructure...');

  try {
    // Final cleanup
    await cleanupRedis();
    await cleanupDatabase();

    // Disconnect
    if (redis) {
      await redis.quit();
    }
    if (prisma) {
      await prisma.$disconnect();
    }
    if (adminPrisma) {
      await adminPrisma.$disconnect();
    }

    console.log('✅ Test infrastructure torn down');
  } catch (error) {
    console.error('❌ Test infrastructure teardown failed:', error);
  }
});

// Global test utilities
declare global {
  var prisma: PrismaClient;
  var redis: Redis;
  var REDIS_KEY_PREFIX: string;
}

// Globals are assigned inside beforeAll after real initialization —
// assigning at module scope would export `undefined`.
