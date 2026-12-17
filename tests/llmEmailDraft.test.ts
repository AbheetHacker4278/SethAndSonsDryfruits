import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppInstance } from '../server/app.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';
import { type EmailTransport, type OutboundEmailPayload } from '../server/services/emailProvider.ts';
import {
  buildEmailDraftSystemPrompt,
  generateAdminEmailDraft,
  LlmDraftError,
  parseLlmEmailDraftResponse,
} from '../server/services/llmEmailService.ts';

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

describe('Admin AI Email Draft Assistant (NVIDIA NIM LLM)', () => {
  it('parses strict JSON email drafts, strips redundant salutations, and blocks unsafe ctaUrl schemes', () => {
    const raw = [
      '```json',
      JSON.stringify({
        subject: 'Fresh Kashmiri Kesar Harvest Dispatch Update',
        message:
          'Namaste [First Name],\n\nYour Grade-1 Mongra Saffron order is curated and ready for priority dispatch.\n\nWarm regards,\nSeth And Sons DryFruits',
        ctaText: 'Track Order',
        ctaUrl: 'javascript:alert(1)',
      }),
      '```',
    ].join('\n');

    const parsed = parseLlmEmailDraftResponse(raw, 'thinkingmachines/inkling-2-mini');
    expect(parsed.subject).toBe('Fresh Kashmiri Kesar Harvest Dispatch Update');
    expect(parsed.message).not.toMatch(/^namaste/i);
    expect(parsed.message).not.toMatch(/warm regards/i);
    expect(parsed.message).toContain('Grade-1 Mongra Saffron');
    expect(parsed.ctaText).toBe('Track Order');
    expect(parsed.ctaUrl).toBe('');
    expect(parsed.model).toBe('thinkingmachines/inkling-2-mini');
  });

  it('rejects missing NVIDIA_API_KEY with 503 LlmDraftError', async () => {
    await expect(
      generateAdminEmailDraft(
        { prompt: 'Send a festive greeting to loyal buyers', mode: 'broadcast' },
        { nvidiaApiKey: '', nvidiaNimModel: 'thinkingmachines/inkling-2-mini' }
      )
    ).rejects.toMatchObject<Partial<LlmDraftError>>({ statusCode: 503 });

    const sysPrompt = buildEmailDraftSystemPrompt({
      prompt: 'Order payment reminder',
      mode: 'direct',
      tone: 'urgent',
    });
    expect(sysPrompt).toContain('Seth And Sons DryFruits');
    expect(sysPrompt).toContain('JSON');
  });

  describe('Admin endpoint RBAC, validation & live NVIDIA NIM draft generation', () => {
    let mongod: MongoMemoryServer;
    let instance: AppInstance;
    let spyTransport: ReturnType<typeof createSpyTransport>;
    let nvidiaKey = '';

    beforeAll(async () => {
      clearRateLimitStore();
      const envLocalPath = path.resolve(process.cwd(), '.env.local');
      if (fs.existsSync(envLocalPath)) {
        const parsedEnv = dotenv.parse(fs.readFileSync(envLocalPath, 'utf8'));
        nvidiaKey = parsedEnv.NVIDIA_API_KEY || '';
      }
      if (!nvidiaKey && process.env.NVIDIA_API_KEY) {
        nvidiaKey = process.env.NVIDIA_API_KEY;
      }

      mongod = await MongoMemoryServer.create({
        instance: { dbName: `seth_llm_draft_${Date.now()}` },
      });
      spyTransport = createSpyTransport();
      instance = await createApp({
        config: {
          mongodbUri: mongod.getUri(),
          nodeEnv: 'test',
          isProduction: true,
          cookieSecret: 'test-cookie-secret-llm-draft-32chars',
          adminSeedEmail: 'aseth9588@gmail.com',
          adminSeedPassword: 'RoyalAdmin@2026!',
          nvidiaApiKey: nvidiaKey,
          nvidiaNimModel: 'thinkingmachines/inkling-2-mini',
        },
        emailTransport: spyTransport,
        startQueueWorker: false,
      });
    }, 90_000);

    afterAll(async () => {
      if (instance) await instance.close();
      if (mongod) await mongod.stop();
    });

    it('enforces admin RBAC, validates empty prompts, and drafts live customer emails via NVIDIA NIM', async () => {
      const agent = request.agent(instance.app);
      const initRes = await agent.get('/api/auth/me');
      const csrf = extractCookieValue(initRes.headers['set-cookie'], 'as_csrf');

      // Unauthenticated caller must be rejected cleanly
      const anonRes = await agent
        .post('/api/admin/emails/ai-draft')
        .set('X-CSRF-Token', csrf)
        .send({ prompt: 'Payment reminder for pending order' });
      expect(anonRes.status).toBe(401);

      // Authenticate as real Admin via OTP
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

      // Reject empty / too-short prompt cleanly with 400
      const emptyPromptRes = await agent
        .post('/api/admin/emails/ai-draft')
        .set('X-CSRF-Token', adminCsrf)
        .send({ prompt: 'hi', mode: 'broadcast' });
      expect(emptyPromptRes.status).toBe(400);

      // Real live call to thinkingmachines/inkling-2-mini when NVIDIA_API_KEY is present in .env.local
      if (nvidiaKey) {
        const draftRes = await agent
          .post('/api/admin/emails/ai-draft')
          .set('X-CSRF-Token', adminCsrf)
          .send({
            prompt:
              'Write a polite payment settlement reminder for customers with pending order payments and direct them to My Orders.',
            mode: 'broadcast',
            segment: 'all',
            tone: 'urgent',
          });

        expect(draftRes.status).toBe(200);
        expect(typeof draftRes.body.subject).toBe('string');
        expect(draftRes.body.subject.length).toBeGreaterThan(5);
        expect(typeof draftRes.body.message).toBe('string');
        expect(draftRes.body.message.length).toBeGreaterThan(20);
        expect(draftRes.body.model).toBeTruthy();
        expect(JSON.stringify(draftRes.body)).not.toContain('nvapi-');

        // Also test the Fresh Harvest Arrival broadcast prompt cleanly
        const harvestDraftRes = await agent
          .post('/api/admin/emails/ai-draft')
          .set('X-CSRF-Token', adminCsrf)
          .send({
            prompt:
              'Announce the arrival of fresh seasonal Jammu & Kashmir saffron, Mamra Badam, and Kashmiri walnuts cured in traditional earthen cellars.',
            mode: 'broadcast',
            segment: 'all',
            tone: 'urgent',
          });
        expect(harvestDraftRes.status).toBe(200);
        expect(typeof harvestDraftRes.body.subject).toBe('string');
        expect(harvestDraftRes.body.message.length).toBeGreaterThan(20);
      } else {
        const unconfiguredRes = await agent
          .post('/api/admin/emails/ai-draft')
          .set('X-CSRF-Token', adminCsrf)
          .send({ prompt: 'Write a store update' });
        expect(unconfiguredRes.status).toBe(503);
      }
    }, 45_000);
  });
});
