import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppInstance } from '../server/app.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';
import { isAllowedCanvaDownloadUrl, type CanvaFetch } from '../server/services/canvaService.ts';
import { type MediaStorageService } from '../server/services/cloudinaryService.ts';
import { type EmailTransport, type OutboundEmailPayload } from '../server/services/emailProvider.ts';

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

function createSpyMediaStorage(): MediaStorageService {
  let uploadCount = 0;
  return {
    isConfigured: () => true,
    async uploadBuffer(params) {
      uploadCount += 1;
      return {
        url: `https://res.cloudinary.com/asulesh-test/image/upload/v${uploadCount}/${params.folder}/canva_saved_${uploadCount}.png`,
        publicId: `${params.folder}/canva_saved_${uploadCount}`,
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
      return { provider: 'smtp', messageId: `<canva-test-${sent.length}@asuleshseth.com>` };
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

function createSpyCanvaFetch(): {
  fetchImpl: CanvaFetch;
  calls: Array<{ url: string; method: string; body?: any }>;
} {
  const calls: Array<{ url: string; method: string; body?: any }> = [];
  let tokenCallCount = 0;
  let assetPollCount = 0;
  let genPollCount = 0;

  const fetchImpl: CanvaFetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method || 'GET').toUpperCase();
    let parsedBody: any = undefined;
    if (typeof init?.body === 'string') {
      try {
        parsedBody = JSON.parse(init.body);
      } catch {
        parsedBody = init.body;
      }
    }
    calls.push({ url, method, body: parsedBody });

    if (url.endsWith('/oauth/token')) {
      tokenCallCount += 1;
      return new Response(
        JSON.stringify({
          access_token: `canva_access_tok_${tokenCallCount}`,
          refresh_token: `canva_refresh_tok_${tokenCallCount}`,
          expires_in: 14400,
          scope: 'asset:read asset:write',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/asset-uploads') && method === 'POST') {
      return new Response(
        JSON.stringify({ job: { id: 'job_asset_1', status: 'in_progress' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/asset-uploads/job_asset_1') && method === 'GET') {
      assetPollCount += 1;
      return new Response(
        JSON.stringify({
          job:
            assetPollCount >= 1
              ? { id: 'job_asset_1', status: 'success', asset: { id: 'MAAE_SRC_ASSET_99' } }
              : { id: 'job_asset_1', status: 'in_progress' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.endsWith('/image-generations') && method === 'POST') {
      return new Response(
        JSON.stringify({ job: { id: 'job_gen_42', status: 'in_progress' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('/image-generations/job_gen_42') && method === 'GET') {
      genPollCount += 1;
      return new Response(
        JSON.stringify({
          job:
            genPollCount >= 1
              ? {
                  id: 'job_gen_42',
                  status: 'success',
                  result: {
                    image: {
                      url: 'https://streaming.canva.com/gen-output/redesigned_makhana_2k.png',
                      width: 2048,
                      height: 2048,
                      asset: { id: 'MAAE_NEW_GEN_777', type: 'image' },
                    },
                  },
                }
              : { id: 'job_gen_42', status: 'in_progress' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url === 'https://streaming.canva.com/gen-output/redesigned_makhana_2k.png') {
      return new Response(TINY_PNG, {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    }

    return new Response(JSON.stringify({ error: 'Not mocked', url }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  return { fetchImpl, calls };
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

describe('Admin Products Canva Connect Integration — OAuth PKCE, Redesign & Save to Storefront', () => {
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

  it('reports unconfigured Canva status cleanly and enforces Admin products RBAC', async () => {
    const spyTransport = createSpyTransport();
    instance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}rh_canva_unconf_${dbCounter}`,
        nodeEnv: 'test',
        isProduction: false,
        canvaClientId: '',
        canvaClientSecret: '',
      },
      emailTransport: spyTransport,
      mediaStorage: createSpyMediaStorage(),
      startQueueWorker: false,
    });

    const unauthRes = await request(instance.app).get('/api/admin/canva/status');
    expect(unauthRes.status).toBe(401);

    const { agent, csrf } = await getCsrf(instance.app);
    await loginAdminViaOtp(agent, csrf, spyTransport.sent);

    const statusRes = await agent.get('/api/admin/canva/status').set('x-portal-scope', 'admin');
    expect(statusRes.status).toBe(200);
    expect(statusRes.body.configured).toBe(false);
    expect(statusRes.body.connected).toBe(false);
    expect(statusRes.body.requiredEnvVars).toEqual([
      'CANVA_CLIENT_ID',
      'CANVA_CLIENT_SECRET',
      'CANVA_REDIRECT_URI',
    ]);

    const connectAttempt = await agent
      .post('/api/admin/canva/connect-url')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({});
    expect(connectAttempt.status).toBe(503);
    expect(connectAttempt.body.code).toBe('CANVA_NOT_CONFIGURED');
  });

  it('completes Canva PKCE OAuth, redesigns existing product photo with prompt, saves to Cloudinary & reflects on storefront /api/products', async () => {
    const spyTransport = createSpyTransport();
    const { fetchImpl, calls } = createSpyCanvaFetch();

    instance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}rh_canva_flow_${dbCounter}`,
        nodeEnv: 'test',
        isProduction: false,
        adminUrl: 'http://localhost:8000',
        canvaClientId: 'canva_client_id_test',
        canvaClientSecret: 'canva_client_secret_test',
        canvaRedirectUri: 'http://127.0.0.1:8000/api/admin/canva/callback',
      },
      emailTransport: spyTransport,
      mediaStorage: createSpyMediaStorage(),
      canvaFetch: fetchImpl,
      startQueueWorker: false,
    });

    const { agent, csrf } = await getCsrf(instance.app);
    await loginAdminViaOtp(agent, csrf, spyTransport.sent);

    // Pick a real seeded product
    const prodListRes = await agent.get('/api/admin/erp/products').set('x-portal-scope', 'admin');
    expect(prodListRes.status).toBe(200);
    const targetProd = prodListRes.body.products[0];
    expect(targetProd).toBeTruthy();

    // Update targetProd image to a deterministic in-memory PNG data URI or public asset
    const localAssetUrl = '/assets/hero-kashmir-mountain.jpg';
    await instance.db.models.Product.updateOne(
      { id: targetProd.id },
      { $set: { image: localAssetUrl } }
    );

    // 1. Initiate OAuth PKCE
    const connectRes = await agent
      .post('/api/admin/canva/connect-url')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({ returnOrigin: 'http://localhost:8000' });
    expect(connectRes.status).toBe(200);
    expect(connectRes.body.authorizeUrl).toContain('https://www.canva.com/api/oauth/authorize');
    expect(connectRes.body.authorizeUrl).toContain('code_challenge=');
    expect(connectRes.body.state).toBeTruthy();

    // 2. Simulate loopback 127.0.0.1 callback (separate unauthenticated browser redirect request without localhost cookie!)
    const callbackRes = await request(instance.app).get(
      `/api/admin/canva/callback?code=auth_code_xyz&state=${encodeURIComponent(connectRes.body.state)}`
    );
    expect(callbackRes.status).toBe(302);
    expect(callbackRes.headers.location).toBe('http://localhost:8000/products?canva=connected');

    // Confirm encrypted token stored & status is now connected
    const statusAfterRes = await agent.get('/api/admin/canva/status').set('x-portal-scope', 'admin');
    expect(statusAfterRes.status).toBe(200);
    expect(statusAfterRes.body.connected).toBe(true);

    const storedSetting = await instance.db.models.SiteSetting.findOne({ key: 'canva_oauth_token' }).lean();
    expect(JSON.stringify(storedSetting)).not.toContain('canva_access_tok_1'); // Encrypted at rest

    // 3. Redesign existing product image with custom prompt
    const prompt = 'Place makhana inside hammered brass bowl on warm ivory travertine stone, morning sunbeams';
    const redesignRes = await agent
      .post('/api/admin/canva/redesign')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .field('productId', targetProd.id)
      .field('prompt', prompt)
      .field('aspectRatio', 'square');

    expect(redesignRes.status).toBe(200);
    expect(redesignRes.body.canvaImageUrl).toBe(
      'https://streaming.canva.com/gen-output/redesigned_makhana_2k.png'
    );
    expect(redesignRes.body.previewDataUrl).toMatch(/^data:image\/png;base64,/);
    expect(redesignRes.body.sourceAssetId).toBe('MAAE_SRC_ASSET_99');
    expect(redesignRes.body.canvaAssetId).toBe('MAAE_NEW_GEN_777');

    // Verify exact craft_v1_2k payload was sent to Canva Connect API
    const genCall = calls.find(c => c.url.endsWith('/image-generations') && c.method === 'POST');
    expect(genCall?.body).toMatchObject({
      prompt,
      model: 'craft_v1_2k',
      aspect_ratio: 'square',
      images: [{ type: 'asset', asset_id: 'MAAE_SRC_ASSET_99' }],
      asset_upload: { type: 'upload' },
    });

    // 4. Also test uploading a custom base photo via multipart upload
    const customRedesignRes = await agent
      .post('/api/admin/canva/redesign')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .attach('image', TINY_PNG, 'custom_makhana.png')
      .field('prompt', 'Luxury dark walnut backdrop studio shot')
      .field('aspectRatio', 'landscape');
    expect(customRedesignRes.status).toBe(200);
    expect(customRedesignRes.body.aspectRatio).toBe('landscape');

    // 5. Save & publish generated Canva image permanently to Product + Storefront
    const saveRes = await agent
      .post(`/api/admin/erp/products/${encodeURIComponent(targetProd.id)}/canva-save`)
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({
        imageDataUrl: redesignRes.body.previewDataUrl,
        canvaImageUrl: redesignRes.body.canvaImageUrl,
        prompt,
        canvaAssetId: redesignRes.body.canvaAssetId,
      });

    expect(saveRes.status).toBe(200);
    expect(saveRes.body.imageUrl).toContain('https://res.cloudinary.com/asulesh-test/image/upload/');
    expect(saveRes.body.product.image).toBe(saveRes.body.imageUrl);

    // 6. Verify users immediately see the new Product image from public storefront endpoint
    const publicRes = await request(instance.app).get('/api/products');
    expect(publicRes.status).toBe(200);
    const updatedPublic = (publicRes.body.products || []).find((p: any) => p.id === targetProd.id);
    expect(updatedPublic).toBeTruthy();
    expect(updatedPublic.image).toBe(saveRes.body.imageUrl);
  });

  it('blocks SSRF / non-Canva download URLs cleanly and wires CanvaRedesignModal into AdminProducts.tsx', () => {
    expect(isAllowedCanvaDownloadUrl('https://streaming.canva.com/output/test.png')).toBe(true);
    expect(isAllowedCanvaDownloadUrl('https://media.canva-static.com/test.jpg')).toBe(true);
    expect(isAllowedCanvaDownloadUrl('http://127.0.0.1:8001/secret')).toBe(false);
    expect(isAllowedCanvaDownloadUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isAllowedCanvaDownloadUrl('https://evil.example.com/canva.png')).toBe(false);

    const adminProductsSrc = readFileSync(
      resolve(process.cwd(), 'src/pages/admin/AdminProducts.tsx'),
      'utf8'
    );
    const modalSrc = readFileSync(
      resolve(process.cwd(), 'src/components/admin/CanvaRedesignModal.tsx'),
      'utf8'
    );
    expect(adminProductsSrc).toContain('CanvaRedesignModal');
    expect(adminProductsSrc).toContain('Redesign with Canva');
    expect(adminProductsSrc).toContain('Redesign Image with Canva');
    expect(modalSrc).toContain('/api/admin/canva/redesign');
    expect(modalSrc).toContain('/canva-save');
    expect(modalSrc).toContain('Save & Display to Users');
  });

  it('automatically retries transient Canva CDN timeout errors during image generation download', async () => {
    const spyTransport = createSpyTransport();
    const { fetchImpl: baseFetch } = createSpyCanvaFetch();
    let cdnAttempts = 0;

    const flakyCdnFetch: CanvaFetch = async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url === 'https://streaming.canva.com/gen-output/redesigned_makhana_2k.png') {
        cdnAttempts += 1;
        if (cdnAttempts === 1) {
          throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
        }
      }
      return baseFetch(input, init);
    };

    instance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}rh_canva_retry_${dbCounter}`,
        nodeEnv: 'test',
        isProduction: false,
        canvaClientId: 'canva_client_id_test',
        canvaClientSecret: 'canva_client_secret_test',
        canvaRedirectUri: 'http://127.0.0.1:8000/api/admin/canva/callback',
      },
      emailTransport: spyTransport,
      mediaStorage: createSpyMediaStorage(),
      canvaFetch: flakyCdnFetch,
      startQueueWorker: false,
    });

    const { agent, csrf } = await getCsrf(instance.app);
    await loginAdminViaOtp(agent, csrf, spyTransport.sent);

    const connectRes = await agent
      .post('/api/admin/canva/connect-url')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({});
    await request(instance.app).get(
      `/api/admin/canva/callback?code=code_retry&state=${encodeURIComponent(connectRes.body.state)}`
    );

    const res = await agent
      .post('/api/admin/canva/redesign')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .attach('image', TINY_PNG, 'source.png')
      .field('prompt', 'Luxury marble tabletop')
      .field('aspectRatio', 'square');

    expect(res.status).toBe(200);
    expect(cdnAttempts).toBe(2);
    expect(res.body.previewDataUrl).toMatch(/^data:image\/png;base64,/);
  }, 20_000);

  it('preserves Canva and Admin-updated seeded product images across full server restarts and seedDatabase redeploys', async () => {
    const persistentUri = `${mongod.getUri()}rh_canva_redeploy_${dbCounter}`;
    const spyTransport = createSpyTransport();
    const { fetchImpl } = createSpyCanvaFetch();

    // 1. Initial boot (seeds catalog including 'kaju')
    instance = await createApp({
      config: {
        mongodbUri: persistentUri,
        nodeEnv: 'test',
        isProduction: false,
        canvaClientId: 'canva_client_id_test',
        canvaClientSecret: 'canva_client_secret_test',
        canvaRedirectUri: 'http://127.0.0.1:8000/api/admin/canva/callback',
      },
      emailTransport: spyTransport,
      mediaStorage: createSpyMediaStorage(),
      canvaFetch: fetchImpl,
      startQueueWorker: false,
    });

    const { agent, csrf } = await getCsrf(instance.app);
    await loginAdminViaOtp(agent, csrf, spyTransport.sent);

    const saveRes = await agent
      .post('/api/admin/erp/products/kaju/canva-save')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({
        imageDataUrl: `data:image/png;base64,${TINY_PNG.toString('base64')}`,
        prompt: 'Redesigned saffron brass bowl cashew image',
        canvaAssetId: 'MAAE_REDEPLOY_TEST',
      });
    expect(saveRes.status).toBe(200);
    const savedCanvaUrl = saveRes.body.imageUrl;
    expect(savedCanvaUrl).toContain('https://res.cloudinary.com/asulesh-test/image/upload/');

    // Also update 'badam' directly via ERP product update
    const badamDoc = await instance.db.models.Product.findOne({ id: 'badam' }).lean();
    const customBadamUrl = 'https://res.cloudinary.com/asulesh-test/image/upload/v99/products/custom_badam.webp';
    await instance.db.models.Product.updateOne(
      { id: badamDoc!.id },
      { $set: { image: customBadamUrl, images: [customBadamUrl], gallery: [customBadamUrl] } }
    );

    // 2. Shut down and boot a fresh server instance against the exact same DB (simulates GitHub push + Render redeploy)
    await instance.close();
    instance = null;

    instance = await createApp({
      config: {
        mongodbUri: persistentUri,
        nodeEnv: 'test',
        isProduction: false,
        canvaClientId: 'canva_client_id_test',
        canvaClientSecret: 'canva_client_secret_test',
        canvaRedirectUri: 'http://127.0.0.1:8000/api/admin/canva/callback',
      },
      emailTransport: createSpyTransport(),
      mediaStorage: createSpyMediaStorage(),
      canvaFetch: fetchImpl,
      startQueueWorker: false,
    });

    // 3. Verify storefront API and DB still serve the Admin / Canva images instead of reverting to seed defaults
    const publicRes = await request(instance.app).get('/api/products');
    expect(publicRes.status).toBe(200);
    const kajuAfterDeploy = (publicRes.body.products || []).find((p: any) => p.id === 'kaju');
    const badamAfterDeploy = (publicRes.body.products || []).find((p: any) => p.id === 'badam');

    expect(kajuAfterDeploy).toBeDefined();
    expect(kajuAfterDeploy.image).toBe(savedCanvaUrl);
    expect(kajuAfterDeploy.gallery[0]).toBe(savedCanvaUrl);
    expect(badamAfterDeploy).toBeDefined();
    expect(badamAfterDeploy.image).toBe(customBadamUrl);
    expect(badamAfterDeploy.gallery[0]).toBe(customBadamUrl);
  }, 30_000);
});
