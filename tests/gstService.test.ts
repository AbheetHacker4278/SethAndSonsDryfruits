import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppInstance } from '../server/app.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';
import { type EmailTransport, type OutboundEmailPayload } from '../server/services/emailProvider.ts';
import { GstServiceError, syncSupplierGstFromJamku } from '../server/services/gstService.ts';
import { computeGstinChecksumChar, validateGstin } from '../shared/gstin.ts';

function createSpyTransport(): EmailTransport & { sent: OutboundEmailPayload[] } {
  const sent: OutboundEmailPayload[] = [];
  return {
    sent,
    async send(payload) {
      sent.push(payload);
      return { provider: 'spy-smtp', messageId: `<msg-${sent.length}@test.sethandsons.com>` };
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

describe('Supplier GST API v2 Integration & Validation', () => {
  it('validates GSTIN format, state code decoding, PAN extraction, and Mod-36 checksum', () => {
    const validRes = validateGstin('01acmpd4212h1za');
    expect(validRes.valid).toBe(true);
    expect(validRes.gstin).toBe('01ACMPD4212H1ZA');
    expect(validRes.stateCode).toBe('01');
    expect(validRes.stateName).toBe('Jammu & Kashmir');
    expect(validRes.pan).toBe('ACMPD4212H');

    const checkChar = computeGstinChecksumChar('01ACMPD4212H1Z');
    expect(checkChar).toBe('A');

    const badChecksum = validateGstin('01ACMPD4212H1ZB');
    expect(badChecksum.valid).toBe(false);
    expect(badChecksum.reason).toBe('checksum');

    const badLength = validateGstin('01ACMPD');
    expect(badLength.valid).toBe(false);
    expect(badLength.reason).toBe('length');
  });

  it('rejects unconfigured RapidAPI key with 503 GST_API_KEY_MISSING and invalid GSTIN with 400', async () => {
    await expect(
      syncSupplierGstFromJamku('BADGST', {
        gstRapidApiKey: 'key',
        gstRapidApiHost: 'gst-return-status.p.rapidapi.com',
        gstApiBaseUrl: 'https://gst-return-status.p.rapidapi.com',
      })
    ).rejects.toMatchObject<Partial<GstServiceError>>({
      statusCode: 400,
    });

    await expect(
      syncSupplierGstFromJamku('01ACMPD4212H1ZA', {
        gstRapidApiKey: '',
        gstRapidApiHost: 'gst-return-status.p.rapidapi.com',
        gstApiBaseUrl: 'https://gst-return-status.p.rapidapi.com',
      })
    ).rejects.toMatchObject<Partial<GstServiceError>>({
      statusCode: 503,
      code: 'GST_API_KEY_MISSING',
    });
  });

  it('paces profile and returns sequentially, auto-retries transient 429, and maps 403/429 RapidAPI responses', async () => {
    const cfg = {
      gstRapidApiKey: 'test-key-only',
      gstRapidApiHost: 'gst-return-status.p.rapidapi.com',
      gstApiBaseUrl: 'https://gst-return-status.p.rapidapi.com',
    };

    let activeCalls = 0;
    let maxConcurrent = 0;
    let profileAttempts = 0;

    const retryRecoverFetch: typeof fetch = async (input) => {
      activeCalls += 1;
      maxConcurrent = Math.max(maxConcurrent, activeCalls);
      const url = String(input);
      try {
        if (url.includes('/api/v2/profile/')) {
          profileAttempts += 1;
          if (profileAttempts === 1) {
            return new Response(JSON.stringify({ message: 'Too many requests' }), {
              status: 429,
              headers: { 'Content-Type': 'application/json', 'Retry-After': '1' },
            });
          }
          return new Response(
            JSON.stringify({
              success: true,
              data: { gstin: '01ACMPD4212H1ZA', legalName: 'Shree Ram Dry Fruits', registrationStatus: 'Active' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            success: true,
            data: { returns: [{ returnType: 'GSTR3B', taxPeriod: '112026', status: 'Filed' }] },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      } finally {
        activeCalls -= 1;
      }
    };

    const recovered = await syncSupplierGstFromJamku('01ACMPD4212H1ZA', cfg, {
      fetchImpl: retryRecoverFetch,
      sequentialDelayMs: 25,
    });
    expect(maxConcurrent).toBe(1);
    expect(profileAttempts).toBe(2);
    expect(recovered.profileResult?.ok).toBe(true);
    expect(recovered.returnsResult?.ok).toBe(true);

    const persistent429Fetch: typeof fetch = async () =>
      new Response(JSON.stringify({ message: 'Too many requests' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '12' },
      });

    const rateLimitedRes = await syncSupplierGstFromJamku('01ACMPD4212H1ZA', cfg, {
      fetchImpl: persistent429Fetch,
      sequentialDelayMs: 10,
    });
    expect(rateLimitedRes.profileResult?.ok).toBe(false);
    expect(rateLimitedRes.profileResult?.errorCode).toBe('RATE_LIMITED');
    expect(rateLimitedRes.profileResult?.retryAfterSeconds).toBe(12);
    expect(rateLimitedRes.profileResult?.message).toContain('rate limit reached');

    const unsubscribedFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ message: 'You are not subscribed to this API.' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });

    await expect(
      syncSupplierGstFromJamku('01ACMPD4212H1ZA', cfg, {
        fetchImpl: unsubscribedFetch,
        sequentialDelayMs: 10,
      })
    ).rejects.toMatchObject<Partial<GstServiceError>>({
      statusCode: 403,
      code: 'RAPIDAPI_NOT_SUBSCRIBED',
    });

    // When /profile returns 202 DATA_NOT_READY, skip redundant /returns call
    let pendingCalls = 0;
    const pendingFetch: typeof fetch = async () => {
      pendingCalls += 1;
      return new Response(
        JSON.stringify({
          success: false,
          data: null,
          message: 'Data is not ready yet.',
          error: { code: 'DATA_NOT_READY', details: { retryAfterSeconds: 10, reason: 'active' } },
        }),
        {
          status: 202,
          headers: { 'Content-Type': 'application/json', 'Retry-After': '10' },
        }
      );
    };

    const pendingRes = await syncSupplierGstFromJamku('10NLMPS0274J1ZP', cfg, {
      fetchImpl: pendingFetch,
      sequentialDelayMs: 10,
    });
    expect(pendingCalls).toBe(1);
    expect(pendingRes.profileResult?.pending).toBe(true);
    expect(pendingRes.returnsResult).toBeNull();
    expect(pendingRes.profileResult?.retryAfterSeconds).toBe(10);
    expect(pendingRes.profileResult?.message).toContain('No daily quota was deducted');
  });

  describe('Admin Supplier GST routes & RBAC', () => {
    let mongod: MongoMemoryServer;
    let instance: AppInstance;
    let spyTransport: ReturnType<typeof createSpyTransport>;

    beforeAll(async () => {
      clearRateLimitStore();
      mongod = await MongoMemoryServer.create({
        instance: { dbName: `seth_supplier_gst_${Date.now()}` },
      });
      spyTransport = createSpyTransport();
      instance = await createApp({
        config: {
          mongodbUri: mongod.getUri(),
          nodeEnv: 'test',
          isProduction: true,
          cookieSecret: 'test-cookie-secret-supplier-gst-32ch',
          adminSeedEmail: 'aseth9588@gmail.com',
          adminSeedPassword: 'RoyalAdmin@2026!',
          gstRapidApiKey: '',
        },
        emailTransport: spyTransport,
        startQueueWorker: false,
      });
    }, 90_000);

    afterAll(async () => {
      if (instance) await instance.close();
      if (mongod) await mongod.stop();
    });

    it('enforces admin RBAC, enriches supplier records with offline PAN/state validation, and guards gst-sync when key is unset', async () => {
      const anonRes = await request(instance.app).get('/api/admin/suppliers/gst-config');
      expect(anonRes.status).toBe(401);

      const agent = request.agent(instance.app);
      const initRes = await agent.get('/api/auth/me');
      const csrf = extractCookieValue(initRes.headers['set-cookie'], 'as_csrf');

      const otpReq = await agent
        .post('/api/auth/admin-otp/request')
        .set('X-CSRF-Token', csrf)
        .send({ email: 'aseth9588@gmail.com' });
      expect(otpReq.status).toBe(200);
      const otpMail = [...spyTransport.sent]
        .reverse()
        .find(m => m.to === 'aseth9588@gmail.com' && m.subject.includes('Admin Portal Login OTP'));
      const otpCode = otpMail!.text.match(/\b(\d{6})\b/)?.[1];

      const loginRes = await agent
        .post('/api/auth/admin-otp/verify')
        .set('X-CSRF-Token', csrf)
        .send({ email: 'aseth9588@gmail.com', otp: otpCode, rememberMe: true });
      expect(loginRes.status).toBe(200);
      const adminCsrf = extractCookieValue(loginRes.headers['set-cookie'], 'as_csrf') || csrf;

      const cfgRes = await agent.get('/api/admin/suppliers/gst-config');
      expect(cfgRes.status).toBe(200);
      expect(cfgRes.body.configured).toBe(false);
      expect(cfgRes.body.docsUrl).toBe('https://gst.jamku.app/apidocs');

      // Create supplier with real valid GSTIN checksum
      const createRes = await agent
        .post('/api/admin/suppliers')
        .set('X-CSRF-Token', adminCsrf)
        .send({
          supplierName: 'Shree Ram Dry Fruits',
          businessName: 'DryFruits',
          contactPerson: 'Rajesh Diwan',
          phone: '9419117980',
          gstin: '01ACMPD4212H1ZA',
          paymentTerms: 'Immediate on Same Day',
        });
      expect(createRes.status).toBe(201);

      const listRes = await agent.get('/api/admin/suppliers');
      expect(listRes.status).toBe(200);
      const sup = listRes.body.suppliers.find((s: any) => s.id === createRes.body.id);
      expect(sup).toBeDefined();
      expect(sup.gstStateCode).toBe('01');
      expect(sup.gstStateName).toBe('Jammu & Kashmir');
      expect(sup.gstPan).toBe('ACMPD4212H');
      expect(sup.gstChecksumValid).toBe(true);

      // Sync fails cleanly with 503 GST_API_KEY_MISSING when RAPIDAPI_GST_KEY is unset
      const syncRes = await agent
        .post(`/api/admin/suppliers/${sup.id}/gst-sync`)
        .set('X-CSRF-Token', adminCsrf)
        .send({});
      expect(syncRes.status).toBe(503);
      expect(syncRes.body.code).toBe('GST_API_KEY_MISSING');
    });
  });
});
