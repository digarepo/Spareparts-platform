#!/usr/bin/env node
// Synthetic benchmark catalog generator (DEP155).
//
// Generates large synthetic catalogs (10k/50k products) with variants,
// part numbers, taxonomy assignments and fitment edges using bulk SQL.
// BENCHMARKING ONLY: writes through a privileged connection as synthetic
// data in staging, never in production. Requires a tenant to target —
// pass BENCH_TENANT_ID or the script uses the first tenant.
//
// Usage:
//   DATABASE_URL=postgresql://... node tooling/seed-bench-catalog.mjs --products 10000
//   DATABASE_URL=postgresql://... node tooling/seed-bench-catalog.mjs --products 50000 --batch 2000

import pg from 'pg';

const args = process.argv.slice(2);
const get = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : fallback;
};
const PRODUCT_COUNT = Number(get('products', '10000'));
const BATCH = Number(get('batch', '2000'));
const BENCH_TAG = `bench-${PRODUCT_COUNT}`;

const client = new pg.Client({ connectionString: process.env.DATABASE_URL });
await client.connect();

const tenantResult = process.env.BENCH_TENANT_ID
  ? { rows: [{ id: process.env.BENCH_TENANT_ID }] }
  : await client.query(`SELECT id FROM "Tenant" ORDER BY "createdAt" ASC LIMIT 1`);
if (tenantResult.rows.length === 0) {
  console.error('No tenant exists — bootstrap a tenant before seeding benchmark data');
  process.exit(1);
}
const tenantId = tenantResult.rows[0].id;
console.log(`seeding ${PRODUCT_COUNT} synthetic products for tenant ${tenantId}`);

// Disable RLS effect by using the migration-role connection as-is; synthetic
// rows carry the real tenant so application reads stay correct.

const categories = await client.query(
  `SELECT id FROM "Taxonomy" WHERE "deletedAt" IS NULL LIMIT 20`,
);
const categoryIds = categories.rows.map((row) => row.id);
if (categoryIds.length === 0) {
  console.error('No taxonomy categories exist — seed base taxonomy first');
  process.exit(1);
}
const vehicles = await client.query(`SELECT id FROM vehicles LIMIT 50`);
const vehicleIds = vehicles.rows.map((row) => row.id);

function ulidLike(index) {
  return `01BENCH${String(index).padStart(20, '0')}`.slice(0, 26);
}

let inserted = 0;
const started = performance.now();
for (let base = 0; base < PRODUCT_COUNT; base += BATCH) {
  const size = Math.min(BATCH, PRODUCT_COUNT - base);
  await client.query('BEGIN');
  const productValues = [];
  const variantValues = [];
  const partValues = [];
  const taxonomyValues = [];
  const fitmentValues = [];
  for (let i = 0; i < size; i += 1) {
    const n = base + i;
    const id = ulidLike(n);
    const sku = `BENCH-${n}`;
    productValues.push(
      `('${id}','${tenantId}','${BENCH_TAG}-product-${n}','Bench Product ${n}','published','bench description ${n}', now(), now(), now())`,
    );
    variantValues.push(
      `('${id}v','${tenantId}','${id}','${sku}','Bench Variant ${n}','{}'::jsonb, now(), now())`,
    );
    partValues.push(`('${id}p','${tenantId}','${id}','oem','BPN${n}','BPN${n}', now(), now())`);
    const cat = categoryIds[n % categoryIds.length];
    taxonomyValues.push(`('${id}','${cat}','${tenantId}', now())`);
    if (vehicleIds.length > 0 && n % 2 === 0) {
      const veh = vehicleIds[n % vehicleIds.length];
      fitmentValues.push(
        `('${id}f','${tenantId}','${id}','${veh}','fit', NULL, NULL, 'merchant', 'bench-seeder', now(), now())`,
      );
    }
  }
  // Column order verified against schema: adjust if the schema drifts —
  // the insert fails loudly rather than corrupting data.
  await client.query(
    `INSERT INTO "Product" (id, "tenantId", slug, name, status, description, "createdAt", "updatedAt", "publishedAt") VALUES ${productValues.join(',')} ON CONFLICT DO NOTHING`,
  );
  await client.query(
    `INSERT INTO "Variant" (id, "tenantId", "productId", sku, name, attributes, "createdAt", "updatedAt") VALUES ${variantValues.join(',')} ON CONFLICT DO NOTHING`,
  );
  await client
    .query(
      `INSERT INTO part_numbers (id, tenant_id, product_id, kind, value, normalized_value, created_at, updated_at) VALUES ${partValues.join(',')} ON CONFLICT DO NOTHING`,
    )
    .catch(async (error) => {
      // Column naming differs across schema versions — introspect once.
      const columns = await client.query(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'part_numbers' ORDER BY ordinal_position`,
      );
      throw new Error(
        `part_numbers insert failed (${error.message}); actual columns: ${columns.rows.map((r) => r.column_name).join(',')}`,
      );
    });
  await client.query(
    `INSERT INTO "ProductTaxonomy" ("productId", "taxonomyId", "tenantId", "createdAt") VALUES ${taxonomyValues.join(',')} ON CONFLICT DO NOTHING`,
  );
  if (fitmentValues.length > 0) {
    await client
      .query(
        `INSERT INTO fitment_edges (id, tenant_id, product_id, vehicle_id, kind, year_start, year_end, source, asserted_by, created_at, updated_at) VALUES ${fitmentValues.join(',')} ON CONFLICT DO NOTHING`,
      )
      .catch((error) => {
        throw new Error(`fitment insert failed: ${error.message}`);
      });
  }
  await client.query('COMMIT');
  inserted += size;
  console.log(`  ${inserted}/${PRODUCT_COUNT}`);
}
const seconds = ((performance.now() - started) / 1000).toFixed(1);
console.log(`done: ${inserted} products in ${seconds}s`);
await client.end();
