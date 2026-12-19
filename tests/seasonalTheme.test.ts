import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppInstance } from '../server/app.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';
import type { EmailTransport, OutboundEmailPayload } from '../server/services/emailProvider.ts';

function createSpyTransport(): EmailTransport & { sent: OutboundEmailPayload[] } {
  const sent: OutboundEmailPayload[] = [];
  return {
    sent,
    async send(payload) {
      sent.push(payload);
      return { provider: 'smtp', messageId: `<theme-test-${sent.length}@asuleshseth.com>` };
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

describe('Seasonal Storefront Theme Toggle (Normal ↔ Christmas)', () => {
  let mongod: MongoMemoryServer;
  let instance: AppInstance | null = null;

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
  });

  it('has all Nano Banana Christmas WebP prop assets and wires theme controls cleanly', () => {
    const assetsDir = resolve(process.cwd(), 'public/assets/christmas');
    for (const file of [
      'christmas-pine-top-left.webp',
      'christmas-gift-bottom-left.webp',
      'christmas-ornaments-top-right.webp',
      'christmas-saffron-bottom-right.webp',
      'headline-santa-hat.webp',
      'headline-holly-sprig.webp',
      'headline-red-bow.webp',
      'headline-red-bauble.webp',
      'navbar-holly-flower.webp',
      'mobile-nav-trees-gifts.webp',
    ]) {
      expect(existsSync(resolve(assetsDir, file))).toBe(true);
    }

    const heroSrc = readFileSync(resolve(process.cwd(), 'src/components/HeroVideo.tsx'), 'utf8');
    expect(heroSrc).toContain('HeroChristmasDecor');
    expect(heroSrc).toContain('HeroChristmasHeadline');
    expect(heroSrc).toContain("seasonalTheme === 'christmas'");

    const navbarSrc = readFileSync(resolve(process.cwd(), 'src/components/Navbar.tsx'), 'utf8');
    expect(navbarSrc).toContain('navbar-holly-flower.webp');
    expect(navbarSrc).toContain('mobile-nav-trees-gifts.webp');
    expect(navbarSrc).toContain('headline-santa-hat.webp');
    expect(navbarSrc).toContain("seasonalTheme === 'christmas'");

    const adminLayoutSrc = readFileSync(resolve(process.cwd(), 'src/components/AdminLayout.tsx'), 'utf8');
    expect(adminLayoutSrc).toContain('handleToggleSeasonalTheme');
    expect(adminLayoutSrc).toContain('Christmas Theme');

    const settingsSrc = readFileSync(resolve(process.cwd(), 'src/pages/admin/AdminWebsiteSettings.tsx'), 'utf8');
    expect(settingsSrc).toContain('Storefront Seasonal Theme');
    expect(settingsSrc).toContain('Normal Theme');
    expect(settingsSrc).toContain('Christmas Theme');
  });

  it('persists one-click switching between normal and christmas themes and invalidates public cache immediately', async () => {
    const spyTransport = createSpyTransport();
    instance = await createApp({
      config: {
        mongodbUri: `${mongod.getUri()}rh_seasonal_theme`,
        nodeEnv: 'test',
        isProduction: false,
      },
      emailTransport: spyTransport,
      startQueueWorker: false,
    });

    const initialPub = await request(instance.app).get('/api/settings/public');
    expect(initialPub.status).toBe(200);
    expect(initialPub.body.website.seasonalTheme).toBe('normal');
    expect(initialPub.headers['cache-control']).toContain('no-cache');

    const agent = request.agent(instance.app);
    const meRes = await agent.get('/api/auth/me').set('x-portal-scope', 'admin');
    const cookieHeader = Array.isArray(meRes.headers['set-cookie'])
      ? meRes.headers['set-cookie'].find(c => c.includes('as_csrf=')) || ''
      : '';
    const csrfMatch = cookieHeader.match(/as_csrf=([^;]+)/);
    const csrf = csrfMatch ? decodeURIComponent(csrfMatch[1]) : '';

    await agent
      .post('/api/auth/admin-otp/request')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({ email: 'aseth9588@gmail.com' });
    const otpMail = spyTransport.sent.find(m => m.subject.includes('Admin Portal Login OTP'));
    const otp = otpMail!.text.match(/\b(\d{6})\b/)![1];
    await agent
      .post('/api/auth/admin-otp/verify')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({ email: 'aseth9588@gmail.com', otp, rememberMe: true });

    // One-click switch to Christmas Theme
    const xmasRes = await agent
      .put('/api/admin/settings/website')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({ seasonalTheme: 'christmas' });
    expect(xmasRes.status).toBe(200);
    expect(xmasRes.body.settings.seasonalTheme).toBe('christmas');

    const pubAfterXmas = await request(instance.app).get('/api/settings/public');
    expect(pubAfterXmas.status).toBe(200);
    expect(pubAfterXmas.body.website.seasonalTheme).toBe('christmas');

    // Reject invalid theme value
    const invalidRes = await agent
      .put('/api/admin/settings/website')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({ seasonalTheme: 'halloween' });
    expect(invalidRes.status).toBe(400);

    // One-click switch back to Normal Theme
    const normalRes = await agent
      .put('/api/admin/settings/website')
      .set('x-csrf-token', csrf)
      .set('x-portal-scope', 'admin')
      .send({ seasonalTheme: 'normal' });
    expect(normalRes.status).toBe(200);
    expect(normalRes.body.settings.seasonalTheme).toBe('normal');

    const pubAfterNormal = await request(instance.app).get('/api/settings/public');
    expect(pubAfterNormal.status).toBe(200);
    expect(pubAfterNormal.body.website.seasonalTheme).toBe('normal');
  }, 30_000);
});
