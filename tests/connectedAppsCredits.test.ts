import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppInstance } from '../server/app.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';
import type { CanvaFetch } from '../server/services/canvaService.ts';
import type { MediaStorageService } from '../server/services/cloudinaryService.ts';
import type { EmailTransport, OutboundEmailPayload } from '../server/services/emailProvider.ts';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function createSpyMediaStorage(): MediaStorageService {
  let uploadCount = 0;
  return {
    isConfigured: () => true,
    async verifyConnection() {
      return {
        ok: true,
        configured: true,
        latencyMs: 12,
        detail: 'Cloudinary Admin ping OK',
      };
    },
    async getUsageMetrics() {
      return {
        ok: true,
        configured: true,
        cloudName: 'asulesh-test-cloud',
        plan: 'Plus',
        lastUpdated: '2026-12-12',
        creditsUsed: 4.5,
        creditsLimit: 25,
        creditsUsedPercent: 18,
        storageBytes: 150 * 1024 * 1024,
        storageCreditsUsage: 1.5,
        bandwidthBytes: 600 * 1024 * 1024,
        bandwidthCreditsUsage: 2.0,
        transformationsCount: 1250,
        transformationsCreditsUsage: 1.0,
        requests: 4200,
        resources: 310,
      };
    },
    async uploadBuffer(params) {
      uploadCount += 1;
      return {
        url: `https://res.cloudinary.com/asulesh-test-cloud/image/upload/v${uploadCount}/${params.folder}/saved_${uploadCount}.png`,
        publicId: `${params.folder}/saved_${uploadCount}`,
        format: 'png',
        bytes: params.buffer.length,
      };
    },
  };
}

function createSpyBrevoTransport(): EmailTransport & { sent: OutboundEmailPayload[] } {
  const sent: OutboundEmailPayload[] = [];
  return {
    sent,
    async send(payload) {
      sent.push(payload);
      return { provider: 'brevo', messageId: `<brevo-test-${sent.length}@asuleshseth.com>` };
    },
    getSummary() {
      return {
        provider: 'brevo',
        mode: 'brevo-rest-api',
        configured: true,
        fromEmail: 'admin.sethandsonsdryfruits@gmail.com',
        hostHint: 'api.brevo.com',
        trackingEnabled: true,
      };
    },
  };
}

function createSpyConnectedFetch(opts?: { simulateCanva402?: boolean }): CanvaFetch {
  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method || 'GET').toUpperCase();

    if (url.endsWith('/oauth/token')) {
      return new Response(
        JSON.stringify({
          access_token: 'canva_access_tok_live',
          refresh_token: 'canva_refresh_tok_live',
          expires_in: 14400,
          scope: 'asset:read asset:write',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/users/me')) {
      return new Response(
        JSON.stringify({
          team_user: {
            user_id: 'u_canva_9988',
            team_id: 't_royal_harvest',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/users/me/capabilities')) {
      return new Response(
        JSON.stringify({
          capabilities: ['asset_upload', 'image_generation'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/asset-uploads') && method === 'POST') {
      return new Response(
        JSON.stringify({ job: { id: 'job_asset_conn', status: 'success', asset: { id: 'MAAE_CONN_SRC' } } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/image-generations') && method === 'POST') {
      if (opts?.simulateCanva402) {
        return new Response(
          JSON.stringify({
            code: 'credit_quota_exceeded',
            message: 'Monthly Canva AI generation credit quota exceeded.',
          }),
          { status: 402, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          job: {
            id: 'job_gen_conn',
            status: 'success',
            result: {
              image: {
                url: 'https://streaming.canva.com/gen-output/conn_test_2k.png',
                width: 2048,
                height: 2048,
                asset: { id: 'MAAE_CONN_GEN', type: 'image' },
              },
            },
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url === 'https://streaming.canva.com/gen-output/conn_test_2k.png') {
      return new Response(TINY_PNG, {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    }

    if (url === 'https://api.brevo.com/v3/account') {
      return new Response(
        JSON.stringify({
          email: 'ops@sethandsonsdryfruits.com',
          companyName: 'Seth And Sons DryFruits',
          plan: [
            {
              type: 'free',
              creditsType: 'sendLimit',
              credits: 287,
              endDate: '2026-12-31T23:59:59.000Z',
            },
            {
              type: 'sms',
              creditsType: 'credits',
              credits: 45,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ error: 'Unexpected URL', url }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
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

async function getCsrf(app: AppInstance['app']) {
  const agent = request.agent(app);
  const res = await agent.get('/api/auth/me').set('x-portal-scope', 'admin');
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
    .set('x-portal-scope', 'admin')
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
    .set('x-portal-scope', 'admin')
    .send({ email, otp, rememberMe: true });
}

describe('Admin Connected Apps & Credits Dashboard API', () => {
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

  it('enforces settings RBAC and aggregates live Cloudinary, Brevo, Google OAuth, MongoDB, Queue & Clarity credits', async () => {
    const spyTransport = createSpyBrevoTransport();
    const sharedFetch = createSpyConnectedFetch();

    instance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}rh_conn_apps_${dbCounter}`,
        nodeEnv: 'test',
        isProduction: false,
        emailProvider: 'brevo',
        brevoApiKey: 'xkeysib-test-brevo-key',
        googleClientId: 'google-client-123456.apps.googleusercontent.com',
        googleClientSecret: 'google-secret-xyz',
        canvaClientId: 'OC-AaJp-test',
        canvaClientSecret: 'canva-secret-test',
        canvaRedirectUri: 'http://127.0.0.1:8000/api/admin/canva/callback',
      },
      emailTransport: spyTransport,
      mediaStorage: createSpyMediaStorage(),
      canvaFetch: sharedFetch,
      connectedAppsFetch: sharedFetch,
      startQueueWorker: false,
    });

    // Unauthenticated rejected
    const unauthRes = await request(instance.app).get('/api/admin/connected-apps');
    expect(unauthRes.status).toBe(401);

    const { agent, csrf } = await getCsrf(instance.app);
    await loginAdminViaOtp(agent, csrf, spyTransport.sent);

    // Seed a Google-linked customer
    await instance.db.models.Customer.updateOne(
      { email: 'aseth9588@gmail.com' },
      { $set: { googleId: 'google_sub_101' } }
    );

    const reportRes = await agent.get('/api/admin/connected-apps').set('x-portal-scope', 'admin');
    expect(reportRes.status).toBe(200);
    expect(reportRes.body.summary.totalApps).toBe(7);

    const byId = new Map<string, any>(reportRes.body.apps.map((a: any) => [a.id, a]));

    // Cloudinary live credits
    const cloud = byId.get('cloudinary');
    expect(cloud.connected).toBe(true);
    expect(cloud.planName).toBe('Plus');
    expect(cloud.credits.used).toBe(4.5);
    expect(cloud.credits.limit).toBe(25);
    expect(cloud.credits.remaining).toBe(20.5);
    expect(cloud.credits.usedPercent).toBe(18);

    // Brevo live credits
    const email = byId.get('email');
    expect(email.connected).toBe(true);
    expect(email.credits.supportsLiveApi).toBe(true);
    expect(email.credits.remaining).toBe(287);
    expect(email.highlights.some((h: string) => h.includes('SMS Credits: 45'))).toBe(true);

    // Google OAuth
    const google = byId.get('google_oauth');
    expect(google.configured).toBe(true);
    expect(google.credits.used).toBeGreaterThanOrEqual(1);

    // Canva awaiting OAuth link initially
    const canva = byId.get('canva');
    expect(canva.configured).toBe(true);
    expect(canva.connected).toBe(false);
    expect(canva.status).toBe('configured_unlinked');
  }, 20_000);

  it('tracks live Canva AI generations, storefront saves, monthly credit budget, and 402 quota alerts', async () => {
    const spyTransport = createSpyBrevoTransport();
    const okFetch = createSpyConnectedFetch({ simulateCanva402: false });

    instance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}rh_conn_canva_${dbCounter}`,
        nodeEnv: 'test',
        isProduction: false,
        adminUrl: 'http://localhost:8000',
        canvaClientId: 'OC-AaJp-test',
        canvaClientSecret: 'canva-secret-test',
        canvaRedirectUri: 'http://127.0.0.1:8000/api/admin/canva/callback',
      },
      emailTransport: spyTransport,
      mediaStorage: createSpyMediaStorage(),
      canvaFetch: okFetch,
      connectedAppsFetch: okFetch,
      startQueueWorker: false,
    });

    const { agent, csrf } = await getCsrf(instance.app);
    await loginAdminViaOtp(agent, csrf, spyTransport.sent);

    // Complete Canva PKCE OAuth with returnPath /admin/connected-apps
    const connectRes = await agent
      .post('/api/admin/canva/connect-url')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({ returnOrigin: 'http://localhost:8000', returnPath: '/admin/connected-apps' });
    expect(connectRes.status).toBe(200);

    const callbackRes = await request(instance.app).get(
      `/api/admin/canva/callback?code=code_123&state=${encodeURIComponent(connectRes.body.state)}`
    );
    expect(callbackRes.status).toBe(302);
    expect(callbackRes.headers.location).toBe('http://localhost:8000/admin/connected-apps?canva=connected');

    // Run 1 Canva AI generation + save to product
    const prodListRes = await agent.get('/api/admin/erp/products').set('x-portal-scope', 'admin');
    const targetProd = prodListRes.body.products[0];

    const genRes = await agent
      .post('/api/admin/canva/redesign')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .attach('image', TINY_PNG, 'walnuts.png')
      .field('prompt', 'Warm luxury brass bowl backdrop')
      .field('aspectRatio', 'square');
    expect(genRes.status).toBe(200);

    const saveRes = await agent
      .post(`/api/admin/erp/products/${targetProd.id}/canva-save`)
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({ canvaImageUrl: genRes.body.canvaImageUrl });
    expect(saveRes.status).toBe(200);

    // Set Canva monthly credit allowance to 50
    const budgetRes = await agent
      .post('/api/admin/connected-apps/canva-budget')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({ monthlyBudgetLimit: 50 });
    expect(budgetRes.status).toBe(200);

    const canvaCard = budgetRes.body.report.apps.find((a: any) => a.id === 'canva');
    expect(canvaCard.connected).toBe(true);
    expect(canvaCard.status).toBe('connected');
    expect(canvaCard.credits.used).toBe(1);
    expect(canvaCard.credits.limit).toBe(50);
    expect(canvaCard.credits.remaining).toBe(49);
    expect(canvaCard.highlights.some((h: string) => h.includes('u_canva_9988'))).toBe(true);
    expect(budgetRes.body.report.canvaMeta.userId).toBe('u_canva_9988');
    expect(budgetRes.body.report.canvaMeta.capabilities).toEqual([
      'asset_upload',
      'image_generation',
    ]);

    // Verify 402 quota exceeded from Canva automatically flips Connected Apps alert status
    const quotaFetch = createSpyConnectedFetch({ simulateCanva402: true });
    const quotaInstance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}rh_conn_canva_quota_${dbCounter}`,
        nodeEnv: 'test',
        isProduction: false,
        canvaClientId: 'OC-AaJp-test',
        canvaClientSecret: 'canva-secret-test',
        canvaRedirectUri: 'http://127.0.0.1:8000/api/admin/canva/callback',
      },
      emailTransport: spyTransport,
      mediaStorage: createSpyMediaStorage(),
      canvaFetch: quotaFetch,
      connectedAppsFetch: quotaFetch,
      startQueueWorker: false,
    });

    try {
      const qCsrf = await getCsrf(quotaInstance.app);
      await loginAdminViaOtp(qCsrf.agent, qCsrf.csrf, spyTransport.sent);
      const qConnect = await qCsrf.agent
        .post('/api/admin/canva/connect-url')
        .set('x-csrf-token', qCsrf.csrf)
        .set('x-portal-scope', 'admin')
        .send({});
      await request(quotaInstance.app).get(
        `/api/admin/canva/callback?code=code_q&state=${encodeURIComponent(qConnect.body.state)}`
      );

      const errGen = await qCsrf.agent
        .post('/api/admin/canva/redesign')
        .set('x-csrf-token', qCsrf.csrf)
        .set('x-portal-scope', 'admin')
        .attach('image', TINY_PNG, 'walnuts.png')
        .field('prompt', 'Luxury studio bowl')
        .field('aspectRatio', 'square');
      expect(errGen.status).toBe(402);

      const quotaReportRes = await qCsrf.agent
        .get('/api/admin/connected-apps')
        .set('x-portal-scope', 'admin');
      expect(quotaReportRes.status).toBe(200);
      const quotaCanva = quotaReportRes.body.apps.find((a: any) => a.id === 'canva');
      expect(quotaCanva.status).toBe('quota_alert');
      expect(quotaReportRes.body.canvaMeta.quotaStatus).toBe('quota_exceeded');
    } finally {
      await quotaInstance.close();
    }
  }, 30_000);
});
