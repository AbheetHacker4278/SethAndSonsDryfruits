import crypto from 'node:crypto';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp, type AppInstance } from '../server/app.ts';
import { loadConfig } from '../server/config.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';
import { type MediaStorageService } from '../server/services/cloudinaryService.ts';
import {
  createEmailTransport,
  EmailDeliveryError,
  type EmailTransport,
  type OutboundEmailPayload,
} from '../server/services/emailProvider.ts';

function createSpyMediaStorage(): MediaStorageService {
  return {
    isConfigured: () => false,
    async uploadBuffer() {
      throw new Error('Unused in OTP delivery test');
    },
  };
}

function createSpyTransport(): EmailTransport & { sent: OutboundEmailPayload[] } {
  const sent: OutboundEmailPayload[] = [];
  return {
    sent,
    async send(payload) {
      sent.push(payload);
      return { provider: 'smtp', messageId: `<otp-test-${sent.length}@asuleshseth.com>` };
    },
    getSummary() {
      return {
        provider: 'smtp',
        mode: 'test-spy',
        configured: true,
        fromEmail: 'admin.sethandsonsdryfruits@gmail.com',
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

describe('Staff & Admin OTP Email Delivery Reliability', () => {
  let mongod: MongoMemoryServer;
  let dbCounter = 0;
  let instance: AppInstance | null = null;
  const originalFetch = globalThis.fetch;

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create();
  }, 60_000);

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
    clearRateLimitStore();
    if (instance) {
      await instance.close();
      instance = null;
    }
  });

  afterAll(async () => {
    await mongod?.stop();
  });

  it('auto-unblocks Brevo transactional blocklist on Staff OTP & retries cleanly until delivered', async () => {
    const blockedSet = new Set<string>(['staff.blocked@gmail.com']);
    const sentBodies: any[] = [];
    let attempt = 0;

    globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();

      if (url.includes('/v3/smtp/blockedContacts') && method === 'GET') {
        return new Response(
          JSON.stringify({
            contacts: [...blockedSet].map(email => ({
              email,
              reason: { code: 'unsubscribedViaEmail', message: 'Contact unsubscribed' },
            })),
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/v3/smtp/blockedContacts/') && method === 'DELETE') {
        const target = decodeURIComponent(url.split('/v3/smtp/blockedContacts/')[1].split('?')[0]);
        blockedSet.delete(target.toLowerCase());
        return new Response(null, { status: 204 });
      }

      if (url.endsWith('/v3/smtp/email') && method === 'POST') {
        attempt += 1;
        const parsed = JSON.parse(String(init?.body || '{}'));
        sentBodies.push(parsed);
        return new Response(
          JSON.stringify({ messageId: `<brevo-otp-${attempt}@smtp-relay.mailin.fr>` }),
          { status: 201, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (url.includes('/v3/smtp/statistics/events') && method === 'GET') {
        // First message reports async block (mid-flight); retry unblocks and second reports delivered
        if (url.includes('brevo-otp-1')) {
          return new Response(
            JSON.stringify({
              events: [{ event: 'blocked', reason: 'Blocked due to unsubscribedViaEmail' }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            events: [{ event: 'delivered', date: '2026-11-28T10:00:01.000Z' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const baseCfg = loadConfig();
    const transport = createEmailTransport(
      {
        ...baseCfg,
        emailProvider: 'brevo',
        brevoApiKey: 'xkeysib-test-key-000',
        smtpHost: 'smtp-relay.brevo.com',
        smtpPass: 'xkeysib-test-key-000',
        emailFrom: 'admin.sethandsonsdryfruits@gmail.com',
        emailFromName: 'Seth And Sons DryFruits',
      },
      createSpyMediaStorage()
    );

    const res = await transport.send({
      to: 'staff.blocked@gmail.com',
      recipientName: 'Arihant Seth',
      emailType: 'admin_login_otp',
      allowSecurityUnblock: true,
      subject: '123456 is your Seth And Sons DryFruits Admin Portal Login OTP',
      html: '<p>OTP: 123456</p>',
      text: 'OTP: 123456',
    });

    expect(blockedSet.has('staff.blocked@gmail.com')).toBe(false);
    expect(attempt).toBe(2);
    expect(res.provider).toBe('brevo');
    expect(res.delivered).toBe(true);
    expect(res.messageId).toBe('<brevo-otp-2@smtp-relay.mailin.fr>');
    expect(sentBodies[0].to[0]).toEqual({ email: 'staff.blocked@gmail.com', name: 'Arihant Seth' });
    expect(sentBodies[0].tags).toEqual(['admin_login_otp']);
    expect(sentBodies[0].headers['X-Entity-Ref-ID']).toBeTruthy();
    expect(sentBodies[1].headers['X-Entity-Ref-ID']).toBeTruthy();
    expect(sentBodies[1].headers['X-Entity-Ref-ID']).not.toBe(sentBodies[0].headers['X-Entity-Ref-ID']);
  });

  it('retries once if Brevo asynchronously emits a blocked event and surfaces failure in EmailLog & POST /admin-otp/request when permanently bounced', { timeout: 20_000 }, async () => {
    let fetchAttempt = 0;
    globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();

      if (url.includes('/v3/smtp/blockedContacts') && method === 'GET') {
        return new Response(JSON.stringify({ contacts: [] }), { status: 200 });
      }
      if (url.includes('/v3/smtp/blockedContacts/') && method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/v3/smtp/email') && method === 'POST') {
        fetchAttempt += 1;
        return new Response(
          JSON.stringify({ messageId: `<bounced-otp-${fetchAttempt}@smtp-relay.mailin.fr>` }),
          { status: 201 }
        );
      }
      if (url.includes('/v3/smtp/statistics/events') && method === 'GET') {
        return new Response(
          JSON.stringify({
            events: [{ event: 'hardBounces', reason: '550 5.1.1 Mailbox does not exist' }],
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const spy = createSpyTransport();
    const baseCfg = loadConfig();
    instance = await createApp({
      config: {
        ...baseCfg,
        mongodbUri: `${mongod.getUri()}otp_deliv_${++dbCounter}`,
        nodeEnv: 'test',
        isProduction: false,
        emailWebhookSecret: 'test-webhook-secret',
      },
      emailTransport: spy,
      mediaStorage: createSpyMediaStorage(),
      startQueueWorker: false,
    });

    // Provision a staff user using spy transport first
    const superAdmin = await getAgentWithCsrf(instance.app);
    const adminLogin = await loginAdminViaOtp(superAdmin.agent, superAdmin.csrf, spy.sent);
    expect(adminLogin.status).toBe(200);
    const adminCsrf = extractCookieValue(adminLogin.headers['set-cookie'], 'as_csrf') || superAdmin.csrf;

    const staffRes = await superAdmin.agent
      .post('/api/admin/staff')
      .set('x-csrf-token', adminCsrf)
      .send({
        name: 'Arihant Seth',
        email: 'seth95arihant@gmail.com',
        phone: '7622967931',
        adminRole: 'staff',
        permissions: ['dashboard', 'sales', 'expenses', 'reports', 'purchases'],
      });
    expect(staffRes.status).toBe(201);

    // Check admin_welcome & admin_login_otp formatting omits storefront preferences footer
    const welcomeMail = spy.sent.find(m => m.to === 'seth95arihant@gmail.com');
    expect(welcomeMail).toBeTruthy();
    expect(welcomeMail!.emailType).toBe('admin_welcome');
    expect(welcomeMail!.recipientName).toBe('Arihant Seth');
    expect(welcomeMail!.html).not.toContain('/account?tab=preferences');
    expect(welcomeMail!.headers?.['X-Entity-Ref-ID']).toBeTruthy();

    // Put staff email in local EmailSuppression (e.g., from legacy marketing bounce):
    // OTP & admin welcome MUST bypass customer marketing suppression!
    await instance.db.models.EmailSuppression.create({
      id: 'sup_test_staff',
      email: 'seth95arihant@gmail.com',
      reason: 'bounce',
      bounceCount: 1,
      details: 'Legacy promo bounce',
      suppressedAt: new Date().toISOString(),
    });

    const staffCsrf = await getAgentWithCsrf(instance.app);
    const otpReqSuccess = await staffCsrf.agent
      .post('/api/auth/admin-otp/request')
      .set('x-csrf-token', staffCsrf.csrf)
      .send({ email: 'seth95arihant@gmail.com' });
    expect(otpReqSuccess.status).toBe(200);

    const staffOtpMail = [...spy.sent]
      .reverse()
      .find(m => m.to === 'seth95arihant@gmail.com' && m.emailType === 'admin_login_otp');
    expect(staffOtpMail).toBeTruthy();
    expect(staffOtpMail!.html).not.toContain('/account?tab=preferences');
    expect(staffOtpMail!.headers?.['X-Entity-Ref-ID']).toBeTruthy();

    const otpCode = staffOtpMail!.text.match(/\b(\d{6})\b/)![1];
    const staffVerify = await staffCsrf.agent
      .post('/api/auth/admin-otp/verify')
      .set('x-csrf-token', staffCsrf.csrf)
      .send({ email: 'seth95arihant@gmail.com', otp: otpCode, rememberMe: true });
    expect(staffVerify.status).toBe(200);
    expect(staffVerify.body.user.email).toBe('seth95arihant@gmail.com');
    expect(staffVerify.body.user.adminRole).toBe('staff');

    // Now simulate a failing Brevo transport directly via createApp with real Brevo transport + mocked failing fetch
    await instance.close();
    const brevoFailingTransport = createEmailTransport(
      {
        ...baseCfg,
        emailProvider: 'brevo',
        brevoApiKey: 'xkeysib-test-fail-000',
        smtpHost: '',
        smtpUser: '',
        smtpPass: '',
      },
      createSpyMediaStorage()
    );
    instance = await createApp({
      config: {
        ...baseCfg,
        mongodbUri: `${mongod.getUri()}otp_deliv_${++dbCounter}`,
        nodeEnv: 'test',
        isProduction: false,
      },
      emailTransport: brevoFailingTransport,
      mediaStorage: createSpyMediaStorage(),
      startQueueWorker: false,
    });

    const failCsrf = await getAgentWithCsrf(instance.app);
    const failOtpReq = await failCsrf.agent
      .post('/api/auth/admin-otp/request')
      .set('x-csrf-token', failCsrf.csrf)
      .send({ email: 'aseth9588@gmail.com' });
    expect(failOtpReq.status).toBe(502);
    expect(failOtpReq.body.code).toBe('OTP_DELIVERY_FAILED');

    const latestFailedLog = await instance.db.models.EmailLog.findOne(
      { recipient: 'aseth9588@gmail.com', emailType: 'admin_login_otp' },
      { _id: 0 }
    )
      .sort({ createdAt: -1 })
      .lean();
    expect(latestFailedLog?.status).toBe('bounced');
    expect(latestFailedLog?.errorMessage).toContain('550 5.1.1 Mailbox does not exist');

    // Invalidation of undelivered token allows immediate retry without 30s cooldown lock
    const activeTokens = await instance.db.models.VerificationToken.find({
      emailTarget: 'aseth9588@gmail.com',
      purpose: 'admin_login_otp',
      usedAt: null,
    }).lean();
    expect(activeTokens.length).toBe(0);
  });

  it('throws EmailDeliveryError if Brevo blocks an OTP permanently and never falsely marks EmailLog as sent', async () => {
    globalThis.fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = (init?.method || 'GET').toUpperCase();
      if (url.includes('/v3/smtp/blockedContacts') && method === 'GET') {
        return new Response(JSON.stringify({ contacts: [] }), { status: 200 });
      }
      if (url.includes('/v3/smtp/blockedContacts/') && method === 'DELETE') {
        return new Response(null, { status: 204 });
      }
      if (url.endsWith('/v3/smtp/email') && method === 'POST') {
        return new Response(JSON.stringify({ messageId: '<blk-1@smtp-relay.mailin.fr>' }), { status: 201 });
      }
      if (url.includes('/v3/smtp/statistics/events') && method === 'GET') {
        return new Response(
          JSON.stringify({ events: [{ event: 'blocked', reason: 'Blocked by recipient policy' }] }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const baseCfg = loadConfig();
    const transport = createEmailTransport(
      {
        ...baseCfg,
        emailProvider: 'brevo',
        brevoApiKey: 'xkeysib-test-blk',
        smtpHost: '',
        smtpUser: '',
        smtpPass: '',
      },
      createSpyMediaStorage()
    );

    await expect(
      transport.send({
        to: 'staff.permblock@gmail.com',
        emailType: 'admin_login_otp',
        subject: '654321 is your Admin Portal Login OTP',
        html: '<p>654321</p>',
        text: '654321',
      })
    ).rejects.toThrow(EmailDeliveryError);
  });

  it('maps Brevo native webhook bounce/block payloads cleanly while preserving HMAC verification', { timeout: 20_000 }, async () => {
    const spy = createSpyTransport();
    const baseCfg = loadConfig();
    instance = await createApp({
      config: {
        ...baseCfg,
        mongodbUri: `${mongod.getUri()}otp_deliv_${++dbCounter}`,
        nodeEnv: 'test',
        isProduction: false,
        emailWebhookSecret: 'test-webhook-secret',
      },
      emailTransport: spy,
      mediaStorage: createSpyMediaStorage(),
      startQueueWorker: false,
    });

    await instance.db.models.EmailLog.create({
      id: 'elog_brevo_wh_1',
      recipient: 'customer@example.com',
      emailType: 'order_placed',
      subject: 'Order Test',
      provider: 'brevo',
      providerMessageId: '<brevo-wh-123@smtp-relay.mailin.fr>',
      status: 'sent',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });

    const brevoPayload = JSON.stringify({
      event: 'hard_bounce',
      'message-id': '<brevo-wh-123@smtp-relay.mailin.fr>',
      email: 'customer@example.com',
      reason: '550 User unknown',
    });

    const badSigRes = await request(instance.app)
      .post('/api/webhooks/email')
      .set('Content-Type', 'application/json')
      .set('X-Webhook-Signature', 'wrong')
      .send(brevoPayload);
    expect(badSigRes.status).toBe(401);

    const goodSig = crypto
      .createHmac('sha256', 'test-webhook-secret')
      .update(brevoPayload)
      .digest('hex');

    const goodRes = await request(instance.app)
      .post('/api/webhooks/email')
      .set('Content-Type', 'application/json')
      .set('X-Webhook-Signature', goodSig)
      .send(brevoPayload);
    expect(goodRes.status).toBe(200);

    const updated = await instance.db.models.EmailLog.findOne({ id: 'elog_brevo_wh_1' }).lean();
    expect(updated?.status).toBe('bounced');
    expect(updated?.errorMessage).toBe('550 User unknown');

    const sup = await instance.db.models.EmailSuppression.findOne({ email: 'customer@example.com' }).lean();
    expect(sup?.reason).toBe('bounce');
  });
});
