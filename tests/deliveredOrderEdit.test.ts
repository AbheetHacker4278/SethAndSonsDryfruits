import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppInstance } from '../server/app.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';
import { adjustNonSuratStockAtomic, updateNonSuratAvailabilitySettings } from '../server/services/dualInventoryService.ts';
import type { MediaStorageService } from '../server/services/cloudinaryService.ts';
import type { EmailTransport, OutboundEmailPayload } from '../server/services/emailProvider.ts';

function createSpyTransport(): EmailTransport & { sent: OutboundEmailPayload[] } {
  const sent: OutboundEmailPayload[] = [];
  return {
    sent,
    async send(payload) {
      sent.push(payload);
      return { provider: 'smtp', messageId: `<deliv-edit-${sent.length}@asuleshseth.com>` };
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
    async uploadBuffer(params) {
      return {
        url: `https://res.cloudinary.com/demo/image/upload/v1/${params.filename}`,
        publicId: `test/${params.filename}`,
        bytes: params.buffer.length,
      };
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

async function getCsrfAgent(app: AppInstance['app']) {
  const agent = request.agent(app);
  const res = await agent.get('/api/auth/me');
  const csrf = extractCookieValue(res.headers['set-cookie'], 'as_csrf');
  return { agent, csrf };
}

async function registerVerifiedCustomer(
  app: AppInstance['app'],
  sent: OutboundEmailPayload[],
  opts: { email: string; name: string; city: string; state: string; pincode: string; phone: string }
) {
  const { agent, csrf } = await getCsrfAgent(app);
  const regRes = await agent
    .post('/api/auth/register')
    .set('X-CSRF-Token', csrf)
    .send({
      fullName: opts.name,
      email: opts.email,
      mobileNumber: opts.phone,
      password: 'RoyalPassword@99',
      confirmPassword: 'RoyalPassword@99',
      houseFlat: '12 Royal Manor',
      streetArea: 'Main Road',
      city: opts.city,
      state: opts.state,
      pincode: opts.pincode,
      country: 'India',
      acceptTerms: true,
    });
  expect(regRes.status).toBe(201);
  const mail = sent.find(m => m.to === opts.email && m.text.includes('verify-email'));
  const token = mail!.text.match(/verify-email\?token=([a-f0-9]+)/)![1];
  const verifyRes = await agent.post('/api/auth/verify-email').set('X-CSRF-Token', csrf).send({ token });
  expect(verifyRes.status).toBe(200);
  return { agent, csrf: extractCookieValue(verifyRes.headers['set-cookie'], 'as_csrf') || csrf };
}

async function loginAdminViaOtp(app: AppInstance['app'], sent: OutboundEmailPayload[]) {
  const agent = request.agent(app);
  const initRes = await agent.get('/api/auth/me').set('X-Portal-Scope', 'admin');
  const initCsrf = extractCookieValue(initRes.headers['set-cookie'], 'as_csrf');
  const reqRes = await agent
    .post('/api/auth/admin-otp/request')
    .set('X-CSRF-Token', initCsrf)
    .set('X-Portal-Scope', 'admin')
    .send({ email: 'aseth9588@gmail.com' });
  expect(reqRes.status).toBe(200);
  const mail = [...sent]
    .reverse()
    .find(m => m.to === 'aseth9588@gmail.com' && m.subject.includes('Admin Portal Login OTP'));
  const otp = mail!.text.match(/\b(\d{6})\b/)![1];
  const verifyRes = await agent
    .post('/api/auth/admin-otp/verify')
    .set('X-CSRF-Token', initCsrf)
    .set('X-Portal-Scope', 'admin')
    .send({ email: 'aseth9588@gmail.com', otp, rememberMe: true });
  expect(verifyRes.status).toBe(200);
  const csrf = extractCookieValue(verifyRes.headers['set-cookie'], 'as_csrf') || initCsrf;
  return { agent, csrf };
}

describe('Delivered Order Bill Editing & Dual-Pool Inventory Synchronization', () => {
  let mongod: MongoMemoryServer;
  let instance: AppInstance | null = null;
  let dbCounter = 0;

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
    dbCounter += 1;
  });

  it('edits a Delivered SURAT order (replace + remove items) and updates SURAT inventory only without touching NON_SURAT', async () => {
    const spyTransport = createSpyTransport();
    instance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}rh_deliv_surat_${dbCounter}`,
        nodeEnv: 'test',
        isProduction: false,
      },
      emailTransport: spyTransport,
      mediaStorage: createSpyMediaStorage(),
      startQueueWorker: false,
    });

    const { agent: custAgent, csrf: custCsrf } = await registerVerifiedCustomer(
      instance.app,
      spyTransport.sent,
      {
        email: 'surat.delivered@example.com',
        name: 'Aarav Patel',
        city: 'Surat',
        state: 'Gujarat',
        pincode: '395007',
        phone: '9876501111',
      }
    );

    // Seed predictable Non-Surat stock to ensure Surat edit never touches Non-Surat pool
    await adjustNonSuratStockAtomic(instance.db, {
      productId: 'kaju',
      movementType: 'stock_in',
      quantity: 12,
      reason: 'Seed Non-Surat kaju baseline',
      performedBy: 'test',
      adminId: 'test',
    });
    const nonSuratKajuBefore = await instance.db.models.Inventory.findOne({
      productId: 'kaju',
      inventoryType: 'NON_SURAT',
    }).lean();

    const kajuInitial = await instance.db.models.Product.findOne({ id: 'kaju' }).lean();
    const kishmishInitial = await instance.db.models.Product.findOne({ id: 'kishmish-afghani' }).lean();
    const badamInitial = await instance.db.models.Product.findOne({ id: 'badam-california-giri' }).lean();

    const kaju500 = await instance.db.models.ProductVariant.findOne({ productId: 'kaju', weightLabel: '500g' }).lean();
    const kishmish250 = await instance.db.models.ProductVariant.findOne({ productId: 'kishmish-afghani', weightLabel: '250g' }).lean();
    const badam1000 = await instance.db.models.ProductVariant.findOne({ productId: 'badam-california-giri', weightLabel: '1kg' }).lean();

    const placeRes = await custAgent
      .post('/api/orders')
      .set('X-CSRF-Token', custCsrf)
      .send({
        items: [
          { productId: 'kaju', variantId: kaju500?.id, weightLabel: '500g', quantity: 1 },
          { productId: 'kishmish-afghani', variantId: kishmish250?.id, weightLabel: '250g', quantity: 1 },
        ],
        deliveryAddress: {
          fullName: 'Aarav Patel',
          mobileNumber: '9876501111',
          houseFlat: '12 Royal Manor',
          streetArea: 'Piplod',
          city: 'Surat',
          state: 'Gujarat',
          pincode: '395007',
        },
      });
    expect(placeRes.status).toBe(201);
    const orderNumber = placeRes.body.order.orderNumber;

    const { agent: adminAgent, csrf: adminCsrf } = await loginAdminViaOtp(instance.app, spyTransport.sent);

    // Move order through to Delivered status
    const delivRes = await adminAgent
      .post(`/api/admin/orders/${encodeURIComponent(orderNumber)}/status`)
      .set('X-CSRF-Token', adminCsrf)
      .set('X-Portal-Scope', 'admin')
      .send({ status: 'delivered', notes: 'Handed over in Surat' });
    expect(delivRes.status).toBe(200);
    expect(delivRes.body.order.status).toBe('delivered');

    // Admin edits the Delivered Surat order: remove kishmish-afghani, replace kaju 500g -> badam 1kg
    const editRes = await adminAgent
      .put(`/api/admin/orders/${encodeURIComponent(orderNumber)}/edit`)
      .set('X-CSRF-Token', adminCsrf)
      .set('X-Portal-Scope', 'admin')
      .send({
        customerName: 'Aarav Patel',
        customerPhone: '9876501111',
        customerEmail: 'surat.delivered@example.com',
        deliveryAddress: '12 Royal Manor, Piplod',
        city: 'Surat',
        state: 'Gujarat',
        pincode: '395007',
        items: [
          {
            productId: 'badam-california-giri',
            variantId: badam1000?.id || null,
            weightLabel: '1kg',
            quantity: 1,
            unitPrice: 1350,
          },
        ],
        paymentMethod: 'keep',
        paymentStatus: 'paid',
        shippingCharge: 0,
        discountAmount: 0,
      });

    expect(editRes.status).toBe(200);
    expect(editRes.body.ok).toBe(true);
    expect(editRes.body.order.status).toBe('delivered');
    expect(editRes.body.order.items).toHaveLength(1);
    expect(editRes.body.order.items[0].productId).toBe('badam-california-giri');
    expect(editRes.body.billUpdateEmailSent).toBe(true);

    // Verify SURAT inventory updated cleanly while NON_SURAT remained untouched
    const [kajuAfter, kishmishAfter, badamAfter, nonSuratKajuAfter] = await Promise.all([
      instance.db.models.Product.findOne({ id: 'kaju' }).lean(),
      instance.db.models.Product.findOne({ id: 'kishmish-afghani' }).lean(),
      instance.db.models.Product.findOne({ id: 'badam-california-giri' }).lean(),
      instance.db.models.Inventory.findOne({ productId: 'kaju', inventoryType: 'NON_SURAT' }).lean(),
    ]);

    expect(Number(kajuAfter!.stock)).toBeCloseTo(Number(kajuInitial!.stock), 3);
    expect(Number(kishmishAfter!.stock)).toBeCloseTo(Number(kishmishInitial!.stock), 3);
    expect(Number(badamAfter!.stock)).toBeCloseTo(Number(badamInitial!.stock) - 1, 3);
    expect(Number(nonSuratKajuAfter!.availableQuantity)).toBeCloseTo(
      Number(nonSuratKajuBefore!.availableQuantity),
      3
    );

    // Cancelled orders remain locked from editing
    await adminAgent
      .post(`/api/admin/orders/${encodeURIComponent(orderNumber)}/status`)
      .set('X-CSRF-Token', adminCsrf)
      .set('X-Portal-Scope', 'admin')
      .send({ status: 'cancelled', notes: 'Lock check' });

    const cancelledEdit = await adminAgent
      .put(`/api/admin/orders/${encodeURIComponent(orderNumber)}/edit`)
      .set('X-CSRF-Token', adminCsrf)
      .set('X-Portal-Scope', 'admin')
      .send({
        customerName: 'Aarav Patel',
        customerPhone: '9876501111',
        deliveryAddress: '12 Royal Manor, Piplod',
        city: 'Surat',
        state: 'Gujarat',
        pincode: '395007',
        items: [{ productId: 'kaju', weightLabel: '500g', quantity: 1, unitPrice: 700 }],
      });
    expect(cancelledEdit.status).toBe(400);
  }, 25_000);

  it('edits a Delivered NON_SURAT order and updates NON_SURAT inventory only without touching SURAT stock', async () => {
    const spyTransport = createSpyTransport();
    instance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}rh_deliv_nonsurat_${dbCounter}`,
        nodeEnv: 'test',
        isProduction: false,
      },
      emailTransport: spyTransport,
      mediaStorage: createSpyMediaStorage(),
      startQueueWorker: false,
    });

    const { agent: custAgent, csrf: custCsrf } = await registerVerifiedCustomer(
      instance.app,
      spyTransport.sent,
      {
        email: 'mumbai.delivered@example.com',
        name: 'Meera Kapoor',
        city: 'Mumbai',
        state: 'Maharashtra',
        pincode: '400001',
        phone: '9820012345',
      }
    );

    // Enable Non-Surat READY_STOCK with 10 kg on kaju, kishmish-afghani, and badam-california-giri
    for (const pid of ['kaju', 'kishmish-afghani', 'badam-california-giri']) {
      await updateNonSuratAvailabilitySettings(instance.db, {
        productId: pid,
        isEnabled: true,
        availabilityMode: 'READY_STOCK',
      });
      await adjustNonSuratStockAtomic(instance.db, {
        productId: pid,
        movementType: 'stock_in',
        quantity: 10,
        reason: `Seed Non-Surat ${pid}`,
        performedBy: 'test',
        adminId: 'test',
      });
    }

    const [suratKajuInitial, suratKishmishInitial, suratBadamInitial] = await Promise.all([
      instance.db.models.Product.findOne({ id: 'kaju' }).lean(),
      instance.db.models.Product.findOne({ id: 'kishmish-afghani' }).lean(),
      instance.db.models.Product.findOne({ id: 'badam-california-giri' }).lean(),
    ]);

    const kaju1kg = await instance.db.models.ProductVariant.findOne({ productId: 'kaju', weightLabel: '1kg' }).lean();
    const kishmish500 = await instance.db.models.ProductVariant.findOne({ productId: 'kishmish-afghani', weightLabel: '500g' }).lean();
    const badam500 = await instance.db.models.ProductVariant.findOne({ productId: 'badam-california-giri', weightLabel: '500g' }).lean();

    // Non-Surat customer places online order (1kg kaju + 500g kishmish-afghani)
    const placeRes = await custAgent
      .post('/api/orders')
      .set('X-CSRF-Token', custCsrf)
      .send({
        items: [
          { productId: 'kaju', variantId: kaju1kg?.id, weightLabel: '1kg', quantity: 1 },
          { productId: 'kishmish-afghani', variantId: kishmish500?.id, weightLabel: '500g', quantity: 1 },
        ],
        deliveryAddress: {
          fullName: 'Meera Kapoor',
          mobileNumber: '9820012345',
          houseFlat: '502 Marine Drive',
          streetArea: 'Churchgate',
          city: 'Mumbai',
          state: 'Maharashtra',
          pincode: '400001',
        },
      });
    expect(placeRes.status).toBe(201);
    const orderNumber = placeRes.body.order.orderNumber;

    // Non-Surat inventory should now be kaju: 9, kishmish: 9.5, badam: 10
    const nsKajuMid = await instance.db.models.Inventory.findOne({ productId: 'kaju', inventoryType: 'NON_SURAT' }).lean();
    const nsKishmishMid = await instance.db.models.Inventory.findOne({ productId: 'kishmish-afghani', inventoryType: 'NON_SURAT' }).lean();
    expect(Number(nsKajuMid!.availableQuantity)).toBeCloseTo(9, 3);
    expect(Number(nsKishmishMid!.availableQuantity)).toBeCloseTo(9.5, 3);

    const { agent: adminAgent, csrf: adminCsrf } = await loginAdminViaOtp(instance.app, spyTransport.sent);

    // Mark order Delivered
    const delivRes = await adminAgent
      .post(`/api/admin/orders/${encodeURIComponent(orderNumber)}/status`)
      .set('X-CSRF-Token', adminCsrf)
      .set('X-Portal-Scope', 'admin')
      .send({ status: 'delivered', notes: 'Delivered in Mumbai' });
    expect(delivRes.status).toBe(200);

    // Admin edits the Delivered Non-Surat order: removes kishmish-afghani 500g, replaces kaju 1kg -> badam 500g
    const editRes = await adminAgent
      .put(`/api/admin/orders/${encodeURIComponent(orderNumber)}/edit`)
      .set('X-CSRF-Token', adminCsrf)
      .set('X-Portal-Scope', 'admin')
      .send({
        customerName: 'Meera Kapoor',
        customerPhone: '9820012345',
        customerEmail: 'mumbai.delivered@example.com',
        deliveryAddress: '502 Marine Drive, Churchgate',
        city: 'Mumbai',
        state: 'Maharashtra',
        pincode: '400001',
        items: [
          {
            productId: 'badam-california-giri',
            variantId: badam500?.id || null,
            weightLabel: '500g',
            quantity: 1,
            unitPrice: 800,
          },
        ],
        paymentMethod: 'keep',
        paymentStatus: 'paid',
        shippingCharge: 0,
        discountAmount: 0,
      });

    expect(editRes.status).toBe(200);
    expect(editRes.body.ok).toBe(true);
    expect(editRes.body.order.status).toBe('delivered');
    expect(editRes.body.order.fulfillmentSource).toBe('NON_SURAT');

    const [
      nsKajuAfter,
      nsKishmishAfter,
      nsBadamAfter,
      suratKajuAfter,
      suratKishmishAfter,
      suratBadamAfter,
      nsTxLogs,
    ] = await Promise.all([
      instance.db.models.Inventory.findOne({ productId: 'kaju', inventoryType: 'NON_SURAT' }).lean(),
      instance.db.models.Inventory.findOne({ productId: 'kishmish-afghani', inventoryType: 'NON_SURAT' }).lean(),
      instance.db.models.Inventory.findOne({ productId: 'badam-california-giri', inventoryType: 'NON_SURAT' }).lean(),
      instance.db.models.Product.findOne({ id: 'kaju' }).lean(),
      instance.db.models.Product.findOne({ id: 'kishmish-afghani' }).lean(),
      instance.db.models.Product.findOne({ id: 'badam-california-giri' }).lean(),
      instance.db.models.InventoryTransaction.find({ relatedOrderId: orderNumber, inventoryType: 'NON_SURAT' }).lean(),
    ]);

    // NON_SURAT pool updated accurately: kaju restored 9 -> 10, kishmish restored 9.5 -> 10, badam deducted 10 -> 9.5
    expect(Number(nsKajuAfter!.availableQuantity)).toBeCloseTo(10, 3);
    expect(Number(nsKishmishAfter!.availableQuantity)).toBeCloseTo(10, 3);
    expect(Number(nsBadamAfter!.availableQuantity)).toBeCloseTo(9.5, 3);

    // SURAT stock completely untouched
    expect(Number(suratKajuAfter!.stock)).toBeCloseTo(Number(suratKajuInitial!.stock), 3);
    expect(Number(suratKishmishAfter!.stock)).toBeCloseTo(Number(suratKishmishInitial!.stock), 3);
    expect(Number(suratBadamAfter!.stock)).toBeCloseTo(Number(suratBadamInitial!.stock), 3);

    // Non-Surat ledger entries logged cleanly
    expect(nsTxLogs.some((t: any) => t.productId === 'kaju' && Number(t.quantityChanged) === 1)).toBe(true);
    expect(nsTxLogs.some((t: any) => t.productId === 'kishmish-afghani' && Number(t.quantityChanged) === 0.5)).toBe(true);
    expect(nsTxLogs.some((t: any) => t.productId === 'badam-california-giri' && Number(t.quantityChanged) === -0.5)).toBe(true);

    // Verify UI allows editing delivered orders cleanly
    const panelSrc = readFileSync(resolve(process.cwd(), 'src/components/admin/AdminOrderDetailsPanel.tsx'), 'utf8');
    expect(panelSrc).toContain("const canEditOrderBill = !['cancelled', 'returned'].includes");
  }, 25_000);
});
