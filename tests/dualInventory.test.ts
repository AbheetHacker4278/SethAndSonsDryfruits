import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp, type AppInstance } from '../server/app.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';
import { type EmailTransport, type OutboundEmailPayload } from '../server/services/emailProvider.ts';
import { type MediaStorageService } from '../server/services/cloudinaryService.ts';
import { migrateDualInventory } from '../server/db/mongo.ts';

function createSpyTransport(): EmailTransport & { sent: OutboundEmailPayload[] } {
  const sent: OutboundEmailPayload[] = [];
  return {
    sent,
    async send(payload) {
      sent.push(payload);
      return {
        provider: 'smtp',
        messageId: `<dual-inv-test-${sent.length}@asuleshseth.com>`,
      };
    },
    getSummary() {
      return {
        provider: 'smtp',
        mode: 'test-spy',
        configured: true,
        fromEmail: 'aseth9588@gmail.com',
        hostHint: 'test:587',
        trackingEnabled: false,
      };
    },
  };
}

function createSpyMediaStorage(): MediaStorageService {
  return {
    isConfigured: () => true,
    async verifyConnection() {
      return { ok: true, configured: true, latencyMs: 5, detail: 'Test media storage OK' };
    },
    async uploadBuffer(params) {
      return {
        url: `https://res.cloudinary.com/demo/image/upload/v1/${params.filename}`,
        publicId: `dual/test/${params.filename}`,
        bytes: params.buffer.length,
      };
    },
    async deleteAsset() {
      return true;
    },
  };
}

function extractCookieValue(setCookies: string[] | string | undefined, name: string): string {
  if (!setCookies) return '';
  const list = Array.isArray(setCookies) ? setCookies : [setCookies];
  for (const c of list) {
    const match = c.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    if (match) return decodeURIComponent(match[1]);
  }
  return '';
}

async function getAgentWithCsrf(app: AppInstance['app']) {
  const agent = request.agent(app);
  const res = await agent.get('/api/auth/me');
  const csrf = extractCookieValue(res.headers['set-cookie'], 'as_csrf');
  return { agent, csrf };
}

async function loginAdminViaOtp(
  agent: ReturnType<typeof request.agent>,
  csrf: string,
  sent: OutboundEmailPayload[],
  email = 'aseth9588@gmail.com'
) {
  const reqRes = await agent
    .post('/api/auth/admin-otp/request')
    .set('x-csrf-token', csrf)
    .send({ email });
  expect(reqRes.status).toBe(200);
  const mail = [...sent]
    .reverse()
    .find(m => m.to === email && m.subject.includes('Admin Portal Login OTP'));
  expect(mail).toBeTruthy();
  const otp = mail!.text.match(/\b(\d{6})\b/)?.[1];
  expect(otp).toBeTruthy();
  const verifyRes = await agent
    .post('/api/auth/admin-otp/verify')
    .set('x-csrf-token', csrf)
    .send({ email, otp, rememberMe: true });
  expect(verifyRes.status).toBe(200);
  return extractCookieValue(verifyRes.headers['set-cookie'], 'as_csrf') || csrf;
}

async function loginPatron(app: AppInstance['app']) {
  const { agent, csrf: initCsrf } = await getAgentWithCsrf(app);
  const res = await agent
    .post('/api/auth/login')
    .set('x-csrf-token', initCsrf)
    .send({ email: 'vikram.seth@heritage.in', password: 'Patron@2026!' });
  expect(res.status).toBe(200);
  const csrf = extractCookieValue(res.headers['set-cookie'], 'as_csrf') || initCsrf;
  return { agent, csrf };
}

const SURAT_ADDRESS = {
  fullName: 'Vikramaditya Seth',
  mobileNumber: '9812345678',
  houseFlat: '14 Heritage Mansion',
  streetArea: 'Ring Road, Vesu',
  deliveryAddress: '14 Heritage Mansion, Ring Road, Vesu',
  city: 'Surat',
  state: 'Gujarat',
  pincode: '395007',
};

const MUMBAI_ADDRESS = {
  fullName: 'Vikramaditya Seth',
  mobileNumber: '9812345678',
  houseFlat: '902 Sea View Tower',
  streetArea: 'Worli Sea Face',
  deliveryAddress: '902 Sea View Tower, Worli Sea Face',
  city: 'Mumbai',
  state: 'Maharashtra',
  pincode: '400018',
};

describe('Dual Inventory Management + Non-Surat Order Request & Procurement System (30 Tests)', () => {
  let mongod: MongoMemoryServer;
  let dbCounter = 0;
  let instance: AppInstance;
  let spyMedia: ReturnType<typeof createSpyMediaStorage>;
  let spyTransport: ReturnType<typeof createSpyTransport>;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
  }, 60_000);

  afterAll(async () => {
    try {
      await mongod?.stop({ doCleanup: true, force: true });
    } catch {
      // Windows mongod cleanup fallback after SIGKILL
    }
  }, 30_000);

  beforeEach(async () => {
    clearRateLimitStore();
    spyMedia = createSpyMediaStorage();
    spyTransport = createSpyTransport();
    instance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}dual_inv_test_${++dbCounter}`,
        nodeEnv: 'test',
        isProduction: false,
        emailWebhookSecret: 'dual-inv-webhook-secret',
        adminSeedEmail: 'aseth9588@gmail.com',
        adminSeedPassword: 'RoyalAdmin@2026!',
      },
      emailTransport: spyTransport,
      mediaStorage: spyMedia,
      startQueueWorker: false,
    });
  }, 30_000);

  afterEach(async () => {
    try {
      await instance?.db?.conn?.dropDatabase();
    } catch {
      // Ignore drop errors on cleanup
    }
    await instance?.close();
  });

  async function getPoolSnapshot(productId: string) {
    const prod = await instance.db.models.Product.findOne({ id: productId }).lean();
    const suratInv = await instance.db.models.Inventory.findOne({ productId, inventoryType: 'SURAT' }).lean();
    const nonSuratInv = await instance.db.models.Inventory.findOne({ productId, inventoryType: 'NON_SURAT' }).lean();
    return {
      productStock: Number(prod?.stock ?? 0),
      suratAvailable: Number(suratInv?.availableQuantity ?? suratInv?.stockQuantity ?? 0),
      nonSuratAvailable: Number(nonSuratInv?.availableQuantity ?? nonSuratInv?.stockQuantity ?? 0),
      nonSuratReserved: Number(nonSuratInv?.reservedQuantity ?? 0),
      nonSuratMode: String(nonSuratInv?.availabilityMode || 'ON_DEMAND'),
      nonSuratEnabled: Boolean(nonSuratInv?.isEnabled ?? true),
    };
  }

  // =========================================================================
  // 1. INVENTORY ISOLATION (Tests 1 - 6)
  // =========================================================================

  it('Test 1: Surat order deducts ONLY from Surat inventory and leaves Non-Surat untouched', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    await adminAgent
      .put('/api/admin/inventory/non-surat/kaju/availability')
      .set('x-csrf-token', adminCsrf)
      .send({ isEnabled: true, availabilityMode: 'READY_STOCK' });
    await adminAgent
      .post('/api/admin/inventory/non-surat/adjust')
      .set('x-csrf-token', adminCsrf)
      .send({ productId: 'kaju', movementType: 'stock_in', quantity: 10, reason: 'Seed NS pool' });

    const before = await getPoolSnapshot('kaju');
    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);

    const orderRes = await custAgent
      .post('/api/orders')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'kaju', quantity: 2 }], deliveryAddress: SURAT_ADDRESS });
    expect(orderRes.status).toBe(201);
    expect(orderRes.body.order.fulfillmentSource).toBe('SURAT');

    const after = await getPoolSnapshot('kaju');
    expect(after.productStock).toBe(before.productStock - 2);
    expect(after.suratAvailable).toBe(before.suratAvailable - 2);
    expect(after.nonSuratAvailable).toBe(before.nonSuratAvailable);
  });

  it('Test 2: Non-Surat READY_STOCK order deducts ONLY from Non-Surat inventory and leaves Surat untouched', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    await adminAgent
      .put('/api/admin/inventory/non-surat/kaju/availability')
      .set('x-csrf-token', adminCsrf)
      .send({ isEnabled: true, availabilityMode: 'READY_STOCK' });
    await adminAgent
      .post('/api/admin/inventory/non-surat/adjust')
      .set('x-csrf-token', adminCsrf)
      .send({ productId: 'kaju', movementType: 'stock_in', quantity: 8, reason: 'Seed NS ready stock' });

    const before = await getPoolSnapshot('kaju');
    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);

    const orderRes = await custAgent
      .post('/api/orders')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'kaju', quantity: 3 }], deliveryAddress: MUMBAI_ADDRESS });
    expect(orderRes.status).toBe(201);
    expect(orderRes.body.order.fulfillmentSource).toBe('NON_SURAT');

    const after = await getPoolSnapshot('kaju');
    expect(after.nonSuratAvailable).toBe(before.nonSuratAvailable - 3);
    expect(after.productStock).toBe(before.productStock);
    expect(after.suratAvailable).toBe(before.suratAvailable);
  });

  it('Test 3: Non-Surat procurement receipt increases ONLY Non-Surat stock', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    const before = await getPoolSnapshot('badam');
    const createRes = await adminAgent
      .post('/api/admin/procurement')
      .set('x-csrf-token', adminCsrf)
      .send({ productId: 'badam', purchaseQuantity: 12, purchaseCost: 650, status: 'ORDERED' });
    expect(createRes.status).toBe(201);

    const recRes = await adminAgent
      .post(`/api/admin/procurement/${createRes.body.procurement.id}/receive`)
      .set('x-csrf-token', adminCsrf)
      .send({ receivedQuantity: 12, idempotencyKey: 'proc-rec-iso-1' });
    expect(recRes.status).toBe(200);

    const after = await getPoolSnapshot('badam');
    expect(after.nonSuratAvailable).toBe(before.nonSuratAvailable + 12);
    expect(after.productStock).toBe(before.productStock);
    expect(after.suratAvailable).toBe(before.suratAvailable);
  });

  it('Test 4: Cancelling Non-Surat order restores ONLY Non-Surat stock (never adds to Surat)', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    await adminAgent
      .put('/api/admin/inventory/non-surat/kaju/availability')
      .set('x-csrf-token', adminCsrf)
      .send({ isEnabled: true, availabilityMode: 'READY_STOCK' });
    await adminAgent
      .post('/api/admin/inventory/non-surat/adjust')
      .set('x-csrf-token', adminCsrf)
      .send({ productId: 'kaju', movementType: 'stock_in', quantity: 6, reason: 'Seed NS for cancel' });

    const before = await getPoolSnapshot('kaju');
    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const orderRes = await custAgent
      .post('/api/orders')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'kaju', quantity: 2 }], deliveryAddress: MUMBAI_ADDRESS });
    expect(orderRes.status).toBe(201);

    const cancelRes = await custAgent
      .post(`/api/orders/${orderRes.body.order.orderNumber}/cancel`)
      .set('x-csrf-token', custCsrf)
      .send({ reason: 'Changed travel dates' });
    expect(cancelRes.status).toBe(200);

    const after = await getPoolSnapshot('kaju');
    expect(after.nonSuratAvailable).toBe(before.nonSuratAvailable);
    expect(after.productStock).toBe(before.productStock);
    expect(after.suratAvailable).toBe(before.suratAvailable);
  });

  it('Test 5: No automatic transfer between pools even when Surat has 100 units and Non-Surat has 0', async () => {
    await instance.db.models.Product.updateOne({ id: 'pista' }, { $set: { stock: 100, inStock: true } });
    await instance.db.models.Inventory.updateOne(
      { productId: 'pista', inventoryType: 'SURAT' },
      { $set: { stockQuantity: 100, availableQuantity: 100, availableStock: 100 } }
    );
    await instance.db.models.Inventory.updateOne(
      { productId: 'pista', inventoryType: 'NON_SURAT' },
      { $set: { stockQuantity: 0, availableQuantity: 0, availableStock: 0, reservedQuantity: 0, availabilityMode: 'ON_DEMAND', isEnabled: true } }
    );

    // Update patron's saved shipping address city to Mumbai so /api/products renders Non-Surat catalog view
    await instance.db.models.Customer.updateOne(
      { email: 'vikram.seth@heritage.in' },
      { $set: { 'shippingAddress.city': 'Mumbai', 'shippingAddress.state': 'Maharashtra', 'shippingAddress.pincode': '400018' } }
    );

    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const prodListRes = await custAgent.get('/api/products');
    expect(prodListRes.status).toBe(200);
    const pista = prodListRes.body.products.find((p: any) => p.id === 'pista');
    expect(pista.fulfillmentSource).toBe('NON_SURAT');
    expect(pista.nonSuratAvailability.availableQuantity).toBe(0);
    expect(pista.nonSuratAvailability.availabilityMode).toBe('ON_DEMAND');

    // Attempt Non-Surat order on 0 Non-Surat ON_DEMAND stock -> creates request, does not pull from Surat 100
    const res = await custAgent
      .post('/api/orders')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'pista', quantity: 2 }], deliveryAddress: MUMBAI_ADDRESS });
    expect(res.status).toBe(201);
    expect(res.body.isOrderRequest).toBe(true);
    expect(res.body.request.status).toBe('PENDING_ADMIN_REVIEW');

    const after = await getPoolSnapshot('pista');
    expect(after.productStock).toBe(100);
    expect(after.suratAvailable).toBe(100);
    expect(after.nonSuratAvailable).toBe(0);
  });

  it('Test 6: Running Dual Inventory migration repeatedly preserves existing stocks idempotently', async () => {
    const before = await getPoolSnapshot('kaju');
    await migrateDualInventory(instance.db);
    await migrateDualInventory(instance.db);
    const after = await getPoolSnapshot('kaju');
    expect(after.productStock).toBe(before.productStock);
    expect(after.suratAvailable).toBe(before.suratAvailable);
    expect(after.nonSuratAvailable).toBe(before.nonSuratAvailable);
  });

  // =========================================================================
  // 2. AVAILABILITY MODES (Tests 7 - 11)
  // =========================================================================

  it('Test 7: READY_STOCK product allows normal Non-Surat ordering and allocates stock atomically', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    await adminAgent
      .put('/api/admin/inventory/non-surat/badam/availability')
      .set('x-csrf-token', adminCsrf)
      .send({ isEnabled: true, availabilityMode: 'READY_STOCK' });
    await adminAgent
      .post('/api/admin/inventory/non-surat/adjust')
      .set('x-csrf-token', adminCsrf)
      .send({ productId: 'badam', movementType: 'stock_in', quantity: 5, reason: 'Ready stock batch' });

    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const orderRes = await custAgent
      .post('/api/orders')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'badam', quantity: 2 }], deliveryAddress: MUMBAI_ADDRESS });

    expect(orderRes.status).toBe(201);
    expect(orderRes.body.order.fulfillmentSource).toBe('NON_SURAT');
    const snap = await getPoolSnapshot('badam');
    expect(snap.nonSuratAvailable).toBe(3);
  });

  it('Test 8: ON_DEMAND product with zero Non-Surat stock creates PENDING_ADMIN_REVIEW request with zero deduction and no payment capture', async () => {
    const before = await getPoolSnapshot('badam');
    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const res = await custAgent
      .post('/api/orders')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'badam', quantity: 2 }], deliveryAddress: MUMBAI_ADDRESS });

    expect(res.status).toBe(201);
    expect(res.body.isOrderRequest).toBe(true);
    expect(res.body.request.status).toBe('PENDING_ADMIN_REVIEW');
    expect(res.body.request.paymentStatus).toBe('not_captured');
    expect(res.body.request.stockReserved).toBe(false);

    const after = await getPoolSnapshot('badam');
    expect(after.nonSuratAvailable).toBe(before.nonSuratAvailable);
    expect(after.nonSuratReserved).toBe(0);
    expect(after.productStock).toBe(before.productStock);
  });

  it('Test 9: UNAVAILABLE product blocks Non-Surat purchase/request cleanly', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    const upd = await adminAgent
      .put('/api/admin/inventory/non-surat/kaju/availability')
      .set('x-csrf-token', adminCsrf)
      .send({ isEnabled: true, availabilityMode: 'UNAVAILABLE' });
    expect(upd.status).toBe(200);

    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const res = await custAgent
      .post('/api/orders')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'kaju', quantity: 1 }], deliveryAddress: MUMBAI_ADDRESS });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PRODUCT_UNAVAILABLE_NON_SURAT');
  });

  it('Test 10: Disabled Non-Surat availability (isEnabled=false) blocks Non-Surat order/request', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    await adminAgent
      .put('/api/admin/inventory/non-surat/kaju/availability')
      .set('x-csrf-token', adminCsrf)
      .send({ isEnabled: false, availabilityMode: 'ON_DEMAND' });

    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const res = await custAgent
      .post('/api/orders')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'kaju', quantity: 1 }], deliveryAddress: MUMBAI_ADDRESS });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PRODUCT_UNAVAILABLE_NON_SURAT');
  });

  it('Test 11: Exceeding maximumOrderQuantity is rejected server-side', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    await adminAgent
      .put('/api/admin/inventory/non-surat/kaju/availability')
      .set('x-csrf-token', adminCsrf)
      .send({ isEnabled: true, availabilityMode: 'ON_DEMAND', maximumOrderQuantity: 2 });

    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const res = await custAgent
      .post('/api/orders')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'kaju', quantity: 3 }], deliveryAddress: MUMBAI_ADDRESS });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MAX_ORDER_QUANTITY_EXCEEDED');
  });

  // =========================================================================
  // 3. ORDER REQUESTS LIFECYCLE (Tests 12 - 17)
  // =========================================================================

  it('Test 12: Non-Surat request creation succeeds via dedicated /api/non-surat-requests endpoint', async () => {
    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const res = await custAgent
      .post('/api/non-surat-requests')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'badam', quantity: 2 }], deliveryAddress: MUMBAI_ADDRESS });

    expect(res.status).toBe(201);
    expect(res.body.isOrderRequest).toBe(true);
    expect(res.body.request.requestNumber).toMatch(/^NSR-/);
    expect(res.body.request.status).toBe('PENDING_ADMIN_REVIEW');
  });

  it('Test 13: Duplicate idempotencyKey submission returns existing request without creating duplicates', async () => {
    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const payload = {
      idempotencyKey: 'idem-nsr-unique-001',
      items: [{ productId: 'badam', quantity: 2 }],
      deliveryAddress: MUMBAI_ADDRESS,
    };

    const r1 = await custAgent.post('/api/non-surat-requests').set('x-csrf-token', custCsrf).send(payload);
    const r2 = await custAgent.post('/api/non-surat-requests').set('x-csrf-token', custCsrf).send(payload);

    expect(r1.status).toBe(201);
    expect(r2.status).toBe(200);
    expect(r2.body.idempotentReplay).toBe(true);
    expect(r2.body.request.id).toBe(r1.body.request.id);
    const count = await instance.db.models.NonSuratOrderRequest.countDocuments({
      idempotencyKey: 'idem-nsr-unique-001',
    });
    expect(count).toBe(1);
  });

  it('Test 14: Invalid request state transitions are rejected on the backend', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);
    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);

    const createRes = await custAgent
      .post('/api/non-surat-requests')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'badam', quantity: 1 }], deliveryAddress: MUMBAI_ADDRESS });
    const reqId = createRes.body.request.id;

    // Cannot jump straight from PENDING_ADMIN_REVIEW to COMPLETED or CONFIRMED without stock allocation
    const jumpCompleted = await adminAgent
      .post(`/api/admin/non-surat-requests/${reqId}/status`)
      .set('x-csrf-token', adminCsrf)
      .send({ status: 'COMPLETED' });
    expect(jumpCompleted.status).toBe(400);
    expect(jumpCompleted.body.code).toBe('INVALID_STATUS_TRANSITION');

    const jumpConfirm = await adminAgent
      .post(`/api/admin/non-surat-requests/${reqId}/confirm`)
      .set('x-csrf-token', adminCsrf)
      .send({});
    expect(jumpConfirm.status).toBe(400);
  });

  it('Test 15: Rejected request requires reason, deducts zero stock, and cannot be confirmed by customer', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);
    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);

    const createRes = await custAgent
      .post('/api/non-surat-requests')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'badam', quantity: 2 }], deliveryAddress: MUMBAI_ADDRESS });
    const reqNumber = createRes.body.request.requestNumber;

    // Missing reason rejected
    const missingReason = await adminAgent
      .post(`/api/admin/non-surat-requests/${reqNumber}/reject`)
      .set('x-csrf-token', adminCsrf)
      .send({ reason: '' });
    expect(missingReason.status).toBe(400);

    const rejectRes = await adminAgent
      .post(`/api/admin/non-surat-requests/${reqNumber}/reject`)
      .set('x-csrf-token', adminCsrf)
      .send({ reason: 'Seasonal crop unavailable for dispatch outside Surat' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.request.status).toBe('REJECTED');

    // Customer attempt to confirm REJECTED request fails
    const confirmRejected = await custAgent
      .post(`/api/non-surat-requests/${reqNumber}/confirm`)
      .set('x-csrf-token', custCsrf)
      .send({});
    expect(confirmRejected.status).toBe(400);

    const snap = await getPoolSnapshot('badam');
    expect(snap.nonSuratAvailable).toBe(0);
    expect(snap.nonSuratReserved).toBe(0);
  });

  it('Test 16: Request expiration releases reserved Non-Surat stock cleanly', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    await adminAgent
      .post('/api/admin/inventory/non-surat/adjust')
      .set('x-csrf-token', adminCsrf)
      .send({ productId: 'badam', movementType: 'stock_in', quantity: 10, reason: 'Stock before request' });

    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const createRes = await custAgent
      .post('/api/non-surat-requests')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'badam', quantity: 4 }], deliveryAddress: MUMBAI_ADDRESS });
    const reqId = createRes.body.request.id;

    // Approve & reserve stock
    const approveRes = await adminAgent
      .post(`/api/admin/non-surat-requests/${reqId}/approve`)
      .set('x-csrf-token', adminCsrf)
      .send({ awaitCustomerConfirmation: true });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.request.status).toBe('AWAITING_CUSTOMER_CONFIRMATION');

    const duringReserve = await getPoolSnapshot('badam');
    expect(duringReserve.nonSuratAvailable).toBe(6);
    expect(duringReserve.nonSuratReserved).toBe(4);

    // Expire request -> reserved stock must be restored back to Non-Surat available
    const expireRes = await adminAgent
      .post(`/api/admin/non-surat-requests/${reqId}/status`)
      .set('x-csrf-token', adminCsrf)
      .send({ status: 'EXPIRED', notes: 'Customer did not confirm within 48 hours' });
    expect(expireRes.status).toBe(200);

    const afterExpire = await getPoolSnapshot('badam');
    expect(afterExpire.nonSuratAvailable).toBe(10);
    expect(afterExpire.nonSuratReserved).toBe(0);
  });

  it('Test 17: Full happy path from request -> review -> procurement -> allocate -> confirm converts into NON_SURAT Order', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);
    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);

    const suratBefore = await getPoolSnapshot('badam');
    expect(suratBefore.nonSuratAvailable).toBe(0);

    // 1. Customer submits Non-Surat request
    const reqRes = await custAgent
      .post('/api/non-surat-requests')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'badam', quantity: 3 }], deliveryAddress: MUMBAI_ADDRESS });
    expect(reqRes.status).toBe(201);
    const reqId = reqRes.body.request.id;

    // 2. Admin reviews -> detects procurement needed -> UNDER_REVIEW -> PROCUREMENT_REQUIRED
    const revRes = await adminAgent
      .post(`/api/admin/non-surat-requests/${reqId}/review`)
      .set('x-csrf-token', adminCsrf)
      .send({ notes: 'Checking Non-Surat warehouse' });
    expect(revRes.status).toBe(200);
    expect(revRes.body.request.status).toBe('UNDER_REVIEW');

    const markProcRes = await adminAgent
      .post(`/api/admin/non-surat-requests/${reqId}/mark-procurement`)
      .set('x-csrf-token', adminCsrf)
      .send({ procurementNotes: 'Need 3kg Mamra almonds' });
    expect(markProcRes.status).toBe(200);
    expect(markProcRes.body.request.status).toBe('PROCUREMENT_REQUIRED');

    // 3. Create & receive procurement for Non-Surat only
    const poRes = await adminAgent
      .post('/api/admin/procurement')
      .set('x-csrf-token', adminCsrf)
      .send({ relatedRequestId: reqId, productId: 'badam', purchaseQuantity: 5, purchaseCost: 600 });
    expect(poRes.status).toBe(201);

    const recRes = await adminAgent
      .post(`/api/admin/procurement/${poRes.body.procurement.id}/receive`)
      .set('x-csrf-token', adminCsrf)
      .send({ receivedQuantity: 5, idempotencyKey: 'happy-path-rec-1' });
    expect(recRes.status).toBe(200);

    // 4. Allocate stock & notify customer for confirmation
    const allocRes = await adminAgent
      .post(`/api/admin/non-surat-requests/${reqId}/allocate-stock`)
      .set('x-csrf-token', adminCsrf)
      .send({});
    expect(allocRes.status).toBe(200);
    expect(allocRes.body.request.status).toBe('STOCK_ALLOCATED');
    expect(allocRes.body.request.stockReserved).toBe(true);

    const reqConfRes = await adminAgent
      .post(`/api/admin/non-surat-requests/${reqId}/request-confirmation`)
      .set('x-csrf-token', adminCsrf)
      .send({});
    expect(reqConfRes.status).toBe(200);
    expect(reqConfRes.body.request.status).toBe('AWAITING_CUSTOMER_CONFIRMATION');

    // 5. Customer confirms -> real NON_SURAT Order created & reserved stock committed
    const confRes = await custAgent
      .post(`/api/non-surat-requests/${reqRes.body.request.requestNumber}/confirm`)
      .set('x-csrf-token', custCsrf)
      .send({});
    expect(confRes.status).toBe(200);
    expect(confRes.body.order).toBeDefined();
    expect(confRes.body.order.fulfillmentSource).toBe('NON_SURAT');

    const finalSnap = await getPoolSnapshot('badam');
    expect(finalSnap.nonSuratAvailable).toBe(2); // 5 received - 3 committed
    expect(finalSnap.nonSuratReserved).toBe(0);
    expect(finalSnap.productStock).toBe(suratBefore.productStock);
    expect(finalSnap.suratAvailable).toBe(suratBefore.suratAvailable);
  });

  // =========================================================================
  // 4. PROCUREMENT (Tests 18 - 21)
  // =========================================================================

  it('Test 18: Procurement stock receipt increases Non-Surat availableQuantity and writes ledger tx', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    const createRes = await adminAgent
      .post('/api/admin/procurement')
      .set('x-csrf-token', adminCsrf)
      .send({ productId: 'pista', purchaseQuantity: 7, purchaseCost: 900 });
    expect(createRes.status).toBe(201);

    const recRes = await adminAgent
      .post(`/api/admin/procurement/${createRes.body.procurement.id}/receive`)
      .set('x-csrf-token', adminCsrf)
      .send({ receivedQuantity: 7, idempotencyKey: 'proc-18-key' });
    expect(recRes.status).toBe(200);
    expect(recRes.body.procurement.status).toBe('RECEIVED');

    const txRes = await adminAgent.get('/api/admin/inventory/transactions?inventoryType=NON_SURAT&productId=pista');
    expect(txRes.status).toBe(200);
    expect(txRes.body.transactions.some((t: any) => t.transactionType === 'PURCHASE_RECEIVED' && t.quantityChanged === 7)).toBe(true);
  });

  it('Test 19: Duplicate procurement stock receipt with same idempotencyKey does NOT double-add stock', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    const createRes = await adminAgent
      .post('/api/admin/procurement')
      .set('x-csrf-token', adminCsrf)
      .send({ productId: 'pista', purchaseQuantity: 6, purchaseCost: 900 });
    const procId = createRes.body.procurement.id;

    const r1 = await adminAgent
      .post(`/api/admin/procurement/${procId}/receive`)
      .set('x-csrf-token', adminCsrf)
      .send({ receivedQuantity: 6, idempotencyKey: 'dup-receipt-key-19' });
    const r2 = await adminAgent
      .post(`/api/admin/procurement/${procId}/receive`)
      .set('x-csrf-token', adminCsrf)
      .send({ receivedQuantity: 6, idempotencyKey: 'dup-receipt-key-19' });

    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r2.body.idempotentReplay).toBe(true);

    const snap = await getPoolSnapshot('pista');
    expect(snap.nonSuratAvailable).toBe(6);
  });

  it('Test 20: Partial procurement delivery updates PARTIALLY_RECEIVED -> RECEIVED accurately', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    const createRes = await adminAgent
      .post('/api/admin/procurement')
      .set('x-csrf-token', adminCsrf)
      .send({ productId: 'pista', purchaseQuantity: 10, purchaseCost: 850 });
    const procId = createRes.body.procurement.id;

    const part1 = await adminAgent
      .post(`/api/admin/procurement/${procId}/receive`)
      .set('x-csrf-token', adminCsrf)
      .send({ receivedQuantity: 4, idempotencyKey: 'partial-rec-1' });
    expect(part1.status).toBe(200);
    expect(part1.body.procurement.status).toBe('PARTIALLY_RECEIVED');
    expect(part1.body.procurement.receivedQuantity).toBe(4);
    expect((await getPoolSnapshot('pista')).nonSuratAvailable).toBe(4);

    const part2 = await adminAgent
      .post(`/api/admin/procurement/${procId}/receive`)
      .set('x-csrf-token', adminCsrf)
      .send({ receivedQuantity: 6, idempotencyKey: 'partial-rec-2' });
    expect(part2.status).toBe(200);
    expect(part2.body.procurement.status).toBe('RECEIVED');
    expect(part2.body.procurement.receivedQuantity).toBe(10);
    expect((await getPoolSnapshot('pista')).nonSuratAvailable).toBe(10);
  });

  it('Test 21: Procurement completion reports waiting requests ready for allocation', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);
    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);

    const reqRes = await custAgent
      .post('/api/non-surat-requests')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'badam', quantity: 3 }], deliveryAddress: MUMBAI_ADDRESS });
    const reqId = reqRes.body.request.id;

    await adminAgent
      .post(`/api/admin/non-surat-requests/${reqId}/review`)
      .set('x-csrf-token', adminCsrf)
      .send({});
    await adminAgent
      .post(`/api/admin/non-surat-requests/${reqId}/mark-procurement`)
      .set('x-csrf-token', adminCsrf)
      .send({});

    const createRes = await adminAgent
      .post('/api/admin/procurement')
      .set('x-csrf-token', adminCsrf)
      .send({ relatedRequestId: reqId, productId: 'badam', purchaseQuantity: 3, purchaseCost: 600 });

    const recRes = await adminAgent
      .post(`/api/admin/procurement/${createRes.body.procurement.id}/receive`)
      .set('x-csrf-token', adminCsrf)
      .send({ receivedQuantity: 3, idempotencyKey: 'wait-req-21' });
    expect(recRes.status).toBe(200);
    expect(Array.isArray(recRes.body.readyToAllocateRequestNumbers)).toBe(true);
    expect(recRes.body.readyToAllocateRequestNumbers).toContain(reqRes.body.request.requestNumber);
  });

  // =========================================================================
  // 5. CONCURRENCY (Tests 22 - 25)
  // =========================================================================

  it('Test 22: Two parallel Non-Surat READY_STOCK orders cannot oversell limited stock', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    await adminAgent
      .put('/api/admin/inventory/non-surat/kaju/availability')
      .set('x-csrf-token', adminCsrf)
      .send({ isEnabled: true, availabilityMode: 'READY_STOCK' });
    await adminAgent
      .post('/api/admin/inventory/non-surat/adjust')
      .set('x-csrf-token', adminCsrf)
      .send({ productId: 'kaju', movementType: 'stock_in', quantity: 5, reason: 'Limited NS ready stock' });

    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const [o1, o2] = await Promise.all([
      custAgent
        .post('/api/orders')
        .set('x-csrf-token', custCsrf)
        .send({ items: [{ productId: 'kaju', quantity: 4 }], deliveryAddress: MUMBAI_ADDRESS, idempotencyKey: 'race-o1' }),
      custAgent
        .post('/api/orders')
        .set('x-csrf-token', custCsrf)
        .send({ items: [{ productId: 'kaju', quantity: 4 }], deliveryAddress: MUMBAI_ADDRESS, idempotencyKey: 'race-o2' }),
    ]);

    const statuses = [o1.status, o2.status].sort();
    expect(statuses).toEqual([201, 409]);

    const snap = await getPoolSnapshot('kaju');
    expect(snap.nonSuratAvailable).toBe(1);
    expect(snap.nonSuratAvailable).toBeGreaterThanOrEqual(0);
  });

  it('Test 23: Parallel allocation requests for last remaining Non-Surat units prevent double reservation', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    await adminAgent
      .post('/api/admin/inventory/non-surat/adjust')
      .set('x-csrf-token', adminCsrf)
      .send({ productId: 'badam', movementType: 'stock_in', quantity: 3, reason: 'Exact 3 units NS' });

    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const rA = await custAgent
      .post('/api/non-surat-requests')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'badam', quantity: 3 }], deliveryAddress: MUMBAI_ADDRESS });
    const rB = await custAgent
      .post('/api/non-surat-requests')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'badam', quantity: 3 }], deliveryAddress: MUMBAI_ADDRESS });

    const [aRes, bRes] = await Promise.all([
      adminAgent.post(`/api/admin/non-surat-requests/${rA.body.request.id}/allocate-stock`).set('x-csrf-token', adminCsrf).send({}),
      adminAgent.post(`/api/admin/non-surat-requests/${rB.body.request.id}/allocate-stock`).set('x-csrf-token', adminCsrf).send({}),
    ]);

    const statuses = [aRes.status, bRes.status].sort();
    expect(statuses).toEqual([200, 409]);

    const snap = await getPoolSnapshot('badam');
    expect(snap.nonSuratAvailable).toBe(0);
    expect(snap.nonSuratReserved).toBe(3);
  });

  it('Test 24: Duplicate concurrent cancellations cannot double-restore Non-Surat stock', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    await adminAgent
      .put('/api/admin/inventory/non-surat/kaju/availability')
      .set('x-csrf-token', adminCsrf)
      .send({ isEnabled: true, availabilityMode: 'READY_STOCK' });
    await adminAgent
      .post('/api/admin/inventory/non-surat/adjust')
      .set('x-csrf-token', adminCsrf)
      .send({ productId: 'kaju', movementType: 'stock_in', quantity: 5, reason: 'NS stock for dup cancel' });

    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const ordRes = await custAgent
      .post('/api/orders')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'kaju', quantity: 2 }], deliveryAddress: MUMBAI_ADDRESS });
    const ordNo = ordRes.body.order.orderNumber;

    await Promise.all([
      custAgent.post(`/api/orders/${ordNo}/cancel`).set('x-csrf-token', custCsrf).send({ reason: 'Dup 1' }),
      custAgent.post(`/api/orders/${ordNo}/cancel`).set('x-csrf-token', custCsrf).send({ reason: 'Dup 2' }),
    ]);

    const snap = await getPoolSnapshot('kaju');
    expect(snap.nonSuratAvailable).toBe(5);
  });

  it('Test 25: Multi-item reservation failure rolls back earlier reserved item cleanly without orphan reservation', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    await adminAgent
      .post('/api/admin/inventory/non-surat/adjust')
      .set('x-csrf-token', adminCsrf)
      .send({ productId: 'kaju', movementType: 'stock_in', quantity: 5, reason: 'Item 1 stocked' });
    // Leave 'badam' at 0 in NON_SURAT so multi-item allocation fails on item 2

    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const multiReq = await custAgent
      .post('/api/non-surat-requests')
      .set('x-csrf-token', custCsrf)
      .send({
        items: [
          { productId: 'kaju', quantity: 2 },
          { productId: 'badam', quantity: 2 },
        ],
        deliveryAddress: MUMBAI_ADDRESS,
      });
    expect(multiReq.status).toBe(201);

    const allocRes = await adminAgent
      .post(`/api/admin/non-surat-requests/${multiReq.body.request.id}/allocate-stock`)
      .set('x-csrf-token', adminCsrf)
      .send({});
    expect(allocRes.status).toBe(409);

    const kajuSnap = await getPoolSnapshot('kaju');
    expect(kajuSnap.nonSuratAvailable).toBe(5);
    expect(kajuSnap.nonSuratReserved).toBe(0);
  });

  // =========================================================================
  // 6. SECURITY & RBAC (Tests 26 - 30)
  // =========================================================================

  it('Test 26: Customer cannot modify Non-Surat inventory settings or stock quantities (401/403)', async () => {
    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);

    const r1 = await custAgent
      .put('/api/admin/inventory/non-surat/kaju/availability')
      .set('x-csrf-token', custCsrf)
      .send({ isEnabled: true, availabilityMode: 'READY_STOCK' });
    expect([401, 403]).toContain(r1.status);

    const r2 = await custAgent
      .post('/api/admin/inventory/non-surat/adjust')
      .set('x-csrf-token', custCsrf)
      .send({ productId: 'kaju', movementType: 'stock_in', quantity: 50, reason: 'Tamper' });
    expect([401, 403]).toContain(r2.status);
  });

  it('Test 27: Customer cannot access Procurement management or supplier cost data', async () => {
    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const r1 = await custAgent.get('/api/admin/procurement');
    expect([401, 403]).toContain(r1.status);

    const r2 = await custAgent
      .post('/api/admin/procurement')
      .set('x-csrf-token', custCsrf)
      .send({ productId: 'kaju', purchaseQuantity: 10, purchaseCost: 500 });
    expect([401, 403]).toContain(r2.status);
  });

  it('Test 28: Public catalog and Non-Surat customer request payloads omit internal supplier costs and adminNotes', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    await adminAgent
      .put('/api/admin/inventory/non-surat/kaju/availability')
      .set('x-csrf-token', adminCsrf)
      .send({
        isEnabled: true,
        availabilityMode: 'ON_DEMAND',
        minimumStockAlert: 12,
        adminNotes: 'SECRET_SUPPLIER_COST_620',
      });

    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const pubRes = await custAgent.get('/api/products?city=Mumbai');
    expect(pubRes.status).toBe(200);
    const kaju = pubRes.body.products.find((p: any) => p.id === 'kaju');
    expect(kaju.purchasePrice).toBeUndefined();
    expect(kaju.nonSuratAvailability.adminNotes).toBeUndefined();
    expect(kaju.nonSuratAvailability.minimumStockAlert).toBeUndefined();

    const reqRes = await custAgent
      .post('/api/non-surat-requests')
      .set('x-csrf-token', custCsrf)
      .send({ items: [{ productId: 'kaju', quantity: 1 }], deliveryAddress: MUMBAI_ADDRESS });
    expect(reqRes.status).toBe(201);
    const serialized = JSON.stringify(reqRes.body.request);
    expect(serialized).not.toContain('SECRET_SUPPLIER_COST_620');
  });

  it('Test 29: Server-side city classification ignores spoofed frontend fulfillmentSource=SURAT on Non-Surat address', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    await adminAgent
      .put('/api/admin/inventory/non-surat/badam/availability')
      .set('x-csrf-token', adminCsrf)
      .send({ isEnabled: true, availabilityMode: 'UNAVAILABLE' });

    const { agent: custAgent, csrf: custCsrf } = await loginPatron(instance.app);
    const beforeSurat = await getPoolSnapshot('badam');

    // Attempt spoofing fulfillmentSource: 'SURAT' while supplying Mumbai address
    const spoofRes = await custAgent
      .post('/api/orders')
      .set('x-csrf-token', custCsrf)
      .send({
        items: [{ productId: 'badam', quantity: 1 }],
        deliveryAddress: MUMBAI_ADDRESS,
        fulfillmentSource: 'SURAT',
        inventoryType: 'SURAT',
      });

    // Server resolves fulfillmentSource = NON_SURAT from Mumbai city and blocks UNAVAILABLE item
    expect(spoofRes.status).toBe(400);
    expect(spoofRes.body.code).toBe('PRODUCT_UNAVAILABLE_NON_SURAT');
    const afterSurat = await getPoolSnapshot('badam');
    expect(afterSurat.productStock).toBe(beforeSurat.productStock);
  });

  it('Test 30: Unauthorized staff permissions cannot approve/reject requests or access procurement/inventory endpoints', async () => {
    const staffEmail = 'support.staff@heritage.in';
    const now = new Date().toISOString();
    await instance.db.models.Customer.create({
      id: 'adm_limited_staff',
      name: 'Support Only Staff',
      email: staffEmail,
      phone: '9876500001',
      passwordHash: await bcrypt.hash('Staff@2026!', 10),
      role: 'admin',
      adminRole: 'staff',
      permissions: ['support'],
      isActive: true,
      emailVerified: true,
      failedLoginAttempts: 0,
      createdAt: now,
      updatedAt: now,
    });

    const { agent: staffAgent, csrf: staffInit } = await getAgentWithCsrf(instance.app);
    const staffCsrf = await loginAdminViaOtp(staffAgent, staffInit, spyTransport.sent, staffEmail);

    const invDeny = await staffAgent.get('/api/admin/inventory/non-surat');
    expect(invDeny.status).toBe(403);

    const procDeny = await staffAgent.get('/api/admin/procurement');
    expect(procDeny.status).toBe(403);

    const reqDeny = await staffAgent.get('/api/admin/non-surat-requests');
    expect(reqDeny.status).toBe(403);

    const adjustDeny = await staffAgent
      .post('/api/admin/inventory/non-surat/adjust')
      .set('x-csrf-token', staffCsrf)
      .send({ productId: 'kaju', movementType: 'stock_in', quantity: 1, reason: 'Unauthorized' });
    expect(adjustDeny.status).toBe(403);
  });

  it('Test 31: Supports custom kg/gms weight conversion, custom lump-sum amount, and auto Vendor+Product purchase price lookup', async () => {
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    const listInit = await adminAgent.get('/api/admin/procurement');
    expect(listInit.status).toBe(200);
    const sup = listInit.body.suppliers?.[0];
    expect(sup).toBeTruthy();

    // 1. Create Non-Surat procurement for kaju (kg product) using 500 gms + custom total amount ₹420 + ₹120 shipping charges
    const procGmsRes = await adminAgent
      .post('/api/admin/procurement')
      .set('x-csrf-token', adminCsrf)
      .send({
        productId: 'kaju',
        supplierId: sup.id,
        weightValue: 500,
        weightUnit: 'gms',
        purchaseCost: 980,
        shippingCharges: 120,
        isCustomAmount: true,
        customTotalAmount: 420,
      });
    expect(procGmsRes.status).toBe(201);
    expect(procGmsRes.body.procurement.purchaseQuantity).toBe(0.5);
    expect(procGmsRes.body.procurement.customWeightValue).toBe(500);
    expect(procGmsRes.body.procurement.customWeightUnit).toBe('gms');
    expect(procGmsRes.body.procurement.isCustomAmount).toBe(true);
    expect(procGmsRes.body.procurement.itemSubtotal).toBe(420);
    expect(procGmsRes.body.procurement.shippingCharges).toBe(120);
    expect(procGmsRes.body.procurement.totalCost).toBe(540);
    expect(procGmsRes.body.procurement.purchaseCost).toBe(840); // derived 420 / 0.5 kg (shipping excluded from vendor unit rate)

    // 2. Create Non-Surat procurement for kesar (gram product) using 0.2 kg -> converts to 200 gram
    const procKgRes = await adminAgent
      .post('/api/admin/procurement')
      .set('x-csrf-token', adminCsrf)
      .send({
        productId: 'kesar',
        supplierId: sup.id,
        weightValue: 0.2,
        weightUnit: 'kg',
        purchaseCost: 250,
      });
    expect(procKgRes.status).toBe(201);
    expect(procKgRes.body.procurement.purchaseQuantity).toBe(200);
    expect(procKgRes.body.procurement.totalCost).toBe(50000);

    // 3. Re-fetch procurement list -> vendorProductPrices automatically returns Vendor+Product saved purchase rates
    const afterList = await adminAgent.get('/api/admin/procurement');
    expect(afterList.status).toBe(200);
    expect(afterList.body.vendorProductPrices?.[sup.id]?.kaju?.purchasePrice).toBe(840);
    expect(afterList.body.vendorProductPrices?.[sup.id]?.kesar?.purchasePrice).toBe(250);
  });
});
