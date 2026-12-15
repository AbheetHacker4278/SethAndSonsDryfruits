import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppInstance } from '../server/app.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';
import { type EmailTransport, type OutboundEmailPayload } from '../server/services/emailProvider.ts';

interface CapturedEmail extends OutboundEmailPayload {
  messageId: string;
}

function createSpyTransport(): EmailTransport & { sent: CapturedEmail[] } {
  const sent: CapturedEmail[] = [];
  return {
    sent,
    async send(payload) {
      const messageId = `<msg-${sent.length + 1}@test.asuleshseth.com>`;
      sent.push({ ...payload, messageId });
      return { provider: 'spy-smtp', messageId };
    },
    getSummary() {
      return {
        provider: 'smtp',
        mode: 'spy-smtp-test',
        configured: true,
        fromEmail: 'aseth9588@gmail.com',
        trackingEnabled: false,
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

async function loginAdminViaOtp(
  agent: ReturnType<typeof request.agent>,
  csrf: string,
  sent: OutboundEmailPayload[],
  email = 'aseth9588@gmail.com'
) {
  const reqRes = await agent
    .post('/api/auth/admin-otp/request')
    .set('X-CSRF-Token', csrf)
    .send({ email });
  expect(reqRes.status).toBe(200);
  const otpMail = [...sent]
    .reverse()
    .find(m => m.to === email && m.subject.includes('Admin Portal Login OTP'));
  expect(otpMail).toBeTruthy();
  const otpCode = otpMail!.text.match(/\b(\d{6})\b/)?.[1];
  expect(otpCode).toBeTruthy();
  const verifyRes = await agent
    .post('/api/auth/admin-otp/verify')
    .set('X-CSRF-Token', csrf)
    .send({ email, otp: otpCode, rememberMe: true });
  expect(verifyRes.status).toBe(200);
}

describe('Admin Separate Surat & Non-Surat Custom Pricing + Variant Profit Metrics & Storefront Privacy', () => {
  let mongod: MongoMemoryServer;
  let instance: AppInstance;
  let spyTransport: ReturnType<typeof createSpyTransport>;

  beforeAll(async () => {
    clearRateLimitStore();
    mongod = await MongoMemoryServer.create({
      instance: { dbName: `seth_dual_pricing_${Date.now()}` },
    });
    spyTransport = createSpyTransport();
    instance = await createApp({
      config: {
        mongodbUri: mongod.getUri(),
        nodeEnv: 'test',
        isProduction: true,
        cookieSecret: 'test-cookie-secret-dual-tier-pricing-32chars',
        adminSeedEmail: 'aseth9588@gmail.com',
        adminSeedPassword: 'RoyalAdmin@2026!',
      },
      emailTransport: spyTransport,
      startQueueWorker: false,
    });
  }, 90_000);

  afterAll(async () => {
    if (instance) await instance.close();
    if (mongod) await mongod.stop();
  });

  it('persists separate Surat & Non-Surat prices per product & variant, computes Admin profit %, hides margins from users, and charges exact prices at checkout', async () => {
    const { agent: adminAgent, csrf: adminCsrf } = await getCsrfAgent(instance.app);
    await loginAdminViaOtp(adminAgent, adminCsrf, spyTransport.sent);

    // 1. Admin edits Mamra Badam (Purchase Cost ₹1800) with custom separate Surat & Non-Surat prices for 250g, 500g, 1kg
    const createRes = await adminAgent
      .post('/api/admin/erp/products')
      .set('X-CSRF-Token', adminCsrf)
      .send({
        name: 'Custom Tier Mamra Badam',
        hindiName: 'मामरा बादाम',
        subtitle: 'Jammu Heritage Reserve',
        sku: 'AS-CUSTOM-MAMRA',
        description: 'Premium Mamra almonds with separate city variant rates.',
        purchasePrice: 1800,
        suratPrice: 2160, // +20% on 1800
        price: 2700, // +50% on 1800 (Non-Surat)
        gstRate: 5,
        stock: 30,
        minStockAlert: 5,
        unit: 'kg',
        weightLabel: '1kg',
        categoryId: 'cat_almonds',
        image: '/assets/aistudio/00c7c9248fdf2e9e3c775c5368483218_ceac05b8.jpg',
        origin: 'Kashmir',
        storageInstructions: 'Cool dry place.',
        status: 'published',
        weightVariants: [
          {
            weightLabel: '250g',
            sku: 'AS-CUSTOM-MAMRA-250G',
            purchasePrice: 450,
            suratPrice: 585, // +30% (135 profit)
            sellingPrice: 675, // +50% (225 profit)
            stock: 20,
            active: true,
          },
          {
            weightLabel: '500g',
            sku: 'AS-CUSTOM-MAMRA-500G',
            purchasePrice: 900,
            suratPrice: 1125, // +25% (225 profit)
            sellingPrice: 1260, // +40% (360 profit)
            stock: 20,
            active: true,
          },
          {
            weightLabel: '1kg',
            sku: 'AS-CUSTOM-MAMRA-1KG',
            purchasePrice: 1800,
            suratPrice: 2160, // +20% (360 profit)
            sellingPrice: 2700, // +50% (900 profit)
            stock: 20,
            active: true,
          },
        ],
      });

    expect(createRes.status).toBe(201);
    const productId = createRes.body.id;

    // Enable NON_SURAT stock for checkout test
    await instance.db.models.Inventory.updateOne(
      { productId, inventoryType: 'NON_SURAT' },
      { $set: { isEnabled: true, availabilityMode: 'READY_STOCK', availableQuantity: 20, stockQuantity: 20 } },
      { upsert: true }
    );

    // 2. Admin GET /api/admin/erp/products returns saved prices AND profitSummary on product & variants
    const adminListRes = await adminAgent.get('/api/admin/erp/products');
    expect(adminListRes.status).toBe(200);
    const adminProd = adminListRes.body.products.find((p: any) => p.id === productId);
    expect(adminProd).toBeTruthy();
    expect(adminProd.purchasePrice).toBe(1800);
    expect(adminProd.suratPrice).toBe(2160);
    expect(adminProd.price).toBe(2700);
    expect(adminProd.profitSummary).toEqual({
      costPrice: 1800,
      suratPrice: 2160,
      nonSuratPrice: 2700,
      suratProfitAmount: 360,
      suratProfitPercent: 20,
      nonSuratProfitAmount: 900,
      nonSuratProfitPercent: 50,
    });

    const v250 = adminProd.weightVariants.find((v: any) => v.weightLabel === '250g');
    const v500 = adminProd.weightVariants.find((v: any) => v.weightLabel === '500g');
    const v1kg = adminProd.weightVariants.find((v: any) => v.weightLabel === '1kg');
    expect(v250.profitSummary).toMatchObject({
      suratPrice: 585,
      nonSuratPrice: 675,
      suratProfitPercent: 30,
      nonSuratProfitPercent: 50,
    });
    expect(v500.profitSummary).toMatchObject({
      suratPrice: 1125,
      nonSuratPrice: 1260,
      suratProfitPercent: 25,
      nonSuratProfitPercent: 40,
    });
    expect(v1kg.profitSummary).toMatchObject({
      suratPrice: 2160,
      nonSuratPrice: 2700,
      suratProfitPercent: 20,
      nonSuratProfitPercent: 50,
    });

    // 3. Guest user GET /api/products gets Surat pricing and ZERO secret margin/cost fields
    const guestRes = await request(instance.app).get('/api/products');
    expect(guestRes.status).toBe(200);
    const guestProd = guestRes.body.products.find((p: any) => p.id === productId);
    expect(guestProd).toBeTruthy();
    expect(guestProd.price).toBe(2160);
    expect(guestProd.purchasePrice).toBeUndefined();
    expect(guestProd.appliedProfitMargin).toBeUndefined();
    expect(guestProd.profitMargin).toBeUndefined();
    expect(guestProd.profitSummary).toBeUndefined();
    expect(guestProd.suratPrice).toBeUndefined();
    expect(guestProd.minStockAlert).toBeUndefined();

    const g250 = guestProd.weightVariants.find((v: any) => v.weightLabel === '250g');
    const g500 = guestProd.weightVariants.find((v: any) => v.weightLabel === '500g');
    expect(g250.sellingPrice).toBe(585);
    expect(g500.sellingPrice).toBe(1125);
    expect(g250.purchasePrice).toBeUndefined();
    expect(g250.suratPrice).toBeUndefined();
    expect(g250.profitSummary).toBeUndefined();

    // 4. Register & verify Surat customer -> check Storefront price & order checkout billing
    const { agent: suratAgent, csrf: suratCsrf } = await getCsrfAgent(instance.app);
    const regSurat = await suratAgent
      .post('/api/auth/register')
      .set('X-CSRF-Token', suratCsrf)
      .send({
        fullName: 'Surat Buyer',
        email: 'suratbuyer.dual@example.com',
        mobileNumber: '9876543211',
        password: 'RoyalPassword@11',
        confirmPassword: 'RoyalPassword@11',
        houseFlat: '101 Royal Arcade',
        streetArea: 'Vesu',
        city: 'Surat',
        state: 'Gujarat',
        pincode: '395007',
        country: 'India',
        acceptTerms: true,
      });
    expect(regSurat.status).toBe(201);
    const suratToken = spyTransport.sent
      .find(m => m.to === 'suratbuyer.dual@example.com')!
      .text.match(/verify-email\?token=([a-f0-9]+)/)![1];
    await suratAgent.post('/api/auth/verify-email').set('X-CSRF-Token', suratCsrf).send({ token: suratToken });

    const suratCat = await suratAgent.get('/api/products');
    const suratProd = suratCat.body.products.find((p: any) => p.id === productId);
    expect(suratProd.price).toBe(2160);
    expect(suratProd.weightVariants.find((v: any) => v.weightLabel === '250g').sellingPrice).toBe(585);
    expect(suratProd.profitSummary).toBeUndefined();
    expect(suratProd.purchasePrice).toBeUndefined();

    const suratOrder = await suratAgent
      .post('/api/orders')
      .set('X-CSRF-Token', suratCsrf)
      .send({
        items: [{ productId, weightLabel: '500g', quantity: 1 }],
        deliveryAddress: {
          fullName: 'Surat Buyer',
          mobileNumber: '9876543211',
          houseFlat: '101 Royal Arcade',
          streetArea: 'Vesu',
          city: 'Surat',
          state: 'Gujarat',
          pincode: '395007',
        },
      });
    expect(suratOrder.status).toBe(201);
    expect(suratOrder.body.order.subtotal).toBe(1125);

    // 5. Register & verify Non-Surat customer -> check Storefront price & order checkout billing
    const { agent: nonSuratAgent, csrf: nonSuratCsrf } = await getCsrfAgent(instance.app);
    const regNonSurat = await nonSuratAgent
      .post('/api/auth/register')
      .set('X-CSRF-Token', nonSuratCsrf)
      .send({
        fullName: 'Mumbai Buyer',
        email: 'mumbaibuyer.dual@example.com',
        mobileNumber: '9876543222',
        password: 'RoyalPassword@22',
        confirmPassword: 'RoyalPassword@22',
        houseFlat: '202 Sea View',
        streetArea: 'Bandra West',
        city: 'Mumbai',
        state: 'Maharashtra',
        pincode: '400050',
        country: 'India',
        acceptTerms: true,
      });
    expect(regNonSurat.status).toBe(201);
    const nonSuratToken = spyTransport.sent
      .find(m => m.to === 'mumbaibuyer.dual@example.com')!
      .text.match(/verify-email\?token=([a-f0-9]+)/)![1];
    await nonSuratAgent.post('/api/auth/verify-email').set('X-CSRF-Token', nonSuratCsrf).send({ token: nonSuratToken });

    const nonSuratCat = await nonSuratAgent.get('/api/products');
    const nonSuratProd = nonSuratCat.body.products.find((p: any) => p.id === productId);
    expect(nonSuratProd.price).toBe(2700);
    expect(nonSuratProd.weightVariants.find((v: any) => v.weightLabel === '250g').sellingPrice).toBe(675);
    expect(nonSuratProd.weightVariants.find((v: any) => v.weightLabel === '500g').sellingPrice).toBe(1260);
    expect(nonSuratProd.purchasePrice).toBeUndefined();
    expect(nonSuratProd.appliedProfitMargin).toBeUndefined();
    expect(nonSuratProd.profitSummary).toBeUndefined();
    expect(nonSuratProd.suratPrice).toBeUndefined();

    const nonSuratOrder = await nonSuratAgent
      .post('/api/orders')
      .set('X-CSRF-Token', nonSuratCsrf)
      .send({
        items: [{ productId, weightLabel: '500g', quantity: 1 }],
        deliveryAddress: {
          fullName: 'Mumbai Buyer',
          mobileNumber: '9876543222',
          houseFlat: '202 Sea View',
          streetArea: 'Bandra West',
          city: 'Mumbai',
          state: 'Maharashtra',
          pincode: '400050',
        },
      });
    expect(nonSuratOrder.status).toBe(201);
    expect(nonSuratOrder.body.order.subtotal).toBe(1260);

    // 6. Admin edits the product via PUT /api/admin/erp/products/:id to adjust variant prices & remove 250g
    const editRes = await adminAgent
      .put(`/api/admin/erp/products/${productId}`)
      .set('X-CSRF-Token', adminCsrf)
      .send({
        name: 'Custom Tier Mamra Badam',
        hindiName: 'मामरा बादाम',
        subtitle: 'Jammu Heritage Reserve',
        sku: 'AS-CUSTOM-MAMRA',
        description: 'Premium Mamra almonds with updated separate city variant rates.',
        purchasePrice: 1800,
        suratPrice: 2250, // +25%
        price: 2520, // +40%
        gstRate: 5,
        stock: 30,
        minStockAlert: 5,
        unit: 'kg',
        weightLabel: '1kg',
        categoryId: 'cat_almonds',
        image: '/assets/aistudio/00c7c9248fdf2e9e3c775c5368483218_ceac05b8.jpg',
        origin: 'Kashmir',
        storageInstructions: 'Cool dry place.',
        status: 'published',
        weightVariants: [
          {
            weightLabel: '500g',
            sku: 'AS-CUSTOM-MAMRA-500G',
            purchasePrice: 900,
            suratPrice: 1170, // +30%
            sellingPrice: 1350, // +50%
            stock: 20,
            active: true,
          },
          {
            weightLabel: '1kg',
            sku: 'AS-CUSTOM-MAMRA-1KG',
            purchasePrice: 1800,
            suratPrice: 2250, // +25%
            sellingPrice: 2520, // +40%
            stock: 20,
            active: true,
          },
        ],
      });
    expect(editRes.status).toBe(200);

    // Admin sees updated profit percentages and variant list
    const adminUpdatedRes = await adminAgent.get('/api/admin/erp/products');
    const updatedAdminProd = adminUpdatedRes.body.products.find((p: any) => p.id === productId);
    expect(updatedAdminProd.profitSummary).toMatchObject({
      suratPrice: 2250,
      nonSuratPrice: 2520,
      suratProfitPercent: 25,
      nonSuratProfitPercent: 40,
    });
    expect(updatedAdminProd.weightVariants).toHaveLength(2);
    expect(updatedAdminProd.weightVariants.find((v: any) => v.weightLabel === '500g').profitSummary).toMatchObject({
      suratPrice: 1170,
      nonSuratPrice: 1350,
      suratProfitPercent: 30,
      nonSuratProfitPercent: 50,
    });

    // Storefront cache invalidated & serves updated tier prices without secrets
    const updatedSuratCat = await suratAgent.get('/api/products');
    const updatedSuratProd = updatedSuratCat.body.products.find((p: any) => p.id === productId);
    expect(updatedSuratProd.price).toBe(2250);
    expect(updatedSuratProd.weightVariants).toHaveLength(2);
    expect(updatedSuratProd.weightVariants.find((v: any) => v.weightLabel === '500g').sellingPrice).toBe(1170);
    expect(updatedSuratProd.profitSummary).toBeUndefined();
    expect(updatedSuratProd.purchasePrice).toBeUndefined();
  }, 60_000);
});
