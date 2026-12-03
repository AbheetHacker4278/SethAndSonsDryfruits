import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppInstance } from '../server/app.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';
import { type EmailTransport, type OutboundEmailPayload } from '../server/services/emailProvider.ts';
import { type MediaStorageService } from '../server/services/cloudinaryService.ts';
import { getTodayIstDateKey, addDaysToDateKey } from '../server/utils/salesPnlAnalytics.ts';

function createSpyTransport(): EmailTransport & { sent: OutboundEmailPayload[] } {
  const sent: OutboundEmailPayload[] = [];
  return {
    sent,
    async send(payload) {
      sent.push(payload);
      return {
        provider: 'smtp',
        messageId: `<sales-perf-test-${sent.length}@asuleshseth.com>`,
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

describe('Sales & Revenue Daily P&L + Product Performance Analytics', () => {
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
      // ignore
    }
  }, 30_000);

  beforeEach(async () => {
    clearRateLimitStore();
    spyMedia = createSpyMediaStorage();
    spyTransport = createSpyTransport();
    instance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}sales_perf_test_${++dbCounter}`,
        nodeEnv: 'test',
        isProduction: false,
        emailWebhookSecret: 'sales-perf-webhook-secret',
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
      // ignore
    }
    await instance?.close();
  });

  function istNoonIso(dateKey: string) {
    return new Date(`${dateKey}T12:00:00.000+05:30`).toISOString();
  }

  async function seedAnalyticsLedger() {
    const today = getTodayIstDateKey();
    const yesterday = addDaysToDateKey(today, -1);
    const twoDaysAgo = addDaysToDateKey(today, -2);
    // Keep same month if yesterday slipped into prev month, pick safe anchor days inside current month
    const monthPrefix = today.slice(0, 7);
    const dayProfit = today;
    const dayLoss = `${monthPrefix}-02` !== today ? `${monthPrefix}-02` : yesterday;
    const dayIncomplete = `${monthPrefix}-03` !== today && `${monthPrefix}-03` !== dayLoss
      ? `${monthPrefix}-03`
      : twoDaysAgo;

    await instance.db.models.Order.deleteMany({});
    await instance.db.models.OrderItem.deleteMany({});
    await instance.db.models.Expense.deleteMany({});
    await instance.db.models.Purchase.deleteMany({});

    // Ensure two products with reliable costs and one with 0 purchase cost for incomplete-data detection
    await instance.db.models.Product.deleteMany({ id: { $in: ['prod-kaju', 'prod-badam', 'prod-nocost'] } });
    await instance.db.models.Product.insertMany([
      {
        id: 'prod-kaju',
        name: 'Royal Kaju W180',
        subtitle: 'Jumbo',
        sku: 'KJ-180',
        purchasePrice: 800,
        price: 1200,
        unit: 'kg',
        weightLabel: '1kg',
        category: 'Cashews',
        image: '/assets/kaju.jpg',
        description: 'Premium Kaju',
        origin: 'Goa',
        grade: 'W180',
        stock: 50,
        status: 'published',
        createdAt: istNoonIso(dayProfit),
        updatedAt: istNoonIso(dayProfit),
      },
      {
        id: 'prod-badam',
        name: 'Mamra Badam Gold',
        subtitle: 'Almonds',
        sku: 'MB-100',
        purchasePrice: 1200,
        price: 1800,
        unit: 'kg',
        weightLabel: '1kg',
        category: 'Almonds',
        image: '/assets/badam.jpg',
        description: 'Mamra Almonds',
        origin: 'Kashmir',
        grade: 'Gold',
        stock: 40,
        status: 'published',
        createdAt: istNoonIso(dayProfit),
        updatedAt: istNoonIso(dayProfit),
      },
      {
        id: 'prod-nocost',
        name: 'Unpriced Trail Mix',
        subtitle: 'Special',
        sku: 'TM-01',
        purchasePrice: 0,
        price: 500,
        unit: 'kg',
        weightLabel: '1kg',
        category: 'Assorted',
        image: '/assets/mix.jpg',
        description: 'Mix',
        origin: 'Jammu',
        grade: 'A',
        stock: 20,
        status: 'published',
        createdAt: istNoonIso(dayProfit),
        updatedAt: istNoonIso(dayProfit),
      },
    ]);

    // Today (dayProfit) active orders:
    // Order 1 (Surat, multi-item: 10 x 250g Kaju = 10 pkts / 2.5kg, Rs 3500 rev, COGS 2000; + 1 x 350g Custom Badam, Rs 700 rev, COGS 420)
    // Order total: subtotal 4200, discount 200, shipping 0, tax 0, totalAmount 4000, costOfGoods 2420
    // Order 2 (Mumbai NON_SURAT: 4 x 1kg Badam = 4 pkts / 4kg, Rs 7200 rev, COGS 4800; shipping 240, refund 100 partial)
    // Order 3 (Cancelled SURAT: subtotal 1000, refund 1000 -> excluded from GrossSales, refund 1000 deducted)
    // -> Gross Sales = (4200+0) + (7200+240) = 11640
    // -> Discounts = 200
    // -> Refunds = 100 + 1000 = 1100
    // -> Net Sales = 11640 - 200 - 1100 = 10340
    // -> COGS = 2420 + 4800 = 7220
    // -> Gross Profit = 10340 - 7220 = 3120
    // Day Expenses on dayProfit:
    //   Shipping = 180, Packaging = 120, Rent = 500 => Total Expenses = 800 (zero double count!)
    // -> Net Profit = 3120 - 800 = 2320
    await instance.db.models.Order.insertMany([
      {
        id: 'o-today-1',
        orderNumber: 'ORD-P1',
        customerId: 'c1',
        customerSnapshot: JSON.stringify({ name: 'Asha Mehta', email: 'asha@example.in', phone: '9825011111' }),
        deliveryAddress: JSON.stringify({
          fullName: 'Asha Mehta',
          mobileNumber: '9825011111',
          deliveryAddress: 'City Light',
          city: 'Surat',
          state: 'Gujarat',
          pincode: '395007',
        }),
        shippingCity: 'Surat',
        fulfillmentSource: 'SURAT',
        subtotal: 4200,
        discountAmount: 200,
        shippingCharge: 0,
        taxAmount: 0,
        totalAmount: 4000,
        costOfGoods: 2420,
        refundAmount: 0,
        paymentMethod: 'upi',
        paymentStatus: 'paid',
        status: 'delivered',
        createdAt: istNoonIso(dayProfit),
        updatedAt: istNoonIso(dayProfit),
      },
      {
        id: 'o-today-2',
        orderNumber: 'ORD-P2',
        customerId: 'c2',
        customerSnapshot: JSON.stringify({ name: 'Kabir Nair', email: 'kabir@example.in', phone: '9920022222' }),
        deliveryAddress: JSON.stringify({
          fullName: 'Kabir Nair',
          mobileNumber: '9920022222',
          deliveryAddress: 'Bandra West',
          city: 'Mumbai',
          state: 'Maharashtra',
          pincode: '400050',
        }),
        shippingCity: 'Mumbai',
        fulfillmentSource: 'NON_SURAT',
        subtotal: 7200,
        discountAmount: 0,
        shippingCharge: 240,
        taxAmount: 0,
        totalAmount: 7440,
        costOfGoods: 4800,
        refundAmount: 100,
        paymentMethod: 'card',
        paymentStatus: 'paid',
        status: 'dispatched',
        createdAt: istNoonIso(dayProfit),
        updatedAt: istNoonIso(dayProfit),
      },
      {
        id: 'o-today-3-cancel',
        orderNumber: 'ORD-P3-CANC',
        customerId: 'c3',
        customerSnapshot: JSON.stringify({ name: 'Cancelled User', email: 'c3@example.in', phone: '9000011111' }),
        deliveryAddress: JSON.stringify({
          fullName: 'Cancelled User',
          city: 'Surat',
          state: 'Gujarat',
          pincode: '395002',
        }),
        shippingCity: 'Surat',
        fulfillmentSource: 'SURAT',
        subtotal: 1000,
        discountAmount: 0,
        shippingCharge: 0,
        taxAmount: 0,
        totalAmount: 1000,
        costOfGoods: 600,
        refundAmount: 1000,
        paymentMethod: 'upi',
        paymentStatus: 'refunded',
        status: 'cancelled',
        createdAt: istNoonIso(dayProfit),
        updatedAt: istNoonIso(dayProfit),
      },
      // Loss-making day (dayLoss): Net Sales 1000, COGS 600, Expense 1500 => Net Profit -1100
      {
        id: 'o-loss-1',
        orderNumber: 'ORD-LOSS-1',
        customerId: 'c4',
        customerSnapshot: JSON.stringify({ name: 'Loss Day Buyer', email: 'loss@example.in', phone: '9898981111' }),
        deliveryAddress: JSON.stringify({ fullName: 'Loss Day Buyer', city: 'Pune', state: 'Maharashtra', pincode: '411001' }),
        shippingCity: 'Pune',
        fulfillmentSource: 'NON_SURAT',
        subtotal: 1000,
        discountAmount: 0,
        shippingCharge: 0,
        taxAmount: 0,
        totalAmount: 1000,
        costOfGoods: 600,
        refundAmount: 0,
        paymentMethod: 'upi',
        paymentStatus: 'paid',
        status: 'confirmed',
        createdAt: istNoonIso(dayLoss),
        updatedAt: istNoonIso(dayLoss),
      },
      // Incomplete cost day (dayIncomplete): Unpriced Trail Mix with 0 COGS & 0 purchasePrice
      {
        id: 'o-inc-1',
        orderNumber: 'ORD-INC-1',
        customerId: 'c5',
        customerSnapshot: JSON.stringify({ name: 'Cost Gap Buyer', email: 'gap@example.in', phone: '9876543210' }),
        deliveryAddress: JSON.stringify({ fullName: 'Cost Gap Buyer', city: 'Surat', state: 'Gujarat', pincode: '395007' }),
        shippingCity: 'Surat',
        fulfillmentSource: 'SURAT',
        subtotal: 500,
        discountAmount: 0,
        shippingCharge: 0,
        taxAmount: 0,
        totalAmount: 500,
        costOfGoods: 0,
        refundAmount: 0,
        paymentMethod: 'upi',
        paymentStatus: 'paid',
        status: 'delivered',
        createdAt: istNoonIso(dayIncomplete),
        updatedAt: istNoonIso(dayIncomplete),
      },
    ]);

    await instance.db.models.OrderItem.insertMany([
      {
        id: 'oi-1',
        orderId: 'o-today-1',
        productId: 'prod-kaju',
        productName: 'Royal Kaju W180',
        productImage: '/assets/kaju.jpg',
        category: 'Cashews',
        unit: 'kg',
        weightLabel: '250g',
        purchasePrice: 200,
        unitPrice: 350,
        quantity: 10,
        stockQuantity: 2.5,
        subtotal: 3500,
      },
      {
        id: 'oi-2',
        orderId: 'o-today-1',
        productId: 'prod-badam',
        productName: 'Mamra Badam Gold',
        productImage: '/assets/badam.jpg',
        category: 'Almonds',
        unit: 'kg',
        weightLabel: '350g (Custom)',
        purchasePrice: 420,
        unitPrice: 700,
        quantity: 1,
        stockQuantity: 0.35,
        subtotal: 700,
      },
      {
        id: 'oi-3',
        orderId: 'o-today-2',
        productId: 'prod-badam',
        productName: 'Mamra Badam Gold',
        productImage: '/assets/badam.jpg',
        category: 'Almonds',
        unit: 'kg',
        weightLabel: '1kg',
        purchasePrice: 1200,
        unitPrice: 1800,
        quantity: 4,
        stockQuantity: 4,
        subtotal: 7200,
      },
      {
        id: 'oi-4-loss',
        orderId: 'o-loss-1',
        productId: 'prod-kaju',
        productName: 'Royal Kaju W180',
        productImage: '/assets/kaju.jpg',
        category: 'Cashews',
        unit: 'kg',
        weightLabel: '1kg',
        purchasePrice: 600,
        unitPrice: 1000,
        quantity: 1,
        stockQuantity: 1,
        subtotal: 1000,
      },
      {
        id: 'oi-5-inc',
        orderId: 'o-inc-1',
        productId: 'prod-nocost',
        productName: 'Unpriced Trail Mix',
        productImage: '/assets/mix.jpg',
        category: 'Assorted',
        unit: 'kg',
        weightLabel: '1kg',
        purchasePrice: 0,
        unitPrice: 500,
        quantity: 1,
        stockQuantity: 1,
        subtotal: 500,
      },
    ]);

    await instance.db.models.Expense.insertMany([
      {
        id: 'exp-1',
        category: 'Shipping',
        title: 'BlueDart Dispatch',
        amount: 180,
        expenseDate: dayProfit,
        vendor: 'BlueDart',
        createdAt: istNoonIso(dayProfit),
        updatedAt: istNoonIso(dayProfit),
      },
      {
        id: 'exp-2',
        category: 'Packaging',
        title: 'Gold Tin Boxes',
        amount: 120,
        expenseDate: dayProfit,
        vendor: 'Surat Box Co',
        createdAt: istNoonIso(dayProfit),
        updatedAt: istNoonIso(dayProfit),
      },
      {
        id: 'exp-3',
        category: 'Rent',
        title: 'Boutique Daily Allocation',
        amount: 500,
        expenseDate: dayProfit,
        vendor: 'Estate',
        createdAt: istNoonIso(dayProfit),
        updatedAt: istNoonIso(dayProfit),
      },
      {
        id: 'exp-loss',
        category: 'Marketing',
        title: 'Festive Ad Spend',
        amount: 1500,
        expenseDate: dayLoss,
        vendor: 'Meta',
        createdAt: istNoonIso(dayLoss),
        updatedAt: istNoonIso(dayLoss),
      },
    ]);

    // Purchase PO on dayProfit — capitalized stock memo ONLY, never added to OpEx or COGS
    await instance.db.models.Purchase.create({
      id: 'po-today-1',
      purchaseNumber: 'PO-T1',
      supplierId: 'sup-1',
      purchaseDate: dayProfit,
      subtotal: 15000,
      gstAmount: 0,
      totalAmount: 15000,
      paidAmount: 15000,
      paymentStatus: 'paid',
      status: 'received',
      createdAt: istNoonIso(dayProfit),
      updatedAt: istNoonIso(dayProfit),
    });

    return { dayProfit, dayLoss, dayIncomplete, monthPrefix };
  }

  it('enforces RBAC on sales P&L and product-performance routes', async () => {
    const { agent: anon } = await getAgentWithCsrf(instance.app);
    expect((await anon.get('/api/admin/sales/daily-pnl')).status).toBe(401);
    expect((await anon.get('/api/admin/product-performance')).status).toBe(401);

    const { agent: patron } = await loginPatron(instance.app);
    expect((await patron.get('/api/admin/sales/daily-pnl')).status).toBe(403);
    expect((await patron.get('/api/admin/product-performance')).status).toBe(403);
  });

  it('computes accurate Daily P&L, COGS, non-duplicated expenses, product sales, customer orders, and regions', async () => {
    const { dayProfit } = await seedAnalyticsLedger();
    const { agent: adminAgent, csrf } = await getAgentWithCsrf(instance.app);
    await loginAdminViaOtp(adminAgent, csrf, spyTransport.sent);

    const res = await adminAgent.get(
      `/api/admin/sales/daily-pnl?date=${dayProfit}&from=${dayProfit}&to=${dayProfit}`
    );
    expect(res.status).toBe(200);
    expect(res.body.timezone).toBe('Asia/Kolkata');

    // Overall All-Time cumulative metrics also returned alongside daily P&L:
    // Today (netSales 10340, COGS 7220, exp 800) + LossDay (netSales 1000, COGS 600, exp 1500) + IncompleteDay (netSales 500, COGS 0, exp 0)
    // => Overall Net Sales = 11840, Overall COGS = 7820, Overall Expenses = 2300, Overall Gross Profit = 4020, Overall Net Profit = 1720
    expect(res.body.overallSummary.netSales).toBe(11840);
    expect(res.body.overallSummary.cogs).toBe(7820);
    expect(res.body.overallSummary.totalExpenses).toBe(2300);
    expect(res.body.overallSummary.grossProfit).toBe(4020);
    expect(res.body.overallSummary.netProfit).toBe(1720);
    expect(res.body.overallSummary.profitMarginPct).toBe(14.5);

    const allTimeRes = await adminAgent.get(`/api/admin/sales/daily-pnl?scope=all_time&date=${dayProfit}`);
    expect(allTimeRes.status).toBe(200);
    expect(allTimeRes.body.overviewSummary.netSales).toBe(11840);
    expect(allTimeRes.body.overviewSummary.netProfit).toBe(1720);
    expect(allTimeRes.body.dailyPnl.netProfit).toBe(2320);

    const pnl = res.body.dailyPnl;
    expect(pnl.grossSales).toBe(11640);
    expect(pnl.totalDiscounts).toBe(200);
    expect(pnl.totalRefunds).toBe(1100);
    expect(pnl.netSales).toBe(10340);
    expect(pnl.cogs).toBe(7220);
    expect(pnl.grossProfit).toBe(3120);
    expect(pnl.shippingExpenses).toBe(180);
    expect(pnl.packagingExpenses).toBe(120);
    expect(pnl.operatingExpenses).toBe(500);
    expect(pnl.totalExpenses).toBe(800); // zero double-counting of Shipping/Packaging
    expect(pnl.purchaseCosts).toBe(15000); // memo only, not subtracted
    expect(pnl.netProfit).toBe(2320);
    expect(pnl.incompleteData.hasMissingCostData).toBe(false);

    // Product-wise daily sales preserves contributing orders & weight accuracy (10 x 250g = 2.5 kg)
    const kajuRow = res.body.productSales.find((p: any) => p.productId === 'prod-kaju' && p.variant === '250g');
    expect(kajuRow).toBeTruthy();
    expect(kajuRow.unitsSold).toBe(10);
    expect(kajuRow.totalWeightGrams).toBe(2500);
    expect(kajuRow.totalWeightDisplay).toBe('2.5 kg');
    expect(kajuRow.contributingOrders).toHaveLength(1);
    expect(kajuRow.contributingOrders[0].orderNumber).toBe('ORD-P1');

    // Custom gram order captured cleanly
    const customRow = res.body.productSales.find(
      (p: any) => p.productId === 'prod-badam' && p.variant === '350g (Custom)'
    );
    expect(customRow).toBeTruthy();
    expect(customRow.isCustomGram).toBe(true);
    expect(customRow.totalWeightGrams).toBe(350);

    // Customer orders list has 1 row for multi-item ORD-P1 without duplicating totalAmount
    const p1Cust = res.body.customerOrders.find((c: any) => c.orderNumber === 'ORD-P1');
    expect(p1Cust.items).toHaveLength(2);
    expect(p1Cust.orderAmount).toBe(4000);

    // Regional breakdown reflects Surat & Maharashtra dynamically
    const regions = res.body.regionalSales.map((r: any) => r.region);
    expect(regions).toContain('Surat');
    expect(regions).toContain('Maharashtra');
  });

  it('tracks Historical P&L calendar indicators (profit/loss/incomplete), compares two dates, and exports PDF/CSV', async () => {
    const { dayProfit, dayLoss, dayIncomplete, monthPrefix } = await seedAnalyticsLedger();
    const { agent: adminAgent, csrf } = await getAgentWithCsrf(instance.app);
    await loginAdminViaOtp(adminAgent, csrf, spyTransport.sent);

    const histRes = await adminAgent.get(`/api/admin/sales/historical-pnl?month=${monthPrefix}`);
    expect(histRes.status).toBe(200);

    const tileProfit = histRes.body.calendarDays.find((d: any) => d.date === dayProfit);
    const tileLoss = histRes.body.calendarDays.find((d: any) => d.date === dayLoss);
    const tileInc = histRes.body.calendarDays.find((d: any) => d.date === dayIncomplete);
    expect(tileProfit.indicator).toBe('profit');
    expect(tileLoss.indicator).toBe('loss');
    expect(tileLoss.netProfit).toBe(-1100);
    expect(tileInc.indicator).toBe('incomplete');

    // Compare Profit Day vs Loss Day
    const cmpRes = await adminAgent.get(
      `/api/admin/sales/compare-days?dateA=${dayProfit}&dateB=${dayLoss}`
    );
    expect(cmpRes.status).toBe(200);
    expect(cmpRes.body.variance.netProfitDiff).toBe(3420); // 2320 - (-1100)

    // Sales PDF & CSV exports
    const pdfRes = await adminAgent.get(`/api/admin/sales/export?exportType=daily_pnl&format=pdf&date=${dayProfit}`);
    expect(pdfRes.status).toBe(200);
    expect(String(pdfRes.headers['content-type'])).toContain('application/pdf');

    const csvRes = await adminAgent.get(`/api/admin/sales/export?exportType=daily_products&format=csv&date=${dayProfit}`);
    expect(csvRes.status).toBe(200);
    expect(csvRes.text).toContain('Royal Kaju W180');
  });

  it('ranks best-selling vs highest-revenue products independently, analyzes weights/custom grams, geography, detail, and comparison', async () => {
    const { monthPrefix } = await seedAnalyticsLedger();
    const { agent: adminAgent, csrf } = await getAgentWithCsrf(instance.app);
    await loginAdminViaOtp(adminAgent, csrf, spyTransport.sent);

    // Filter to Monthly current month
    const perfRes = await adminAgent.get(
      `/api/admin/product-performance?period=monthly&periodPreset=custom&month=${monthPrefix}`
    );
    expect(perfRes.status).toBe(200);
    expect(perfRes.body.ratingsAvailable).toBe(false);

    // Best-selling by UNITS is prod-kaju (10 x 250g + 1 x 1kg = 11 units),
    // while Highest-revenue is prod-badam (Rs 700 + Rs 7200 = Rs 7900)
    expect(perfRes.body.overview.bestSellingProduct.productId).toBe('prod-kaju');
    expect(perfRes.body.overview.bestSellingProduct.unitsSold).toBe(11);
    expect(perfRes.body.overview.highestRevenueProduct.productId).toBe('prod-badam');
    expect(perfRes.body.overview.highestRevenueProduct.revenue).toBe(7900);

    // Variant summary highlights 250g (10 packets, 2.5 kg) as top size cleanly
    const v250 = perfRes.body.variantSummary.find((v: any) => v.variant === '250g');
    expect(v250.unitsSold).toBe(10);
    expect(v250.totalWeightGrams).toBe(2500);
    expect(v250.isTopVariant).toBe(true);

    // Region-wise NON_SURAT filter shows prod-badam 1kg (Mumbai) and prod-kaju 1kg (Pune)
    const nsRes = await adminAgent.get(
      `/api/admin/product-performance?period=monthly&periodPreset=custom&month=${monthPrefix}&fulfillmentSource=NON_SURAT`
    );
    expect(nsRes.status).toBe(200);
    expect(nsRes.body.regionProductRows.every((r: any) => r.fulfillmentSource === 'NON_SURAT')).toBe(true);

    // Individual Product Detail API (prod-badam)
    const detailRes = await adminAgent.get(
      `/api/admin/product-performance/detail/prod-badam?period=monthly&periodPreset=custom&month=${monthPrefix}`
    );
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.salesPerformance.unitsSold).toBe(5); // 1 x 350g + 4 x 1kg
    expect(detailRes.body.salesPerformance.totalWeightGrams).toBe(4350);
    expect(detailRes.body.geography.suratVsNonSurat.surat.revenue).toBe(700);
    expect(detailRes.body.geography.suratVsNonSurat.nonSurat.revenue).toBe(7200);

    // Multi-Product Comparison API
    const cmpRes = await adminAgent.get(
      `/api/admin/product-performance/compare?productIds=prod-kaju,prod-badam&period=monthly&periodPreset=custom&month=${monthPrefix}`
    );
    expect(cmpRes.status).toBe(200);
    expect(cmpRes.body.products).toHaveLength(2);

    // Product Performance Export PDF & CSV
    const exportCsv = await adminAgent.get(
      `/api/admin/product-performance/export?scope=variants&format=csv&period=monthly&periodPreset=custom&month=${monthPrefix}`
    );
    expect(exportCsv.status).toBe(200);
    expect(exportCsv.text).toContain('350g (Custom)');

    const exportPdf = await adminAgent.get(
      `/api/admin/product-performance/export?scope=monthly&format=pdf&period=monthly&periodPreset=custom&month=${monthPrefix}`
    );
    expect(exportPdf.status).toBe(200);
    expect(String(exportPdf.headers['content-type'])).toContain('application/pdf');
  });

  it('records Manual Order P&L Loss & Notes while preserving Customer Invoice unchanged', async () => {
    await instance.db.models.Order.deleteMany({});
    await instance.db.models.OrderItem.deleteMany({});
    await instance.db.models.Expense.deleteMany({});
    await instance.db.models.Purchase.deleteMany({});

    const { agent: adminAgent, csrf: adminInit } = await getAgentWithCsrf(instance.app);
    const adminCsrf = await loginAdminViaOtp(adminAgent, adminInit, spyTransport.sent);

    // Rejects pnlLossAmount > 0 without non-empty pnlLossNotes
    const missingNotesRes = await adminAgent
      .post('/api/admin/orders')
      .set('x-csrf-token', adminCsrf)
      .send({
        orderSource: 'whatsapp',
        customerName: 'Nikhil Parekh',
        customerPhone: '9825199999',
        customerEmail: 'nikhil@example.in',
        deliveryAddress: '15 Athwa Lines',
        city: 'Surat',
        state: 'Gujarat',
        pincode: '395001',
        items: [{ productId: 'kaju', quantity: 1, unitPrice: 1200 }],
        paymentMethod: 'upi',
        paymentStatus: 'paid',
        shippingCharge: 0,
        discountAmount: 0,
        pnlLossAmount: 250,
        pnlLossNotes: '   ',
      });
    expect(missingNotesRes.status).toBe(400);

    // Succeeds when pnlLossAmount and pnlLossNotes are provided
    const createRes = await adminAgent
      .post('/api/admin/orders')
      .set('x-csrf-token', adminCsrf)
      .send({
        orderSource: 'whatsapp',
        customerName: 'Nikhil Parekh',
        customerPhone: '9825199999',
        customerEmail: 'nikhil@example.in',
        deliveryAddress: '15 Athwa Lines',
        city: 'Surat',
        state: 'Gujarat',
        pincode: '395001',
        items: [{ productId: 'kaju', quantity: 1, unitPrice: 1200 }],
        paymentMethod: 'upi',
        paymentStatus: 'paid',
        shippingCharge: 0,
        discountAmount: 0,
        pnlLossAmount: 250,
        pnlLossNotes: 'Complimentary extra pistachio & box replacement',
      });

    expect(createRes.status).toBe(201);
    const ord = createRes.body.order;
    // Customer invoice totals remain exact itemized amount (Rs 1200)
    expect(ord.subtotal).toBe(1200);
    expect(ord.totalAmount).toBe(1200);
    expect(ord.pnlLossAmount).toBe(250);
    expect(ord.pnlLossNotes).toBe('Complimentary extra pistachio & box replacement');

    // Invoice PDF endpoint generates cleanly without error
    const pdfRes = await adminAgent.get(`/api/admin/orders/${encodeURIComponent(ord.orderNumber)}/invoice.pdf`);
    expect(pdfRes.status).toBe(200);
    expect(String(pdfRes.headers['content-type'])).toContain('application/pdf');

    // Daily P&L & Finance Summary keep Net Sales at Rs 1200, add Rs 250 to Manual Order Losses / Total Expenses, and deduct from Net Profit
    const today = getTodayIstDateKey();
    const dailyRes = await adminAgent.get(
      `/api/admin/sales/daily-pnl?date=${today}&from=${today}&to=${today}`
    );
    expect(dailyRes.status).toBe(200);
    expect(dailyRes.body.dailyPnl.netSales).toBe(1200);
    expect(dailyRes.body.dailyPnl.manualOrderLosses).toBe(250);
    expect(dailyRes.body.dailyPnl.totalExpenses).toBe(250);
    expect(dailyRes.body.dailyPnl.netProfit).toBe(dailyRes.body.dailyPnl.grossProfit - 250);
    expect(dailyRes.body.overallSummary.netSales).toBe(1200);
    expect(dailyRes.body.overallSummary.manualOrderLosses).toBe(250);
    expect(dailyRes.body.dayOrderLossItems).toHaveLength(1);
    expect(dailyRes.body.dayOrderLossItems[0].orderNumber).toBe(ord.orderNumber);
    expect(dailyRes.body.dayOrderLossItems[0].amount).toBe(250);
    expect(dailyRes.body.dayOrderLossItems[0].notes).toBe('Complimentary extra pistachio & box replacement');
    expect(dailyRes.body.customerOrders[0].orderAmount).toBe(1200);
    expect(dailyRes.body.customerOrders[0].pnlLossAmount).toBe(250);
    expect(dailyRes.body.customerOrders[0].pnlLossNotes).toBe('Complimentary extra pistachio & box replacement');

    const finRes = await adminAgent.get('/api/admin/finance/summary');
    expect(finRes.status).toBe(200);
    expect(finRes.body.summary.netSales).toBe(1200);
    expect(finRes.body.summary.manualOrderLosses).toBe(250);
    expect(finRes.body.summary.operatingExpenses).toBe(250);

    // Editing manual order updates pnlLossAmount & pnlLossNotes seamlessly
    const editRes = await adminAgent
      .put(`/api/admin/orders/${encodeURIComponent(ord.orderNumber)}/manual-edit`)
      .set('x-csrf-token', adminCsrf)
      .send({
        customerName: 'Nikhil Parekh',
        customerPhone: '9825199999',
        customerEmail: 'nikhil@example.in',
        deliveryAddress: '15 Athwa Lines',
        city: 'Surat',
        state: 'Gujarat',
        pincode: '395001',
        items: [{ productId: 'kaju', quantity: 1, unitPrice: 1200 }],
        paymentMethod: 'upi',
        paymentStatus: 'paid',
        shippingCharge: 0,
        discountAmount: 0,
        pnlLossAmount: 400,
        pnlLossNotes: 'Updated courier shortage loss',
      });

    expect(editRes.status).toBe(200);
    const updatedDailyRes = await adminAgent.get(`/api/admin/sales/daily-pnl?scope=all_time&date=${today}`);
    expect(updatedDailyRes.status).toBe(200);
    expect(updatedDailyRes.body.overallSummary.netSales).toBe(1200);
    expect(updatedDailyRes.body.overallSummary.manualOrderLosses).toBe(400);
    expect(updatedDailyRes.body.dayOrderLossItems[0].notes).toBe('Updated courier shortage loss');
  });
});
