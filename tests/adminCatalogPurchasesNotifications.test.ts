import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppInstance } from '../server/app.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';
import { type MediaStorageService } from '../server/services/cloudinaryService.ts';
import { type EmailTransport, type OutboundEmailPayload } from '../server/services/emailProvider.ts';

function createSpyMediaStorage(): MediaStorageService {
  return {
    isConfigured: () => true,
    async uploadBuffer(params) {
      return {
        url: `https://res.cloudinary.com/asulesh-test/image/upload/v1/${params.folder}/doc.png`,
        publicId: `${params.folder}/doc`,
        format: 'png',
        bytes: params.buffer.length,
      };
    },
  };
}

function createSpyTransport(): EmailTransport & { sent: OutboundEmailPayload[] } {
  const sent: OutboundEmailPayload[] = [];
  return {
    sent,
    async send(payload) {
      sent.push(payload);
      return { provider: 'smtp', messageId: `<adm-test-${sent.length}@asuleshseth.com>` };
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

function extractCookieValue(setCookies: string[] | string | undefined, name: string): string {
  if (!setCookies) return '';
  const list = Array.isArray(setCookies) ? setCookies : [setCookies];
  for (const c of list) {
    const match = c.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
    if (match) return decodeURIComponent(match[1]);
  }
  return '';
}

async function getAdminAgent() {
  return { getCsrf: async (app: AppInstance['app']) => {
    const agent = request.agent(app);
    const res = await agent.get('/api/auth/me');
    const csrf = extractCookieValue(res.headers['set-cookie'], 'as_csrf');
    return { agent, csrf };
  }};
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
  return agent
    .post('/api/auth/admin-otp/verify')
    .set('x-csrf-token', csrf)
    .send({ email, otp, rememberMe: true });
}

describe('Admin Products Availability, Purchases Pool Breakdown, Procurement Edit & Notification Clear All', () => {
  let mongod: MongoMemoryServer;
  let instance: AppInstance;
  let dbCounter = 0;
  let spyTransport: ReturnType<typeof createSpyTransport>;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
  }, 60_000);

  afterAll(async () => {
    await mongod?.stop();
  });

  beforeEach(async () => {
    clearRateLimitStore();
    dbCounter += 1;
    spyTransport = createSpyTransport();
    instance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}rh_admin_feat_${dbCounter}`,
        nodeEnv: 'test',
        isProduction: false,
        adminSeedEmail: 'aseth9588@gmail.com',
        adminSeedPassword: 'RoyalAdmin@2026!',
      },
      emailTransport: spyTransport,
      mediaStorage: createSpyMediaStorage(),
      startQueueWorker: false,
    });
  }, 30_000);

  afterEach(async () => {
    await instance.close();
  });

  it('tracks Surat/Non-Surat/Active KPI counts, makes products available separately per pool, preserves Catalog purchasePrice across POs, edits procurements, and clears all notifications', async () => {
    const { getCsrf } = await getAdminAgent();
    const { agent, csrf } = await getCsrf(instance.app);
    const loginRes = await loginAdminViaOtp(agent, csrf, spyTransport.sent);
    expect(loginRes.status).toBe(200);

    // 1. Create an Out-of-Stock Product (purchasePrice = 950)
    const createProdRes = await agent
      .post('/api/admin/erp/products')
      .set('x-csrf-token', csrf)
      .send({
        name: 'Royal Pine Nuts Reserve',
        subtitle: 'Kishtwar Reserve',
        sku: 'AS-PIN-950',
        purchasePrice: 950,
        price: 1330,
        gstRate: 5,
        stock: 0,
        minStockAlert: 5,
        unit: 'kg',
        weightLabel: '1kg',
        categoryId: 'cat_almonds',
        image: '/assets/products/badam.webp',
        description: 'Pure Himalayan chilgoza kernels.',
        origin: 'Kishtwar',
        grade: 'Grade A++',
        storageInstructions: 'Cool & dry',
        featured: false,
        status: 'published',
        weightVariants: [],
      });
    expect(createProdRes.status).toBe(201);
    const createdProdId = createProdRes.body.id;

    const list1 = await agent.get('/api/admin/erp/products');
    expect(list1.status).toBe(200);
    expect(list1.body.summary).toBeTruthy();
    expect(list1.body.summary.activeProducts).toBeGreaterThan(0);
    expect(list1.body.summary.suratOutOfStockCount).toBeGreaterThanOrEqual(1);
    expect(list1.body.summary.nonSuratOutOfStockCount).toBeGreaterThanOrEqual(1);

    // 2. Make ONLY Surat available WITHOUT adding quantity (On-Demand procurement workflow)
    const mkSurat = await agent
      .post(`/api/admin/erp/products/${createdProdId}/make-available`)
      .set('x-csrf-token', csrf)
      .send({ pool: 'SURAT' });
    expect(mkSurat.status).toBe(200);
    expect(mkSurat.body.updatedStock).toBe(0);
    expect(mkSurat.body.onDemand).toBe(true);

    const afterSurat = await agent.get('/api/admin/erp/products?search=Royal%20Pine%20Nuts');
    const pAfterSurat = afterSurat.body.products.find((p: any) => p.id === createdProdId);
    expect(pAfterSurat.suratStock).toBe(0);
    expect(pAfterSurat.suratOnDemand).toBe(true);
    expect(pAfterSurat.isAvailableSurat).toBe(true);
    expect(pAfterSurat.nonSuratStock).toBe(0);
    expect(pAfterSurat.isAvailableNonSurat).toBe(false);
    expect(pAfterSurat.purchasePrice).toBe(950);

    // Storefront sees it as available in Surat
    const storeListRes = await request(instance.app).get('/api/products?city=Surat');
    expect(storeListRes.status).toBe(200);
    const storeProd = storeListRes.body.products.find((p: any) => p.id === createdProdId);
    expect(storeProd).toBeTruthy();
    expect(storeProd.inStock).toBe(true);
    expect(storeProd.stock).toBeGreaterThan(0);

    // 2b. Surat customer places order for 2 kg while Surat stock === 0 -> system accepts cleanly!
    const { agent: custAgent, csrf: custCsrf0 } = await getCsrf(instance.app);
    const custLogin = await custAgent
      .post('/api/auth/login')
      .set('x-csrf-token', custCsrf0)
      .send({ email: 'vikram.seth@heritage.in', password: 'Patron@2026!' });
    expect(custLogin.status).toBe(200);
    const custCsrf = extractCookieValue(custLogin.headers['set-cookie'], 'as_csrf') || custCsrf0;

    const onDemandOrderRes = await custAgent
      .post('/api/orders')
      .set('x-csrf-token', custCsrf)
      .send({
        items: [{ productId: createdProdId, quantity: 2 }],
        deliveryAddress: {
          fullName: 'Vikramaditya Seth',
          mobileNumber: '9812345678',
          deliveryAddress: '14 Ring Road, Vesu',
          city: 'Surat',
          state: 'Gujarat',
          pincode: '395007',
        },
        paymentMethod: 'upi',
      });
    expect(onDemandOrderRes.status).toBe(201);
    const onDemandOrderNumber = onDemandOrderRes.body.order.orderNumber;
    expect(onDemandOrderRes.body.order.needsProcurement).toBe(true);
    expect(onDemandOrderRes.body.order.procurementAllocationStatus).toBe('AWAITING_PO');
    expect(onDemandOrderRes.body.order.items[0].allocationStatus).toBe('PENDING_PROCUREMENT');

    // Surat stock remains 0 (not deducted or negative)
    const duringCheck = await agent.get('/api/admin/erp/products?search=Royal%20Pine%20Nuts');
    expect(duringCheck.body.products.find((p: any) => p.id === createdProdId).suratStock).toBe(0);

    // Attempting allocate-stock BEFORE PO receipt must fail gracefully
    const allocBeforePo = await agent
      .post(`/api/admin/orders/${encodeURIComponent(onDemandOrderNumber)}/allocate-stock`)
      .set('x-csrf-token', csrf)
      .send({});
    expect(allocBeforePo.status).toBe(400);

    // 3. Make ONLY Non-Surat available separately
    const mkNonSurat = await agent
      .post(`/api/admin/erp/products/${createdProdId}/make-available`)
      .set('x-csrf-token', csrf)
      .send({ pool: 'NON_SURAT', quantity: 8 });
    expect(mkNonSurat.status).toBe(200);
    expect(mkNonSurat.body.updatedStock).toBe(8);

    const afterNs = await agent.get('/api/admin/erp/products?search=Royal%20Pine%20Nuts');
    const pAfterNs = afterNs.body.products.find((p: any) => p.id === createdProdId);
    expect(pAfterNs.suratStock).toBe(0);
    expect(pAfterNs.nonSuratStock).toBe(8);
    expect(pAfterNs.isAvailableSurat).toBe(true);
    expect(pAfterNs.isAvailableNonSurat).toBe(true);
    expect(pAfterNs.purchasePrice).toBe(950);

    // 4. Create Supplier & POs with DIFFERENT purchasePrice (1250 & 1320) -> MUST NOT alter Catalog purchasePrice (950)!
    // Link Surat PO to the On-Demand orderNumber!
    const supRes = await agent
      .post('/api/admin/suppliers')
      .set('x-csrf-token', csrf)
      .send({
        supplierName: 'Jammu DryFruit Traders',
        businessName: 'JDT LLP',
        phone: '9876501234',
        city: 'Jammu',
        state: 'Jammu & Kashmir',
      });
    expect(supRes.status).toBe(201);
    const supplierId = supRes.body.id;

    const poSuratRes = await agent
      .post('/api/admin/purchases')
      .set('x-csrf-token', csrf)
      .send({
        supplierId,
        inventoryType: 'SURAT',
        relatedOrderNumber: onDemandOrderNumber,
        purchaseDate: '2026-12-11',
        additionalExpenses: 50,
        paidAmount: 0,
        paymentStatus: 'paid',
        receiveImmediately: true,
        items: [{ productId: createdProdId, quantity: 4, purchasePrice: 1250, gstRate: 0 }],
      });
    expect(poSuratRes.status).toBe(201);

    // Order now shows PO_CREATED & live currentSuratStock = 4
    const orderAfterPo = await agent.get(`/api/admin/orders/${encodeURIComponent(onDemandOrderNumber)}`);
    expect(orderAfterPo.status).toBe(200);
    expect(orderAfterPo.body.order.procurementAllocationStatus).toBe('PO_CREATED');
    expect(orderAfterPo.body.order.linkedPurchases.length).toBe(1);
    expect(orderAfterPo.body.order.items[0].currentSuratStock).toBe(4);

    // Admin allocates the product quantity to the order -> deducts 2 from Surat stock (4 -> 2)
    const allocRes = await agent
      .post(`/api/admin/orders/${encodeURIComponent(onDemandOrderNumber)}/allocate-stock`)
      .set('x-csrf-token', csrf)
      .send({});
    expect(allocRes.status).toBe(200);
    expect(allocRes.body.order.needsProcurement).toBe(false);
    expect(allocRes.body.order.procurementAllocationStatus).toBe('ALLOCATED');
    expect(allocRes.body.order.items[0].allocationStatus).toBe('ALLOCATED');

    const poNsRes = await agent
      .post('/api/admin/purchases')
      .set('x-csrf-token', csrf)
      .send({
        supplierId,
        inventoryType: 'NON_SURAT',
        purchaseDate: '2026-12-11',
        additionalExpenses: 0,
        paidAmount: 0,
        paymentStatus: 'paid',
        receiveImmediately: true,
        items: [{ productId: createdProdId, quantity: 3, purchasePrice: 1320, gstRate: 0 }],
      });
    expect(poNsRes.status).toBe(201);

    // Verify Product Section purchasePrice stayed 950 while stocks reflect 4 - 2 = 2 (Surat) & 8 + 3 = 11 (Non-Surat)!
    const prodCheck = await agent.get('/api/admin/erp/products?search=Royal%20Pine%20Nuts');
    const prodUpdated = prodCheck.body.products.find((p: any) => p.id === createdProdId);
    expect(prodUpdated.purchasePrice).toBe(950);
    expect(prodUpdated.suratStock).toBe(2);
    expect(prodUpdated.nonSuratStock).toBe(11);

    // 5. Create Non-Surat Procurement, edit details pre-receipt, receive it, then edit post-receipt
    const procRes = await agent
      .post('/api/admin/procurement')
      .set('x-csrf-token', csrf)
      .send({
        productId: createdProdId,
        supplierId,
        purchaseQuantity: 5,
        weightValue: 5,
        weightUnit: 'kg',
        purchaseCost: 1180,
        shippingCharges: 100,
        status: 'ORDERED',
      });
    expect(procRes.status).toBe(201);
    const procId = procRes.body.procurement.id;

    const editPre = await agent
      .put(`/api/admin/procurement/${procId}`)
      .set('x-csrf-token', csrf)
      .send({
        purchaseQuantity: 6,
        weightValue: 6,
        weightUnit: 'kg',
        purchaseCost: 1200,
        shippingCharges: 150,
        supplierInvoiceNumber: 'INV-NSP-99',
        notes: 'Updated arrival lot',
      });
    expect(editPre.status).toBe(200);
    expect(editPre.body.procurement.totalCost).toBe(6 * 1200 + 150);
    expect(editPre.body.procurement.supplierInvoiceNumber).toBe('INV-NSP-99');

    const recvRes = await agent
      .post(`/api/admin/procurement/${procId}/receive`)
      .set('x-csrf-token', csrf)
      .send({ notes: 'Received batch' });
    expect(recvRes.status).toBe(200);
    expect(recvRes.body.nonSuratAvailableQuantity).toBe(17);

    // Edit ALREADY RECEIVED procurement quantity (+2 kg) & invoice
    const editPost = await agent
      .put(`/api/admin/procurement/${procId}`)
      .set('x-csrf-token', csrf)
      .send({
        purchaseQuantity: 8,
        weightValue: 8,
        weightUnit: 'kg',
        purchaseCost: 1210,
        shippingCharges: 200,
        supplierInvoiceNumber: 'INV-NSP-99-REV',
      });
    expect(editPost.status).toBe(200);
    expect(editPost.body.procurement.receivedQuantity).toBe(8);
    expect(editPost.body.procurement.totalCost).toBe(8 * 1210 + 200);

    // Verify Non-Surat stock delta (+2 => 19) & Product purchasePrice STILL untouched at 950!
    const prodFinal = await agent.get('/api/admin/erp/products?search=Royal%20Pine%20Nuts');
    const pf = prodFinal.body.products.find((p: any) => p.id === createdProdId);
    expect(pf.nonSuratStock).toBe(19);
    expect(pf.purchasePrice).toBe(950);

    // 6. Verify Purchase Warehouse Summary Breakdown (Total Combined = Surat + Non-Surat)
    const poListRes = await agent.get('/api/admin/purchases');
    expect(poListRes.status).toBe(200);
    const ws = poListRes.body.warehouseSummary;
    expect(ws.suratCount).toBe(1);
    expect(ws.suratSpend).toBe(4 * 1250 + 50);
    expect(ws.nonSuratPoCount).toBe(1);
    expect(ws.nonSuratPoSpend).toBe(3 * 1320);
    expect(ws.nonSuratProcurementCount).toBe(1);
    expect(ws.nonSuratProcurementSpend).toBe(8 * 1210 + 200);
    expect(ws.nonSuratCount).toBe(2);
    expect(ws.nonSuratSpend).toBe(3 * 1320 + (8 * 1210 + 200));
    expect(ws.totalCombinedCount).toBe(3);
    expect(ws.totalCombinedSpend).toBe(ws.suratSpend + ws.nonSuratSpend);

    // 7. Notifications: Create another 0-stock product so notification triggers, then Clear All cleanly
    await agent
      .post('/api/admin/erp/products')
      .set('x-csrf-token', csrf)
      .send({
        name: 'Zero Stock Saffron Test',
        subtitle: 'Test',
        sku: 'AS-ZST-01',
        purchasePrice: 300,
        price: 420,
        gstRate: 5,
        stock: 0,
        unit: 'gram',
        weightLabel: '1g',
        categoryId: 'cat_kesar',
        image: '/assets/products/kesar.webp',
        description: 'Test zero stock item.',
        origin: 'Pampore',
        grade: 'A++',
        storageInstructions: 'Dry',
        status: 'published',
        weightVariants: [],
      });

    const notifBeforeClear = await agent.get('/api/admin/notifications');
    expect(notifBeforeClear.status).toBe(200);
    expect(notifBeforeClear.body.notifications.length).toBeGreaterThanOrEqual(1);

    const clearRes = await agent
      .delete('/api/admin/notifications')
      .set('x-csrf-token', csrf);
    expect(clearRes.status).toBe(200);
    expect(clearRes.body.ok).toBe(true);

    const notifAfterClear = await agent.get('/api/admin/notifications');
    expect(notifAfterClear.status).toBe(200);
    expect(notifAfterClear.body.notifications).toEqual([]);
    expect(notifAfterClear.body.unreadCount).toBe(0);
    expect(notifAfterClear.body.stockAlerts.clearedAt).toBeTruthy();
  });

  it('serves exact Admin Product Section 25% (Guest/Surat) and 40% (Non-Surat) prices across Catalog and Orders', async () => {
    const { getCsrf } = await getAdminAgent();
    const { agent, csrf } = await getCsrf(instance.app);
    await loginAdminViaOtp(agent, csrf, spyTransport.sent);

    const createRes = await agent
      .post('/api/admin/erp/products')
      .set('x-csrf-token', csrf)
      .send({
        name: 'Pecans Kernels (Test Fancy Halves)',
        subtitle: 'Mammoth Reserve',
        sku: 'AS-PCK-PARITY',
        purchasePrice: 2396,
        price: 3443,
        gstRate: 5,
        stock: 20,
        minStockAlert: 3,
        unit: 'kg',
        weightLabel: '1kg',
        categoryId: 'cat_almonds',
        image: '/assets/products/badam.webp',
        description: 'Parity check product.',
        origin: 'Jammu',
        grade: 'Fancy',
        storageInstructions: 'Cool & dry',
        featured: false,
        status: 'published',
        weightVariants: [
          { weightLabel: '250g', sku: 'AS-PCK-PARITY-250G', purchasePrice: 615, sellingPrice: 861, stock: 20, active: true },
          { weightLabel: '500g', sku: 'AS-PCK-PARITY-500G', purchasePrice: 1230, sellingPrice: 1722, stock: 20, active: true },
          { weightLabel: '1kg', sku: 'AS-PCK-PARITY-1KG', purchasePrice: 2459, sellingPrice: 3527, stock: 20, active: true },
        ],
      });
    expect(createRes.status).toBe(201);
    const prodId = createRes.body.id;

    // 1. Guest / First-time visitor -> Default 25% prices matching Admin View Modal
    const guestCatalog = await request(instance.app).get('/api/products');
    expect(guestCatalog.status).toBe(200);
    const guestProd = guestCatalog.body.products.find((p: any) => p.id === prodId);
    expect(guestProd.price).toBe(3070);
    expect(guestProd.weightVariants.find((v: any) => v.weightLabel === '250g').sellingPrice).toBe(787.5);
    expect(guestProd.weightVariants.find((v: any) => v.weightLabel === '500g').sellingPrice).toBe(1575);
    expect(guestProd.weightVariants.find((v: any) => v.weightLabel === '1kg').sellingPrice).toBe(3148.75);

    // 2. Surat logged-in patron -> 25% prices matching Admin View Modal
    const { agent: suratAgent, csrf: suratCsrf0 } = await getCsrf(instance.app);
    const regSurat = await suratAgent
      .post('/api/auth/register')
      .set('x-csrf-token', suratCsrf0)
      .send({
        fullName: 'Surat Parity Patron',
        email: 'surat.parity@example.com',
        mobileNumber: '9825001122',
        password: 'RoyalPassword@99',
        confirmPassword: 'RoyalPassword@99',
        houseFlat: 'B-201',
        streetArea: 'Vesu',
        city: 'Surat',
        state: 'Gujarat',
        pincode: '395007',
        country: 'India',
        acceptTerms: true,
      });
    expect(regSurat.status).toBe(201);
    const suratCatalog = await suratAgent.get('/api/products');
    expect(suratCatalog.status).toBe(200);
    const suratProd = suratCatalog.body.products.find((p: any) => p.id === prodId);
    expect(suratProd.price).toBe(3070);
    expect(suratProd.weightVariants.find((v: any) => v.weightLabel === '250g').sellingPrice).toBe(787.5);
    expect(suratProd.weightVariants.find((v: any) => v.weightLabel === '500g').sellingPrice).toBe(1575);
    expect(suratProd.weightVariants.find((v: any) => v.weightLabel === '1kg').sellingPrice).toBe(3148.75);

    // 3. Non-Surat logged-in patron -> exact 40% prices matching Admin View Modal (3443, 861, 1722, 3527)
    const { agent: nonSuratAgent, csrf: nsCsrf0 } = await getCsrf(instance.app);
    const regNs = await nonSuratAgent
      .post('/api/auth/register')
      .set('x-csrf-token', nsCsrf0)
      .send({
        fullName: 'Mumbai Patron',
        email: 'mumbai.parity@example.com',
        mobileNumber: '9822001122',
        password: 'RoyalPassword@99',
        confirmPassword: 'RoyalPassword@99',
        houseFlat: '101 Sea View',
        streetArea: 'Marine Drive',
        city: 'Mumbai',
        state: 'Maharashtra',
        pincode: '400020',
        country: 'India',
        acceptTerms: true,
      });
    expect(regNs.status).toBe(201);
    const nsVerifyMail = [...spyTransport.sent].reverse().find(m => m.to === 'mumbai.parity@example.com');
    const nsToken = nsVerifyMail!.text.match(/verify-email\?token=([a-f0-9]+)/)![1];
    const nsCsrf = extractCookieValue(regNs.headers['set-cookie'], 'as_csrf') || nsCsrf0;
    await nonSuratAgent.post('/api/auth/verify-email').set('x-csrf-token', nsCsrf).send({ token: nsToken });

    const nsCatalog = await nonSuratAgent.get('/api/products');
    expect(nsCatalog.status).toBe(200);
    const nsProd = nsCatalog.body.products.find((p: any) => p.id === prodId);
    expect(nsProd.price).toBe(3443);
    expect(nsProd.weightVariants.find((v: any) => v.weightLabel === '250g').sellingPrice).toBe(861);
    expect(nsProd.weightVariants.find((v: any) => v.weightLabel === '500g').sellingPrice).toBe(1722);
    expect(nsProd.weightVariants.find((v: any) => v.weightLabel === '1kg').sellingPrice).toBe(3527);

    // Order for 250g Non-Surat charges exact ₹861
    await instance.db.models.Inventory.updateOne(
      { productId: prodId, inventoryType: 'NON_SURAT' },
      { $set: { isEnabled: true, availabilityMode: 'READY_STOCK', availableQuantity: 20, stockQuantity: 20 } }
    );
    const nsOrderRes = await nonSuratAgent
      .post('/api/orders')
      .set('x-csrf-token', nsCsrf)
      .send({
        items: [{ productId: prodId, weightLabel: '250g', quantity: 1 }],
        deliveryAddress: {
          fullName: 'Mumbai Patron',
          mobileNumber: '9822001122',
          deliveryAddress: '101 Sea View, Marine Drive',
          city: 'Mumbai',
          state: 'Maharashtra',
          pincode: '400020',
        },
        paymentMethod: 'upi',
      });
    expect(nsOrderRes.status).toBe(201);
    expect(nsOrderRes.body.order.subtotal).toBe(861);
  });

  it('persists Welcome Page & Newly Launched product selection in Website Settings and reflects it in public settings', async () => {
    const defaultPub = await request(instance.app).get('/api/settings/public');
    expect(defaultPub.status).toBe(200);
    expect(defaultPub.body.website.welcomeEnabled).toBe(true);
    expect(Array.isArray(defaultPub.body.website.newlyLaunchedProductIds)).toBe(true);

    const { getCsrf } = await getAdminAgent();
    const { agent, csrf } = await getCsrf(instance.app);
    await loginAdminViaOtp(agent, csrf, spyTransport.sent);

    const updateRes = await agent
      .put('/api/admin/settings/website')
      .set('x-csrf-token', csrf)
      .send({
        welcomeEnabled: true,
        welcomeEyebrow: 'Winter Reserve Launch',
        welcomeTitle: 'Welcome to Seth And Sons Harvest Launch',
        welcomeSubtitle: 'Fresh Jammu Mamara almonds just arrived.',
        welcomeCtaLabel: 'Enter Store',
        newlyLaunchedProductIds: ['badam', 'kesar'],
      });
    expect(updateRes.status).toBe(200);
    expect(updateRes.body.settings.welcomeEnabled).toBe(true);
    expect(updateRes.body.settings.welcomeEyebrow).toBe('Winter Reserve Launch');
    expect(updateRes.body.settings.newlyLaunchedProductIds).toEqual(['badam', 'kesar']);

    const afterPub = await request(instance.app).get('/api/settings/public');
    expect(afterPub.status).toBe(200);
    expect(afterPub.body.website.welcomeEnabled).toBe(true);
    expect(afterPub.body.website.welcomeEyebrow).toBe('Winter Reserve Launch');
    expect(afterPub.body.website.welcomeTitle).toBe('Welcome to Seth And Sons Harvest Launch');
    expect(afterPub.body.website.newlyLaunchedProductIds).toEqual(['badam', 'kesar']);
  });
});
