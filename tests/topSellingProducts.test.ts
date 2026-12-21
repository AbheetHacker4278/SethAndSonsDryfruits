import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppInstance } from '../server/app.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';

describe('Dynamic All-Time Top Selling Products (/api/products/top-selling)', () => {
  let mongod: MongoMemoryServer;
  let instance: AppInstance | null = null;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
  }, 60_000);

  afterAll(async () => {
    await mongod?.stop();
  });

  afterEach(async () => {
    if (instance) {
      await instance.close();
      instance = null;
    }
  });

  beforeEach(() => {
    clearRateLimitStore();
  });

  it('dynamically ranks top 3 published products by all-time performance, excludes cancelled/returned/drafts, and leaks zero business secrets', async () => {
    instance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}rh_top_selling_dynamic`,
        nodeEnv: 'test',
        isProduction: false,
      },
      startQueueWorker: false,
    });

    // Clear seeded orders in the isolated test DB so we test from a clean baseline
    await instance.db.models.OrderItem.deleteMany({});
    await instance.db.models.Order.deleteMany({});

    // 1. Empty orders DB -> empty productIds and catalog_fallback source
    const emptyRes = await request(instance.app).get('/api/products/top-selling?limit=3');
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.productIds).toEqual([]);
    expect(emptyRes.body.source).toBe('catalog_fallback');
    expect(emptyRes.headers['cache-control']).toContain('no-cache');

    const now = new Date().toISOString();
    const published = await instance.db.models.Product.find(
      { status: 'published' },
      { id: 1, name: 1, category: 1, image: 1, unit: 1, _id: 0 }
    )
      .limit(4)
      .lean<Array<{ id: string; name: string; category: string; image: string; unit: string }>>();
    expect(published.length).toBeGreaterThanOrEqual(4);
    const [pA, pB, pC, pD] = published;

    const makeOrder = async (
      id: string,
      status: string,
      product: typeof pA,
      quantity: number,
      subtotal: number
    ) => {
      const activeInstance = instance!;
      await activeInstance.db.models.Order.create({
        id,
        orderNumber: `TS-${id.toUpperCase()}`,
        customerId: 'cust_top_test',
        deliveryAddress: JSON.stringify({ city: 'Surat', state: 'Gujarat' }),
        customerSnapshot: JSON.stringify({ name: 'Test Buyer', email: 'buyer@example.com' }),
        subtotal,
        totalAmount: subtotal,
        status,
        paymentMethod: 'COD',
        paymentStatus: status === 'delivered' ? 'paid' : 'pending',
        createdAt: now,
        updatedAt: now,
      });
      await activeInstance.db.models.OrderItem.create({
        id: `oi_${id}`,
        orderId: id,
        productId: product.id,
        productName: product.name,
        productImage: product.image,
        category: product.category,
        unit: product.unit,
        unitPrice: subtotal / Math.max(1, quantity),
        quantity,
        subtotal,
      });
    };

    // Initial ranking: pC (5000) > pA (3000) > pB (1500); cancelled/returned pD (99999) MUST be excluded
    await makeOrder('ord_1', 'delivered', pA, 2, 3000);
    await makeOrder('ord_2', 'confirmed', pB, 1, 1500);
    await makeOrder('ord_3', 'delivered', pC, 3, 5000);
    await makeOrder('ord_cancel', 'cancelled', pD, 10, 99999);
    await makeOrder('ord_ret', 'returned', pD, 10, 99999);

    const res1 = await request(instance.app).get('/api/products/top-selling?limit=3');
    expect(res1.status).toBe(200);
    expect(res1.body.source).toBe('all_time_orders');
    expect(res1.body.productIds).toEqual([pC.id, pA.id, pB.id]);

    // Verify strictly public-safe payload (no revenue/profit/cost/orders leakage)
    expect(Object.keys(res1.body).sort()).toEqual(['productIds', 'source', 'updatedAt']);

    // New higher-performing order for pD dynamically promotes pD to #1 immediately
    await makeOrder('ord_4', 'processing', pD, 5, 12000);
    const res2 = await request(instance.app).get('/api/products/top-selling?limit=3');
    expect(res2.status).toBe(200);
    expect(res2.body.productIds).toEqual([pD.id, pC.id, pA.id]);

    // Draft product exclusion
    await instance.db.models.Product.updateOne({ id: pD.id }, { $set: { status: 'draft' } });
    const res3 = await request(instance.app).get('/api/products/top-selling?limit=3');
    expect(res3.status).toBe(200);
    expect(res3.body.productIds).toEqual([pC.id, pA.id, pB.id]);

    // Component wiring check
    const parallaxSrc = readFileSync(
      resolve(process.cwd(), 'src/components/ParallaxSection.tsx'),
      'utf8'
    );
    expect(parallaxSrc).toContain('fetchTopSellingProductIds');
    expect(parallaxSrc).toContain('#1 Best Seller');
    expect(parallaxSrc).toContain('order-1 md:order-2');
    expect(parallaxSrc).toContain('data-watermark="true"');
  }, 45_000);
});
