import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppInstance } from '../server/app.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';
import { type EmailTransport, type OutboundEmailPayload } from '../server/services/emailProvider.ts';
import { type MediaStorageService } from '../server/services/cloudinaryService.ts';

function createSpyTransport(): EmailTransport & { sent: OutboundEmailPayload[] } {
  const sent: OutboundEmailPayload[] = [];
  return {
    sent,
    async send(payload) {
      sent.push(payload);
      return {
        provider: 'smtp',
        messageId: `<orders-dash-test-${sent.length}@asuleshseth.com>`,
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
      return { ok: true, configured: true, latencyMs: 5, detail: 'OK' };
    },
    async uploadBuffer(params) {
      return {
        url: `https://res.cloudinary.com/demo/image/upload/v1/${params.filename}`,
        publicId: `test/${params.filename}`,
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

describe('Admin Orders Management & Surat / Non-Surat Integration', () => {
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
      // Windows cleanup fallback
    }
  }, 30_000);

  beforeEach(async () => {
    clearRateLimitStore();
    spyMedia = createSpyMediaStorage();
    spyTransport = createSpyTransport();
    instance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}orders_dash_test_${++dbCounter}`,
        nodeEnv: 'test',
        isProduction: false,
        emailWebhookSecret: 'orders-dash-webhook-secret',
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
      // Ignore cleanup errors
    }
    await instance?.close();
  });

  async function seedRealisticOrders() {
    const now = new Date();
    const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

    await instance.db.models.Order.deleteMany({});
    await instance.db.models.OrderItem.deleteMany({});
    await instance.db.models.OrderShipment.deleteMany({});
    await instance.db.models.OrderStatusHistory.deleteMany({});
    await instance.db.models.NonSuratOrderRequest.deleteMany({});

    // Customer 1 ("cust-repeat") has 2 active orders => "existing"
    // Customer 2 ("cust-single") has 1 active order => "first_time"
    // Customer 3 ("cust-formula") tests CSV formula injection neutralization
    const orders = [
      {
        id: 'ord-s1',
        orderNumber: 'ORD-SUR-1001',
        customerId: 'cust-repeat',
        customerSnapshot: JSON.stringify({
          id: 'cust-repeat',
          name: 'Kinjal Shah',
          email: 'kinjal@example.in',
          phone: '9825100001',
        }),
        deliveryAddress: JSON.stringify({
          fullName: 'Kinjal Shah',
          mobileNumber: '9825100001',
          deliveryAddress: '101 Parle Point',
          city: 'Surat',
          state: 'Gujarat',
          pincode: '395007',
        }),
        shippingCity: 'Surat',
        fulfillmentSource: 'SURAT',
        orderSource: 'online',
        subtotal: 1200,
        shippingCharge: 0,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 1200,
        paymentMethod: 'upi',
        paymentStatus: 'paid',
        status: 'delivered',
        instructions: '',
        refundStatus: null,
        refundAmount: 0,
        createdAt: daysAgo(2),
        updatedAt: daysAgo(1),
      },
      {
        id: 'ord-s2',
        orderNumber: 'ORD-SUR-1002',
        customerId: 'cust-repeat',
        customerSnapshot: JSON.stringify({
          id: 'cust-repeat',
          name: 'Kinjal Shah',
          email: 'kinjal@example.in',
          phone: '9825100001',
        }),
        deliveryAddress: JSON.stringify({
          fullName: 'Kinjal Shah',
          mobileNumber: '9825100001',
          deliveryAddress: '101 Parle Point',
          city: 'Surat',
          state: 'Gujarat',
          pincode: '395007',
        }),
        shippingCity: 'Surat',
        fulfillmentSource: 'SURAT',
        orderSource: 'whatsapp',
        subtotal: 800,
        shippingCharge: 0,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 800,
        paymentMethod: 'upi',
        paymentStatus: 'pending',
        status: 'placed',
        instructions: '',
        refundStatus: null,
        refundAmount: 0,
        createdAt: daysAgo(1),
        updatedAt: daysAgo(1),
      },
      {
        id: 'ord-ns1',
        orderNumber: 'ORD-NS-2001',
        customerId: 'cust-single',
        customerSnapshot: JSON.stringify({
          id: 'cust-single',
          name: 'Rohan Malhotra',
          email: 'rohan@example.in',
          phone: '9911223344',
        }),
        deliveryAddress: JSON.stringify({
          fullName: 'Rohan Malhotra',
          mobileNumber: '9911223344',
          deliveryAddress: '74B Worli Sea Face',
          city: 'Mumbai',
          state: 'Maharashtra',
          pincode: '400018',
        }),
        shippingCity: 'Mumbai',
        fulfillmentSource: 'NON_SURAT',
        orderSource: 'online',
        subtotal: 2400,
        shippingCharge: 150,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 2550,
        paymentMethod: 'card',
        paymentStatus: 'paid',
        status: 'dispatched',
        instructions: '',
        refundStatus: null,
        refundAmount: 0,
        createdAt: daysAgo(3),
        updatedAt: daysAgo(2),
      },
      {
        id: 'ord-ns2',
        orderNumber: 'ORD-NS-2002',
        customerId: 'cust-formula',
        customerSnapshot: JSON.stringify({
          id: 'cust-formula',
          name: '=CMD|calc!A0',
          email: 'ahm@example.in',
          phone: '9712345678',
        }),
        deliveryAddress: JSON.stringify({
          fullName: '=CMD|calc!A0',
          mobileNumber: '9712345678',
          deliveryAddress: '22 CG Road, Navrangpura',
          city: 'Ahmedabad',
          state: 'Gujarat',
          pincode: '380009',
        }),
        shippingCity: 'Ahmedabad',
        fulfillmentSource: 'NON_SURAT',
        orderSource: 'phone',
        subtotal: 1500,
        shippingCharge: 100,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 1600,
        paymentMethod: 'upi',
        paymentStatus: 'paid',
        status: 'confirmed',
        instructions: '',
        refundStatus: null,
        refundAmount: 0,
        createdAt: daysAgo(5),
        updatedAt: daysAgo(4),
      },
      {
        id: 'ord-s3-cancel',
        orderNumber: 'ORD-SUR-1003',
        customerId: 'cust-cancelled',
        customerSnapshot: JSON.stringify({
          id: 'cust-cancelled',
          name: 'Cancelled Patron',
          email: 'cancel@example.in',
          phone: '9000000000',
        }),
        deliveryAddress: JSON.stringify({
          fullName: 'Cancelled Patron',
          mobileNumber: '9000000000',
          deliveryAddress: 'Ring Road',
          city: 'Surat',
          state: 'Gujarat',
          pincode: '395002',
        }),
        shippingCity: 'Surat',
        fulfillmentSource: 'SURAT',
        orderSource: 'online',
        subtotal: 5000,
        shippingCharge: 0,
        taxAmount: 0,
        discountAmount: 0,
        totalAmount: 5000,
        paymentMethod: 'card',
        paymentStatus: 'failed',
        status: 'cancelled',
        instructions: '',
        refundStatus: null,
        refundAmount: 0,
        createdAt: daysAgo(4),
        updatedAt: daysAgo(4),
      },
    ];

    await instance.db.models.Order.insertMany(orders);

    await instance.db.models.OrderItem.insertMany([
      {
        id: 'item-1',
        orderId: 'ord-s1',
        productId: 'kaju',
        productName: 'Super Kaju W180',
        productImage: '/assets/kaju.jpg',
        category: 'Cashews',
        unit: 'kg',
        weightLabel: '500g',
        unitPrice: 1200,
        quantity: 1,
        subtotal: 1200,
      },
      {
        id: 'item-2',
        orderId: 'ord-s2',
        productId: 'almond',
        productName: 'Mamra Badam Reserve',
        productImage: '/assets/badam.jpg',
        category: 'Almonds',
        unit: 'kg',
        weightLabel: '500g',
        unitPrice: 800,
        quantity: 1,
        subtotal: 800,
      },
      {
        id: 'item-3',
        orderId: 'ord-ns1',
        productId: 'pistachio',
        productName: 'Iranian Roasted Pistachio',
        productImage: '/assets/pista.jpg',
        category: 'Pistachios',
        unit: 'kg',
        weightLabel: '1kg',
        unitPrice: 2400,
        quantity: 1,
        subtotal: 2400,
      },
      {
        id: 'item-4',
        orderId: 'ord-ns2',
        productId: 'saffron',
        productName: 'Kashmiri Mongra Saffron',
        productImage: '/assets/saffron.jpg',
        category: 'Exotic Spices',
        unit: 'gram',
        weightLabel: '5g',
        unitPrice: 1500,
        quantity: 1,
        subtotal: 1500,
      },
    ]);

    await instance.db.models.OrderShipment.create({
      id: 'ship-ns1',
      orderId: 'ord-ns1',
      courierPartner: 'DTDC',
      trackingNumber: 'DTDC99887766',
      trackingUrl: 'https://www.dtdc.in/tracking.asp?id=DTDC99887766',
      dispatchDate: daysAgo(2),
      updatedBy: 'aseth9588@gmail.com',
      createdAt: daysAgo(2),
      updatedAt: daysAgo(2),
    });

    await instance.db.models.NonSuratOrderRequest.create({
      id: 'req-ns-pending-1',
      requestNumber: 'NSR-9001',
      customerId: 'cust-single',
      customerName: 'Aarav Patel',
      customerEmail: 'aarav@example.in',
      customerPhone: '9898989898',
      deliveryAddress: {
        fullName: 'Aarav Patel',
        mobileNumber: '9898989898',
        deliveryAddress: '12 Jubilee Hills',
        city: 'Hyderabad',
        state: 'Telangana',
        pincode: '500033',
      },
      city: 'Hyderabad',
      state: 'Telangana',
      postalCode: '500033',
      productId: 'kaju',
      productName: 'Super Kaju W180',
      unit: 'kg',
      requestedQuantity: 1,
      sellingPrice: 1200,
      items: [
        {
          productId: 'kaju',
          productName: 'Super Kaju W180',
          unit: 'kg',
          quantity: 1,
          unitPrice: 1200,
          subtotal: 1200,
        },
      ],
      subtotal: 1200,
      shippingCharges: 150,
      estimatedOrderTotal: 1350,
      status: 'PENDING_ADMIN_REVIEW',
      createdAt: daysAgo(0),
      updatedAt: daysAgo(0),
    });
  }

  it('rejects unauthenticated and non-admin callers on admin orders endpoints', async () => {
    const { agent: anonAgent } = await getAgentWithCsrf(instance.app);
    const anonRes = await anonAgent.get('/api/admin/orders');
    expect(anonRes.status).toBe(401);

    const { agent: patronAgent, csrf: patronCsrf } = await loginPatron(instance.app);
    const patronListRes = await patronAgent.get('/api/admin/orders');
    expect(patronListRes.status).toBe(403);

    const patronBulkRes = await patronAgent
      .post('/api/admin/orders/bulk-status')
      .set('x-csrf-token', patronCsrf)
      .send({ orderNumbers: ['ORD-1'], targetStatus: 'confirmed' });
    expect(patronBulkRes.status).toBe(403);
  });

  it('returns consolidated All Orders, Surat Orders, and Non-Surat Orders views with real revenue & no fake trends', async () => {
    await seedRealisticOrders();
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    // 1. All Orders (default consolidated view)
    const allRes = await adminAgent.get('/api/admin/orders?page=1&limit=10');
    expect(allRes.status).toBe(200);
    expect(allRes.body.orders.length).toBe(5);
    expect(allRes.body.analytics.totalOrders).toBe(5);
    expect(allRes.body.analytics.deliveredOrders).toBe(1);
    expect(allRes.body.analytics.pendingOrders).toBe(2); // placed + confirmed awaiting dispatch
    // Active revenue excludes cancelled ORD-SUR-1003 (1200 + 800 + 2550 + 1600 = 6150)
    expect(allRes.body.analytics.totalRevenue).toBe(6150);
    expect(allRes.body.analytics.breakdown.surat).toEqual({ count: 3, revenue: 2000 });
    expect(allRes.body.analytics.breakdown.nonSurat).toEqual({ count: 2, revenue: 4150 });
    expect(allRes.body.analytics.tabCounts).toEqual({ all: 5, surat: 3, nonSurat: 2 });
    expect(allRes.body.analytics.pendingNonSuratRequestsCount).toBe(1);
    // No historical prior-period orders seeded => trends must remain null (never fake numbers)
    expect(allRes.body.analytics.trends.totalOrdersPct).toBeNull();
    expect(allRes.body.analytics.trends.revenuePct).toBeNull();

    // 2. Surat Orders tab
    const suratRes = await adminAgent.get('/api/admin/orders?fulfillmentSource=SURAT&page=1&limit=10');
    expect(suratRes.status).toBe(200);
    expect(suratRes.body.orders.map((o: any) => o.orderNumber).sort()).toEqual([
      'ORD-SUR-1001',
      'ORD-SUR-1002',
      'ORD-SUR-1003',
    ]);
    expect(suratRes.body.analytics.totalOrders).toBe(3);
    expect(suratRes.body.analytics.totalRevenue).toBe(2000);

    // 3. Non-Surat Orders tab
    const nsRes = await adminAgent.get('/api/admin/orders?fulfillmentSource=NON_SURAT&page=1&limit=10');
    expect(nsRes.status).toBe(200);
    expect(nsRes.body.orders.map((o: any) => o.orderNumber).sort()).toEqual([
      'ORD-NS-2001',
      'ORD-NS-2002',
    ]);
    expect(nsRes.body.analytics.totalOrders).toBe(2);
    expect(nsRes.body.analytics.totalRevenue).toBe(4150);
  });

  it('supports combined filters, location & customer classification, search by AWB/product/phone, sorting, and pagination', async () => {
    await seedRealisticOrders();
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    // Search by AWB Tracking Number
    const awbRes = await adminAgent.get('/api/admin/orders?q=DTDC99887766&page=1&limit=10');
    expect(awbRes.status).toBe(200);
    expect(awbRes.body.orders).toHaveLength(1);
    expect(awbRes.body.orders[0].orderNumber).toBe('ORD-NS-2001');

    // Search by Product Name
    const prodRes = await adminAgent.get('/api/admin/orders?q=Mongra+Saffron&page=1&limit=10');
    expect(prodRes.status).toBe(200);
    expect(prodRes.body.orders).toHaveLength(1);
    expect(prodRes.body.orders[0].orderNumber).toBe('ORD-NS-2002');

    // Combined filter: NON_SURAT + DTDC courier + other_states location
    const comboRes = await adminAgent.get(
      '/api/admin/orders?fulfillmentSource=NON_SURAT&courier=DTDC&locationType=other_states&status=dispatched&paymentStatus=paid'
    );
    expect(comboRes.status).toBe(200);
    expect(comboRes.body.orders).toHaveLength(1);
    expect(comboRes.body.orders[0].orderNumber).toBe('ORD-NS-2001');

    // Gujarat other cities filter (Ahmedabad)
    const gujOtherRes = await adminAgent.get('/api/admin/orders?locationType=gujarat_other');
    expect(gujOtherRes.status).toBe(200);
    expect(gujOtherRes.body.orders).toHaveLength(1);
    expect(gujOtherRes.body.orders[0].orderNumber).toBe('ORD-NS-2002');

    // Real customerType classification (existing vs first_time)
    const existingRes = await adminAgent.get('/api/admin/orders?customerType=existing');
    expect(existingRes.status).toBe(200);
    expect(existingRes.body.orders.map((o: any) => o.orderNumber).sort()).toEqual([
      'ORD-SUR-1001',
      'ORD-SUR-1002',
    ]);

    const firstTimeRes = await adminAgent.get('/api/admin/orders?customerType=first_time');
    expect(firstTimeRes.status).toBe(200);
    expect(firstTimeRes.body.orders.map((o: any) => o.orderNumber).sort()).toEqual([
      'ORD-NS-2001',
      'ORD-NS-2002',
      'ORD-SUR-1003',
    ]);

    // Sorting by amount_desc & Pagination
    const page1Res = await adminAgent.get('/api/admin/orders?sortBy=amount_desc&page=1&limit=2');
    expect(page1Res.status).toBe(200);
    expect(page1Res.body.pagination).toEqual({
      page: 1,
      limit: 2,
      total: 5,
      totalPages: 3,
    });
    expect(page1Res.body.orders.map((o: any) => o.orderNumber)).toEqual([
      'ORD-SUR-1003',
      'ORD-NS-2001',
    ]);

    const page2Res = await adminAgent.get('/api/admin/orders?sortBy=amount_desc&page=2&limit=2');
    expect(page2Res.status).toBe(200);
    expect(page2Res.body.orders.map((o: any) => o.orderNumber)).toEqual([
      'ORD-NS-2002',
      'ORD-SUR-1001',
    ]);
  });

  it('calculates real trend deltas when previous-period orders exist', async () => {
    await seedRealisticOrders();
    const oldDate = new Date(Date.now() - 40 * 86_400_000).toISOString();
    await instance.db.models.Order.create({
      id: 'ord-prev-1',
      orderNumber: 'ORD-PREV-900',
      customerId: 'cust-repeat',
      customerSnapshot: JSON.stringify({ name: 'Kinjal Shah', phone: '9825100001' }),
      deliveryAddress: JSON.stringify({ city: 'Surat', state: 'Gujarat', pincode: '395007' }),
      fulfillmentSource: 'SURAT',
      subtotal: 1000,
      shippingCharge: 0,
      taxAmount: 0,
      discountAmount: 0,
      totalAmount: 1000,
      paymentMethod: 'upi',
      paymentStatus: 'paid',
      status: 'delivered',
      refundAmount: 0,
      createdAt: oldDate,
      updatedAt: oldDate,
    });

    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    const res = await adminAgent.get('/api/admin/orders?datePreset=last_30&page=1&limit=10');
    expect(res.status).toBe(200);
    expect(res.body.analytics.totalOrders).toBe(5);
    // Prev 30-day window (30..60 days ago) has 1 order => +400%
    expect(res.body.analytics.trends.totalOrdersPct).toBe(400);
    expect(res.body.analytics.trends.deliveredPct).toBe(0);
    expect(res.body.analytics.trends.revenuePct).toBe(515);
  });

  it('performs bulk status transitions safely without modifying paymentStatus and records history', async () => {
    await seedRealisticOrders();
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    // Bulk mark ORD-SUR-1002 (placed -> confirmed) and ORD-SUR-1003 (cancelled -> ineligible, skipped)
    const bulkRes = await adminAgent
      .post('/api/admin/orders/bulk-status')
      .set('x-csrf-token', adminCsrf)
      .send({
        orderNumbers: ['ORD-SUR-1002', 'ORD-SUR-1003'],
        targetStatus: 'confirmed',
      });

    expect(bulkRes.status).toBe(200);
    expect(bulkRes.body.updatedCount).toBe(1);
    expect(bulkRes.body.skippedCount).toBe(1);

    const updatedOrder = await instance.db.models.Order.findOne({ orderNumber: 'ORD-SUR-1002' }).lean();
    expect(updatedOrder?.status).toBe('confirmed');
    // Must not alter paymentStatus
    expect(updatedOrder?.paymentStatus).toBe('pending');

    const cancelledOrder = await instance.db.models.Order.findOne({ orderNumber: 'ORD-SUR-1003' }).lean();
    expect(cancelledOrder?.status).toBe('cancelled');

    const historyEntry = await instance.db.models.OrderStatusHistory.findOne({
      orderId: 'ord-s2',
      newStatus: 'confirmed',
    }).lean();
    expect(historyEntry).toBeTruthy();
  });

  it('exports filtered and selected orders to CSV with formula-injection protection', async () => {
    await seedRealisticOrders();
    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    const exportRes = await adminAgent
      .post('/api/admin/orders/export')
      .set('x-csrf-token', adminCsrf)
      .send({
        orderNumbers: ['ORD-NS-2002', 'ORD-NS-2001'],
        filters: { fulfillmentSource: 'NON_SURAT' },
      });

    expect(exportRes.status).toBe(200);
    expect(String(exportRes.headers['content-type'])).toContain('text/csv');
    expect(exportRes.text).toContain('ORD-NS-2001');
    expect(exportRes.text).toContain('ORD-NS-2002');
    expect(exportRes.text).not.toContain('ORD-SUR-1001');
    // Formula payload neutralized with leading quote
    expect(exportRes.text).toContain("'=CMD|calc!A0");
  });
});
