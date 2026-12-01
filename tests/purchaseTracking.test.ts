import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppInstance } from '../server/app.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';
import { type MediaStorageService } from '../server/services/cloudinaryService.ts';
import { type EmailTransport, type OutboundEmailPayload } from '../server/services/emailProvider.ts';
import {
  buildCourierTrackingUrl,
  formatPurchaseTrackingStatusLabel,
  resolveCourierMeta,
  sanitizeHttpUrl,
} from '../shared/courierTracking.ts';

function createSpyMediaStorage(): MediaStorageService {
  return {
    isConfigured: () => true,
    async uploadBuffer(params) {
      return {
        url: `https://res.cloudinary.com/asulesh-test/image/upload/v1/${params.folder}/bill.png`,
        publicId: `${params.folder}/bill`,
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
      return {
        provider: 'smtp',
        messageId: `<track-test-${sent.length}@asuleshseth.com>`,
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
  return agent
    .post('/api/auth/admin-otp/verify')
    .set('x-csrf-token', csrf)
    .send({ email, otp, rememberMe: true });
}

describe('Courier & Purchase Tracking Feature', () => {
  describe('Shared courier tracking helpers', () => {
    it('resolves courier partners and generates safe carrier tracking URLs', () => {
      expect(resolveCourierMeta('blue dart')?.code).toBe('bluedart');
      expect(buildCourierTrackingUrl('Delhivery', '1490823419283')).toBe(
        'https://www.delhivery.com/track-v2/package/1490823419283'
      );
      expect(buildCourierTrackingUrl('Blue Dart', '76891234011')).toBe(
        'https://www.bluedart.com/tracking?trackFor=0&trackNo=76891234011'
      );
      expect(sanitizeHttpUrl('javascript:alert(1)')).toBe('');
      expect(buildCourierTrackingUrl('Other', 'LR-991', 'https://custom-track.example/LR-991')).toBe(
        'https://custom-track.example/LR-991'
      );
      expect(formatPurchaseTrackingStatusLabel('out_for_delivery')).toBe('Out for Delivery');
    });
  });

  describe('Admin Purchase & Procurement Tracking API Lifecycle', () => {
    let mongod: MongoMemoryServer;
    let dbCounter = 0;
    let instance: AppInstance;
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
          mongodbUri: `${mongod.getUri()}rh_track_test_${dbCounter}`,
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

    it('lets Admin create a purchase without tracking, assign respected courier + tracking ID afterward, post tracking updates, preserve across PO edits, and auto-sync delivery on receipt', async () => {
      const { agent, csrf } = await getAgentWithCsrf(instance.app);
      const loginRes = await loginAdminViaOtp(agent, csrf, spyTransport.sent);
      expect(loginRes.status).toBe(200);

      const supRes = await agent
        .post('/api/admin/suppliers')
        .set('x-csrf-token', csrf)
        .send({
          supplierName: 'Kashmir Grower Co',
          businessName: 'Kashmir Grower Pvt Ltd',
          phone: '9876543210',
          city: 'Srinagar',
          state: 'Jammu & Kashmir',
        });
      expect(supRes.status).toBe(201);
      const supplierId = supRes.body.id;

      // 1. Create purchase initially WITHOUT tracking
      const poRes = await agent
        .post('/api/admin/purchases')
        .set('x-csrf-token', csrf)
        .send({
          supplierId,
          purchaseDate: '2026-12-01',
          additionalExpenses: 120,
          paymentStatus: 'paid',
          paidAmount: 0,
          receiveImmediately: false,
          items: [{ productId: 'badam', quantity: 5, purchasePrice: 800, gstRate: 5 }],
        });
      expect(poRes.status).toBe(201);
      expect(poRes.body.tracking).toBeNull();
      const poId = poRes.body.id;

      // 2. Reject invalid tracking payload missing courier or short tracking ID
      const invalidRes = await agent
        .put(`/api/admin/purchases/${poId}/tracking`)
        .set('x-csrf-token', csrf)
        .send({ courierPartner: '', trackingNumber: '12' });
      expect(invalidRes.status).toBe(400);

      // 3. Admin selects respected courier & enters tracking ID after creating purchase
      const trackRes = await agent
        .put(`/api/admin/purchases/${poId}/tracking`)
        .set('x-csrf-token', csrf)
        .send({
          courierPartner: 'Blue Dart',
          trackingNumber: '76891234011',
          currentStatus: 'dispatched',
          currentLocation: 'Jammu Heritage Hub',
          estimatedDeliveryDate: '2026-12-04',
          remarks: 'Air cargo manifest scanned',
        });
      expect(trackRes.status).toBe(200);
      expect(trackRes.body.tracking.courierPartner).toBe('Blue Dart');
      expect(trackRes.body.tracking.trackingNumber).toBe('76891234011');
      expect(trackRes.body.tracking.trackingUrl).toBe(
        'https://www.bluedart.com/tracking?trackFor=0&trackNo=76891234011'
      );
      expect(trackRes.body.tracking.updates).toHaveLength(1);

      // 4. Admin records incremental tracking update in Admin panel
      const updRes = await agent
        .post(`/api/admin/purchases/${poId}/tracking/updates`)
        .set('x-csrf-token', csrf)
        .send({
          status: 'in_transit',
          location: 'Ahmedabad Sorting Facility',
          remarks: 'Cleared hub sorting, en route to Surat',
        });
      expect(updRes.status).toBe(200);
      expect(updRes.body.tracking.currentStatus).toBe('in_transit');
      expect(updRes.body.tracking.currentLocation).toBe('Ahmedabad Sorting Facility');
      expect(updRes.body.tracking.updates).toHaveLength(2);

      // 5. Editing purchase order items preserves existing courier tracking & history
      const editPoRes = await agent
        .put(`/api/admin/purchases/${poId}`)
        .set('x-csrf-token', csrf)
        .send({
          supplierId,
          purchaseDate: '2026-12-01',
          additionalExpenses: 150,
          paymentStatus: 'paid',
          paidAmount: 0,
          receiveImmediately: false,
          items: [{ productId: 'badam', quantity: 6, purchasePrice: 800, gstRate: 5 }],
        });
      expect(editPoRes.status).toBe(200);

      // 6. Receiving PO automatically adds Delivered milestone cleanly
      const recRes = await agent
        .post(`/api/admin/purchases/${poId}/receive`)
        .set('x-csrf-token', csrf)
        .send({});
      expect(recRes.status).toBe(200);

      const listRes = await agent.get('/api/admin/purchases');
      expect(listRes.status).toBe(200);
      const po = listRes.body.purchases.find((p: any) => p.id === poId);
      expect(po.tracking.courierPartner).toBe('Blue Dart');
      expect(po.tracking.trackingNumber).toBe('76891234011');
      expect(po.tracking.currentStatus).toBe('delivered');
      expect(po.tracking.updates.length).toBe(3);
      expect(po.tracking.updates[0].status).toBe('delivered');
    });

    it('supports courier & tracking updates on Non-Surat procurement records and blocks unauthenticated updates', async () => {
      const { agent: anonAgent } = await getAgentWithCsrf(instance.app);
      const unauthRes = await anonAgent
        .put('/api/admin/procurement/nonexistent/tracking')
        .send({ courierPartner: 'DTDC', trackingNumber: 'D12345678' });
      expect([401, 403]).toContain(unauthRes.status);

      const { agent, csrf } = await getAgentWithCsrf(instance.app);
      await loginAdminViaOtp(agent, csrf, spyTransport.sent);

      const procRes = await agent
        .post('/api/admin/procurement')
        .set('x-csrf-token', csrf)
        .send({
          productId: 'badam',
          purchaseQuantity: 4,
          weightValue: 4,
          weightUnit: 'kg',
          purchaseCost: 750,
          shippingCharges: 180,
          status: 'ORDERED',
        });
      expect(procRes.status).toBe(201);
      const procId = procRes.body.procurement.id;

      const trRes = await agent
        .put(`/api/admin/procurement/${procId}/tracking`)
        .set('x-csrf-token', csrf)
        .send({
          courierPartner: 'Delhivery',
          trackingNumber: '1490823419283',
          currentStatus: 'dispatched',
          currentLocation: 'Jammu Dispatch Hub',
        });
      expect(trRes.status).toBe(200);
      expect(trRes.body.tracking.trackingUrl).toBe(
        'https://www.delhivery.com/track-v2/package/1490823419283'
      );

      const listRes = await agent.get('/api/admin/procurement');
      expect(listRes.status).toBe(200);
      const record = listRes.body.procurements.find((r: any) => r.id === procId);
      expect(record.tracking.courierPartner).toBe('Delhivery');
      expect(record.tracking.trackingNumber).toBe('1490823419283');
    });
  });
});
