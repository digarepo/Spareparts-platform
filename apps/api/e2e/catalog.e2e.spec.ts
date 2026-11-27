import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AppModule } from '../src/app.module';

/**
 * Catalog HTTP boundary e2e.
 *
 * The catalog endpoints are intentionally unguarded: anonymous storefront
 * traffic reads published catalog data through the bounded public-read
 * context (actor_kind='public'), while tenant mutations require an
 * authenticated tenant context. Client-supplied actor/tenant headers are
 * ignored by design — this spec proves the boundary over the real HTTP
 * path against the restricted application role.
 */
describe('Catalog API Boundary E2E', () => {
  let app: INestApplication;
  let server: ReturnType<typeof app.getHttpServer>;

  // The legacy forged-header set this spec once relied on — kept here so
  // every test documents that it has no effect.
  const FORGED_HEADERS = {
    'X-Tenant-ID': 'test-tenant',
    'X-Actor-Kind': 'tenant',
    'X-Actor-User-ID': 'test-user',
    'X-Actor-Tenant-ID': 'test-tenant',
  };

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
    server = app.getHttpServer();
  });

  afterAll(async () => {
    await app.close();
  });

  describe('Health Check', () => {
    it('should return 200 for health check', async () => {
      const response = await request(server).get('/health').expect(200);
      expect(response.body).toEqual({ ok: true });
    });

    it('reports dependency readiness without tenant or secret data', async () => {
      const response = await request(server).get('/health/ready').expect(200);
      expect(response.body).toEqual({
        ok: true,
        dependencies: { postgres: 'ok', redis: 'ok' },
      });
    });

    it('propagates and generates correlation identifiers', async () => {
      const supplied = await request(server)
        .get('/health')
        .set('x-correlation-id', 'phase08-correlation-test')
        .expect(200);
      expect(supplied.headers['x-correlation-id']).toBe('phase08-correlation-test');

      const generated = await request(server).get('/health').expect(200);
      expect(generated.headers['x-correlation-id']).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
    });
  });

  describe('Public catalog reads', () => {
    it('lists published products for anonymous storefront traffic', async () => {
      const response = await request(server).get('/catalog/products').expect(200);
      expect(response.body).toHaveProperty('products');
      expect(Array.isArray(response.body.products)).toBe(true);
      // Every product visible to the public boundary must be published —
      // drafts/inactive rows are withheld by the public_read_* policies.
      for (const p of response.body.products) {
        expect(p.status).toBe('published');
      }
    });

    it('forces status=published even when a draft filter is requested', async () => {
      const response = await request(server).get('/catalog/products?status=draft').expect(200);
      for (const p of response.body.products) {
        expect(p.status).toBe('published');
      }
    });

    it('lists taxonomies for anonymous navigation', async () => {
      const response = await request(server).get('/catalog/taxonomies').expect(200);
      expect(response.body).toHaveProperty('taxonomies');
      expect(Array.isArray(response.body.taxonomies)).toBe(true);
    });

    it('returns 404 for a non-existent product', async () => {
      await request(server).get('/catalog/products/01NONEXISTENT000000000000').expect(404);
    });
  });

  describe('Tenant mutations are rejected for anonymous/forged requests', () => {
    const product = {
      name: 'E2E Boundary Product',
      sku: 'E2E-BOUNDARY-001',
      description: 'must not be created',
    };
    const taxonomy = { label: 'E2E Boundary Taxonomy', parentId: null };

    it('rejects product creation without authentication', async () => {
      await request(server).post('/catalog/products').send(product).expect(400);
    });

    it('rejects product creation with forged tenant headers', async () => {
      await request(server).post('/catalog/products').set(FORGED_HEADERS).send(product).expect(400);
    });

    it('rejects taxonomy creation with forged tenant headers', async () => {
      await request(server)
        .post('/catalog/taxonomies')
        .set(FORGED_HEADERS)
        .send(taxonomy)
        .expect(400);
    });

    it('rejects platform-actor forgery for taxonomy creation', async () => {
      await request(server)
        .post('/catalog/taxonomies')
        .set({ 'X-Actor-Kind': 'platform', 'X-Actor-User-ID': 'forged-admin' })
        .send({ ...taxonomy, isPlatformOwned: true })
        .expect(400);
    });

    it('rejects product publish with forged tenant headers', async () => {
      // The product lookup runs under the public-read boundary and finds
      // nothing, so the mutation is rejected with 404 before reaching the
      // tenant check — no write is ever attempted.
      await request(server)
        .post('/catalog/products/01NONEXISTENT000000000000/publish')
        .set(FORGED_HEADERS)
        .expect(404);
    });

    it('rejects variant creation with forged tenant headers', async () => {
      // Same shape: the parent product lookup fails closed under the
      // public boundary → 404, and no variant is written.
      await request(server)
        .post('/catalog/variants')
        .set(FORGED_HEADERS)
        .send({ productId: 'x', sku: 'x', name: 'x' })
        .expect(404);
    });
  });
});
