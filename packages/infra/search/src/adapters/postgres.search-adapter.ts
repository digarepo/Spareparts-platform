import { createHash } from 'node:crypto';
import type {
  ProductSearchAdapter,
  ProductSearchExecutionRequest,
  ProductSearchResult,
  ProductSearchResultEnvelope,
} from './product-search-adapter.interface';

/**
 * PostgreSQL-backed product search adapter (DEP152-001).
 *
 * @remarks
 * Reads the system of record directly through the caller's RLS-scoped Prisma
 * client. Compared to the Elasticsearch adapter this is STRONGER on freshness
 * (zero projection lag) and intentionally weaker on relevance sophistication
 * (weighted field-match scoring instead of BM25/tf-idf analysis). Both are
 * documented provider differences, never silent behavioral forks.
 *
 * Indexing lifecycle methods are honest no-ops: the database is already the
 * index. The projection queue still drains naturally through the same sync
 * pipeline, so no special casing exists anywhere else in the system.
 */

/** Minimal query surface the adapter needs — satisfied by an RLS-scoped transaction client. */
export interface PostgresSearchExecutor {
  $queryRawUnsafe<T>(query: string, ...values: unknown[]): Promise<T>;
}

/**
 * Transaction boundary the adapter runs inside.
 *
 * @remarks Raw SQL does NOT pass through Prisma model-operation interception,
 * so the caller MUST supply a boundary that establishes the PostgreSQL RLS
 * session context (app.actor_kind / app.tenant_id / ...) before any query
 * runs. In the API this is AuthContextManager.withRlsTransaction. Tenant
 * isolation therefore remains double-enforced: explicit visibility filters in
 * the query plus fail-closed RLS policies at the database.
 */
export interface PostgresSearchTransactionProvider {
  withTransaction<T>(operation: (executor: PostgresSearchExecutor) => Promise<T>): Promise<T>;
}

const DEFAULT_FIELD_WEIGHTS: Record<string, number> = {
  name: 4,
  sku: 3,
  category: 2,
  description: 1,
  attributes: 1,
};

const NEUTRAL_RANKABLE_FIELDS = new Set(['name', 'description', 'sku', 'category', 'attributes']);
const OPEN_ENDED_SENTINEL_YEAR = 2100;
const EXPANSION_HORIZON_OFFSET_YEARS = 2;
const ADAPTER_VERSION = 'postgres-search-adapter.v1';

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (character) => `\\${character}`);
}

/** Normalizes a part number the same way catalog ingestion does: uppercase alphanumeric. */
export function normalizePartNumberForSearch(value: string): string {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export class PostgresSearchAdapter implements ProductSearchAdapter {
  constructor(
    private readonly transactions: PostgresSearchTransactionProvider,
    private readonly connectivity: PostgresSearchExecutor,
  ) {}

  /**
   * Connectivity check. Deliberately uses the bare executor, not the RLS
   * transaction provider: SELECT 1 touches no RLS-protected table, and health
   * checks legitimately run outside any caller auth context.
   */
  async ping(): Promise<void> {
    await this.connectivity.$queryRawUnsafe('SELECT 1');
  }

  /**
   * Executes product search directly against system-of-record tables.
   *
   * @remarks Tenant isolation is double-enforced: visibility filters mirror
   * the Elasticsearch adapter semantics exactly, and the underlying queries
   * additionally execute inside the caller's RLS transaction context.
   */
  async searchProducts(
    request: ProductSearchExecutionRequest,
  ): Promise<ProductSearchResultEnvelope> {
    const horizon = new Date().getUTCFullYear() + EXPANSION_HORIZON_OFFSET_YEARS;
    const built = this.buildWhereClause(request, horizon);
    const orderBy = this.buildOrderBy(request);
    const offset = (request.query.page - 1) * request.query.limit;

    const { rows, total, categoryRows } = await this.transactions.withTransaction(
      async (executor) => {
        const rows = await executor.$queryRawUnsafe<
          Array<{
            id: string;
            tenant_id: string;
            slug: string;
            name: string;
            status: string;
            score: number;
            matched_fields: string[] | null;
            total_count: bigint | number;
          }>
        >(
          `
      WITH filtered AS (
        SELECT p.id, p."tenantId" AS tenant_id, p.slug, p.name, p.status,
               p."publishedAt", p."updatedAt",
               (${built.scoreExpression}) AS score,
               (${built.matchedFieldsExpression}) AS matched_fields
        FROM "Product" p
        WHERE ${built.whereSql}
      ),
      counted AS (
        SELECT *, count(*) OVER() AS total_count FROM filtered
      )
      SELECT id, tenant_id, slug, name, status, score, matched_fields, total_count
      FROM counted
      ${orderBy}
      LIMIT ${request.query.limit} OFFSET ${offset}
      `,
          ...built.params,
        );

        const total = rows.length > 0 ? Number(rows[0]?.total_count ?? 0) : 0;
        const categoryRows = rows.length
          ? await executor.$queryRawUnsafe<Array<{ productId: string; taxonomyId: string }>>(
              `SELECT "productId" AS "productId", "taxonomyId" AS "taxonomyId" FROM "ProductTaxonomy" WHERE "productId" = ANY($1)`,
              rows.map((row) => row.id),
            )
          : [];
        return { rows, total, categoryRows };
      },
    );
    const categoriesByProduct = new Map<string, string[]>();
    for (const row of categoryRows) {
      const list = categoriesByProduct.get(row.productId) ?? [];
      list.push(row.taxonomyId);
      categoriesByProduct.set(row.productId, list);
    }

    return {
      authoritative: false,
      consistency: 'eventual',
      asOf: new Date().toISOString(),
      warnings: [],
      results: rows.map((row) => ({
        entityType: 'product' as const,
        productId: row.id,
        tenantId: row.tenant_id,
        slug: row.slug,
        name: row.name,
        status: row.status as 'draft' | 'published' | 'inactive',
        categoryIds: categoriesByProduct.get(row.id) ?? [],
        score: Number(row.score),
        explanation: {
          matchedFields: (row.matched_fields ?? []).filter(
            (field): field is 'name' | 'description' | 'sku' | 'category' | 'attributes' =>
              ['name', 'description', 'sku', 'category', 'attributes'].includes(field),
          ),
          rankingFactors: ['text_match', 'explicit_filters'],
          deterministicTieBreaker: 'product_id' as const,
        },
      })),
      pagination: {
        page: request.query.page,
        limit: request.query.limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / request.query.limit),
      },
    };
  }

  /**
   * Builds the WHERE clause and scoring expressions. Visibility semantics
   * mirror visibilityFiltersForContext exactly: customer sees published only,
   * tenant sees own tenant exactly, platform observes across tenants.
   */
  private buildWhereClause(
    request: ProductSearchExecutionRequest,
    horizon: number,
  ): {
    whereSql: string;
    scoreExpression: string;
    matchedFieldsExpression: string;
    params: unknown[];
  } {
    const params: unknown[] = [];
    const conditions: string[] = [];
    const push = (value: unknown): string => {
      params.push(value);
      return `$${params.length}`;
    };

    if (request.context.scope === 'customer') {
      conditions.push(`p.status = 'published'`);
    } else if (request.context.scope === 'tenant') {
      if (!request.context.tenantId) throw new Error('Tenant search context is missing tenantId');
      conditions.push(`p."tenantId" = ${push(request.context.tenantId)}`);
    } else if (request.context.scope !== 'platform') {
      throw new Error('Unsupported search visibility context');
    }

    for (const categoryId of request.query.categoryIds) {
      conditions.push(
        `EXISTS (SELECT 1 FROM "ProductTaxonomy" pt WHERE pt."productId" = p.id AND pt."taxonomyId" = ${push(categoryId)})`,
      );
    }

    for (const [key, values] of Object.entries(request.query.attributes)) {
      if (!/^[a-zA-Z0-9_]+$/.test(key)) {
        throw new Error(`Attribute filter key is not safe: ${key}`);
      }
      const valueArray = push(values);
      conditions.push(
        `EXISTS (
          SELECT 1 FROM "Variant" v
          WHERE v."productId" = p.id AND v.deleted_at IS NULL AND (
            v.attributes->>'${key}' = ANY(${valueArray}::text[])
            OR v.attributes->'${key}' ?| ${valueArray}::text[]
          )
        )`,
      );
    }

    if (request.query.fitVehicleId) {
      const vehicleId = request.query.fitVehicleId;
      const coverage = `
        GREATEST(COALESCE(fe.year_start, veh.year_start), veh.year_start) AS cover_start,
        LEAST(
          COALESCE(fe.year_end, CASE WHEN veh.year_end >= ${OPEN_ENDED_SENTINEL_YEAR} THEN ${horizon} ELSE LEAST(veh.year_end, ${horizon}) END),
          CASE WHEN veh.year_end >= ${OPEN_ENDED_SENTINEL_YEAR} THEN ${horizon} ELSE LEAST(veh.year_end, ${horizon}) END
        ) AS cover_end`;
      if (request.query.fitYear !== undefined) {
        const year = request.query.fitYear;
        conditions.push(
          `EXISTS (
            SELECT 1 FROM fitment_edges fe JOIN vehicles veh ON veh.id = fe.vehicle_id
            WHERE fe.product_id = p.id AND fe.vehicle_id = ${push(vehicleId)} AND fe.kind = 'fit'
              AND ${push(year)} BETWEEN
                GREATEST(COALESCE(fe.year_start, veh.year_start), veh.year_start)
                AND LEAST(
                  COALESCE(fe.year_end, CASE WHEN veh.year_end >= ${OPEN_ENDED_SENTINEL_YEAR} THEN ${horizon} ELSE LEAST(veh.year_end, ${horizon}) END),
                  CASE WHEN veh.year_end >= ${OPEN_ENDED_SENTINEL_YEAR} THEN ${horizon} ELSE LEAST(veh.year_end, ${horizon}) END
                )
          )`,
        );
        conditions.push(
          `NOT EXISTS (
            SELECT 1 FROM fitment_edges fe JOIN vehicles veh ON veh.id = fe.vehicle_id
            WHERE fe.product_id = p.id AND fe.vehicle_id = ${push(vehicleId)} AND fe.kind = 'exclusion'
              AND ${push(year)} BETWEEN
                GREATEST(COALESCE(fe.year_start, veh.year_start), veh.year_start)
                AND LEAST(
                  COALESCE(fe.year_end, CASE WHEN veh.year_end >= ${OPEN_ENDED_SENTINEL_YEAR} THEN ${horizon} ELSE LEAST(veh.year_end, ${horizon}) END),
                  CASE WHEN veh.year_end >= ${OPEN_ENDED_SENTINEL_YEAR} THEN ${horizon} ELSE LEAST(veh.year_end, ${horizon}) END
                )
          )`,
        );
      } else {
        conditions.push(
          `EXISTS (
            SELECT 1 FROM fitment_edges fe JOIN vehicles veh ON veh.id = fe.vehicle_id
            WHERE fe.product_id = p.id AND fe.vehicle_id = ${push(vehicleId)} AND fe.kind = 'fit'
              AND GREATEST(COALESCE(fe.year_start, veh.year_start), veh.year_start) <= LEAST(
                COALESCE(fe.year_end, CASE WHEN veh.year_end >= ${OPEN_ENDED_SENTINEL_YEAR} THEN ${horizon} ELSE LEAST(veh.year_end, ${horizon}) END),
                CASE WHEN veh.year_end >= ${OPEN_ENDED_SENTINEL_YEAR} THEN ${horizon} ELSE LEAST(veh.year_end, ${horizon}) END
              )
          )`,
        );
        // Full-span exclusion: hidden only when exclusions cover every year in
        // the vehicle span — mirroring isFullSpanExclusion exactly.
        conditions.push(
          `NOT EXISTS (
            SELECT 1 FROM vehicles veh2
            WHERE veh2.id = ${push(vehicleId)}
              AND NOT EXISTS (
                SELECT 1 FROM generate_series(
                  veh2.year_start,
                  CASE WHEN veh2.year_end >= ${OPEN_ENDED_SENTINEL_YEAR} THEN ${horizon} ELSE LEAST(veh2.year_end, ${horizon}) END
                ) AS span_year
                WHERE NOT EXISTS (
                  SELECT 1 FROM fitment_edges fe2
                  WHERE fe2.product_id = p.id AND fe2.vehicle_id = veh2.id AND fe2.kind = 'exclusion'
                    AND span_year BETWEEN
                      GREATEST(COALESCE(fe2.year_start, veh2.year_start), veh2.year_start)
                      AND LEAST(
                        COALESCE(fe2.year_end, CASE WHEN veh2.year_end >= ${OPEN_ENDED_SENTINEL_YEAR} THEN ${horizon} ELSE LEAST(veh2.year_end, ${horizon}) END),
                        CASE WHEN veh2.year_end >= ${OPEN_ENDED_SENTINEL_YEAR} THEN ${horizon} ELSE LEAST(veh2.year_end, ${horizon}) END
                      )
                )
              )
              AND EXISTS (
                SELECT 1 FROM fitment_edges fe3
                WHERE fe3.product_id = p.id AND fe3.vehicle_id = veh2.id AND fe3.kind = 'exclusion'
              )
          )`,
        );
      }
    }

    // Text matching with weighted field scoring. Mirrors the ES adapter's
    // phrase expansion: the raw query plus synonym expansions, best_fields
    // semantics approximated by per-field weight summation.
    const overrides = Object.fromEntries(
      Object.entries(request.relevance?.fieldWeights ?? {}).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number',
      ),
    );
    const weights: Record<string, number> = { ...DEFAULT_FIELD_WEIGHTS, ...overrides };
    for (const [field, weight] of Object.entries(weights)) {
      if (!NEUTRAL_RANKABLE_FIELDS.has(field)) {
        throw new Error(`Ranking field is not approved or neutral: ${field}`);
      }
      if (weight !== undefined && (!Number.isFinite(weight) || weight < 0 || weight > 10)) {
        throw new Error(`Ranking weight for ${field} must be between 0 and 10`);
      }
    }

    const rawQuery = request.query.query.trim();
    const phrases = new Set<string>(rawQuery ? [rawQuery] : []);
    for (const synonym of request.relevance?.synonyms ?? []) {
      const normalizedTerms = synonym.terms.map((term: string) => term.toLowerCase());
      if (normalizedTerms.some((term) => rawQuery.toLowerCase().includes(term))) {
        for (const term of synonym.terms as string[]) phrases.add(term);
        phrases.add(synonym.terms.join(' '));
      }
    }

    const scoreParts: string[] = [];
    const matchedParts: string[] = [];
    if (rawQuery) {
      const textConditions: string[] = [];
      for (const phrase of phrases) {
        const pattern = push(`%${escapeLikePattern(phrase)}%`);
        const normalizedPattern = push(normalizePartNumberForSearch(phrase));
        const fieldConditions: string[] = [];
        if ((weights.name ?? 0) > 0) {
          fieldConditions.push(`p.name ILIKE ${pattern}`);
        }
        if ((weights.description ?? 0) > 0) {
          fieldConditions.push(`COALESCE(p.description, '') ILIKE ${pattern}`);
        }
        if ((weights.sku ?? 0) > 0) {
          fieldConditions.push(`EXISTS (
            SELECT 1 FROM "Variant" v WHERE v."productId" = p.id AND v.deleted_at IS NULL AND v.sku ILIKE ${pattern}
          )`);
          fieldConditions.push(`EXISTS (
            SELECT 1 FROM part_numbers pn WHERE pn.product_id = p.id AND pn.normalized_value = ${normalizedPattern}
          )`);
        }
        if ((weights.category ?? 0) > 0) {
          fieldConditions.push(`EXISTS (
            SELECT 1 FROM "ProductTaxonomy" pt JOIN "Taxonomy" t ON t.id = pt."taxonomyId"
            WHERE pt."productId" = p.id AND t.label ILIKE ${pattern}
          )`);
        }
        if ((weights.attributes ?? 0) > 0) {
          fieldConditions.push(`EXISTS (
            SELECT 1 FROM "Variant" v WHERE v."productId" = p.id AND v.deleted_at IS NULL
              AND v.attributes::text ILIKE ${pattern}
          )`);
        }
        if (fieldConditions.length > 0) {
          textConditions.push(`(${fieldConditions.join(' OR ')})`);
        }
      }
      if (textConditions.length > 0) {
        conditions.push(`(${textConditions.join(' OR ')})`);
      }

      const primaryPattern = push(`%${escapeLikePattern(rawQuery)}%`);
      const primaryNormalized = push(normalizePartNumberForSearch(rawQuery));
      const scoreField = (field: string, condition: string): void => {
        const weight = weights[field] ?? 0;
        if (weight > 0) {
          scoreParts.push(`(CASE WHEN ${condition} THEN ${weight} ELSE 0 END)`);
          matchedParts.push(`(CASE WHEN ${condition} THEN '${field}' ELSE NULL END)`);
        }
      };
      scoreField('name', `p.name ILIKE ${primaryPattern}`);
      scoreField('description', `COALESCE(p.description, '') ILIKE ${primaryPattern}`);
      scoreField(
        'sku',
        `(EXISTS (SELECT 1 FROM "Variant" v WHERE v."productId" = p.id AND v.deleted_at IS NULL AND v.sku ILIKE ${primaryPattern})
          OR EXISTS (SELECT 1 FROM part_numbers pn WHERE pn.product_id = p.id AND pn.normalized_value = ${primaryNormalized}))`,
      );
      scoreField(
        'category',
        `EXISTS (SELECT 1 FROM "ProductTaxonomy" pt JOIN "Taxonomy" t ON t.id = pt."taxonomyId" WHERE pt."productId" = p.id AND t.label ILIKE ${primaryPattern})`,
      );
      scoreField(
        'attributes',
        `EXISTS (SELECT 1 FROM "Variant" v WHERE v."productId" = p.id AND v.deleted_at IS NULL AND v.attributes::text ILIKE ${primaryPattern})`,
      );
    }

    const scoreExpression = scoreParts.length > 0 ? scoreParts.join(' + ') : '0';
    const matchedFieldsExpression =
      matchedParts.length > 0
        ? `ARRAY(SELECT x FROM unnest(ARRAY[${matchedParts.join(', ')}]) AS x WHERE x IS NOT NULL)`
        : `ARRAY[]::text[]`;

    return {
      whereSql: conditions.length > 0 ? conditions.join(' AND ') : 'TRUE',
      scoreExpression,
      matchedFieldsExpression,
      params,
    };
  }

  private buildOrderBy(request: ProductSearchExecutionRequest): string {
    if (request.query.sort === 'name_asc') return 'ORDER BY name ASC NULLS LAST, id ASC';
    if (request.query.sort === 'name_desc') return 'ORDER BY name DESC NULLS LAST, id ASC';
    if (request.query.sort === 'newest') {
      return 'ORDER BY "publishedAt" DESC NULLS LAST, "updatedAt" DESC, id ASC';
    }
    return 'ORDER BY score DESC, id ASC';
  }

  // --- Indexing lifecycle: honest no-ops. The database IS the index. ---

  async createProductIndex(_indexName: string): Promise<void> {
    // No-op: PostgreSQL reads the system of record; there is no physical index
    // lifecycle. Documented provider difference (DEP152-001).
  }

  async indexProductDocuments(_indexName: string, _documents: unknown[]): Promise<void> {
    // No-op: products become searchable at commit time in the system of record.
    // The projection queue drains through this path unchanged.
  }

  async deleteProductDocuments(_indexName: string, _productIds: string[]): Promise<void> {
    // No-op: deletions are visible immediately because reads are live.
  }

  async swapProductIndexAlias(_aliasName: string, _indexName: string): Promise<void> {
    // No-op: no alias indirection exists without physical indices.
  }

  async deleteIndex(_indexName: string): Promise<void> {
    // No-op: nothing physical to drop.
  }

  /** Counts indexable products in the system of record — the honest analog of an index document count. */
  async countIndexDocuments(_indexName: string): Promise<number> {
    return this.transactions.withTransaction(async (executor) => {
      const rows = await executor.$queryRawUnsafe<Array<{ count: bigint | number }>>(
        `SELECT count(*) AS count FROM "Product"`,
      );
      return Number(rows[0]?.count ?? 0);
    });
  }

  productMappingHash(): string {
    return createHash('sha256').update(ADAPTER_VERSION).digest('hex');
  }
}
