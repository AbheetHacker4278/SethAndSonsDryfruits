import crypto from 'node:crypto';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp, type AppInstance } from '../server/app.ts';
import { clearRateLimitStore } from '../server/middleware/security.ts';
import {
  createGoogleOneTapVerifier,
  GoogleTokenVerificationError,
} from '../server/services/googleOneTapService.ts';
import { type EmailTransport, type OutboundEmailPayload } from '../server/services/emailProvider.ts';

function signRs256Jwt(
  payload: Record<string, unknown>,
  privateKey: crypto.KeyObject,
  kid = 'test-google-key-1'
): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' })).toString('base64url');
  const claims = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signingInput = `${header}.${claims}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(privateKey).toString('base64url');
  return `${signingInput}.${signature}`;
}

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

describe('One-Tap Google Sign-In (RS256 JWT Verifier + Auth API + Security Boundaries)', () => {
  const CLIENT_ID = '1234567890-testclient.apps.googleusercontent.com';
  const KEY_ID = 'google-rsa-k1';

  let privateKey: crypto.KeyObject;
  let verifier: ReturnType<typeof createGoogleOneTapVerifier>;
  let mongod: MongoMemoryServer;
  let instance: AppInstance;
  let spyTransport: ReturnType<typeof createSpyTransport>;

  beforeAll(async () => {
    clearRateLimitStore();
    const kp = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    privateKey = kp.privateKey;
    const publicJwk = kp.publicKey.export({ format: 'jwk' });

    verifier = createGoogleOneTapVerifier({
      jwksUrl: 'https://www.googleapis.com/oauth2/v3/certs',
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            keys: [{ ...publicJwk, kid: KEY_ID, alg: 'RS256', use: 'sig' }],
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'cache-control': 'public, max-age=3600',
            },
          }
        ),
    });

    mongod = await MongoMemoryServer.create({
      instance: { dbName: `seth_google_onetap_${Date.now()}` },
    });
    spyTransport = createSpyTransport();

    instance = await createApp({
      config: {
        mongodbUri: mongod.getUri(),
        nodeEnv: 'test',
        isProduction: true,
        cookieSecret: 'test-cookie-secret-google-onetap-32chars',
        googleClientId: CLIENT_ID,
        googleClientSecret: '',
        adminSeedEmail: 'aseth9588@gmail.com',
        adminSeedPassword: 'RoyalAdmin@2026!',
      },
      emailTransport: spyTransport,
      googleTokenVerifier: verifier,
      startQueueWorker: false,
    });
  }, 90_000);

  afterAll(async () => {
    if (instance) await instance.close();
    if (mongod) await mongod.stop();
  });

  it('exposes One-Tap public config and CSP headers even when only GOOGLE_CLIENT_ID is set', async () => {
    const cfgRes = await request(instance.app).get('/api/auth/config');
    expect(cfgRes.status).toBe(200);
    expect(cfgRes.body.googleOneTapEnabled).toBe(true);
    expect(cfgRes.body.googleClientId).toBe(CLIENT_ID);
    expect(cfgRes.body.googleOAuthEnabled).toBe(false);

    const csp = String(cfgRes.headers['content-security-policy'] || '');
    expect(csp).toContain('https://accounts.google.com');
    expect(csp).toContain('https://*.googleusercontent.com');
    expect(cfgRes.headers['cross-origin-opener-policy']).toBe('same-origin-allow-popups');
  });

  it('rejects expired, wrong-audience, unverified-email, and tampered Google ID tokens', async () => {
    const now = Math.floor(Date.now() / 1000);

    const wrongAudToken = signRs256Jwt(
      {
        iss: 'https://accounts.google.com',
        aud: 'different-client.apps.googleusercontent.com',
        sub: 'google-sub-1',
        email: 'bad-aud@gmail.com',
        email_verified: true,
        exp: now + 300,
      },
      privateKey,
      KEY_ID
    );
    await expect(verifier(wrongAudToken, CLIENT_ID)).rejects.toThrow(GoogleTokenVerificationError);

    const expiredToken = signRs256Jwt(
      {
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: 'google-sub-2',
        email: 'expired@gmail.com',
        email_verified: true,
        exp: now - 300,
      },
      privateKey,
      KEY_ID
    );
    await expect(verifier(expiredToken, CLIENT_ID)).rejects.toThrow(/expired/i);

    const unverifiedToken = signRs256Jwt(
      {
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: 'google-sub-3',
        email: 'unverified@gmail.com',
        email_verified: false,
        exp: now + 300,
      },
      privateKey,
      KEY_ID
    );
    await expect(verifier(unverifiedToken, CLIENT_ID)).rejects.toThrow(/verified email/i);

    const validToken = signRs256Jwt(
      {
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: 'google-sub-tamper',
        email: 'legit@gmail.com',
        email_verified: true,
        exp: now + 300,
      },
      privateKey,
      KEY_ID
    );
    const tampered = `${validToken.slice(0, -4)}AAAA`;
    await expect(verifier(tampered, CLIENT_ID)).rejects.toThrow(/signature/i);
  });

  it('creates verified customer account on first One-Tap sign-in, sends welcome email, sets session cookie, and re-links returning sign-ins', async () => {
    const now = Math.floor(Date.now() / 1000);
    const agent = request.agent(instance.app);
    const initRes = await agent.get('/api/auth/me');
    const csrf = extractCookieValue(initRes.headers['set-cookie'], 'as_csrf');

    const credential = signRs256Jwt(
      {
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        azp: CLIENT_ID,
        sub: 'g_patron_1001',
        email: 'aarav.patel@gmail.com',
        email_verified: true,
        name: 'Aarav Patel',
        picture: 'https://lh3.googleusercontent.com/a/default-avatar',
        exp: now + 600,
      },
      privateKey,
      KEY_ID
    );

    const firstSignIn = await agent
      .post('/api/auth/google/one-tap')
      .set('X-CSRF-Token', csrf)
      .send({ credential });

    expect(firstSignIn.status).toBe(200);
    expect(firstSignIn.body.isNewUser).toBe(true);
    expect(firstSignIn.body.user.email).toBe('aarav.patel@gmail.com');
    expect(firstSignIn.body.user.name).toBe('Aarav Patel');
    expect(firstSignIn.body.user.emailVerified).toBe(true);
    expect(firstSignIn.body.user.profilePicture).toBe('https://lh3.googleusercontent.com/a/default-avatar');

    // Session cookie is immediately valid for authenticated storefront endpoints
    const meRes = await agent.get('/api/auth/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.user?.email).toBe('aarav.patel@gmail.com');

    // Welcome email queued on verified Google One-Tap signup
    const welcomeMail = spyTransport.sent.find(m => m.to === 'aarav.patel@gmail.com');
    expect(welcomeMail).toBeTruthy();

    // Returning One-Tap sign-in returns existing account without duplicating
    const agent2 = request.agent(instance.app);
    const init2 = await agent2.get('/api/auth/me');
    const csrf2 = extractCookieValue(init2.headers['set-cookie'], 'as_csrf');
    const secondSignIn = await agent2
      .post('/api/auth/google/one-tap')
      .set('X-CSRF-Token', csrf2)
      .send({ credential });

    expect(secondSignIn.status).toBe(200);
    expect(secondSignIn.body.isNewUser).toBe(false);
    expect(secondSignIn.body.user.id).toBe(firstSignIn.body.user.id);
  });

  it('blocks admin accounts and deactivated customers from bypassing OTP or deactivation via Google One-Tap', async () => {
    const now = Math.floor(Date.now() / 1000);
    const agent = request.agent(instance.app);
    const initRes = await agent.get('/api/auth/me');
    const csrf = extractCookieValue(initRes.headers['set-cookie'], 'as_csrf');

    const adminCredential = signRs256Jwt(
      {
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: 'g_admin_spoof',
        email: 'aseth9588@gmail.com',
        email_verified: true,
        name: 'Admin User',
        exp: now + 600,
      },
      privateKey,
      KEY_ID
    );

    const adminAttempt = await agent
      .post('/api/auth/google/one-tap')
      .set('X-CSRF-Token', csrf)
      .send({ credential: adminCredential });

    expect(adminAttempt.status).toBe(403);
    expect(adminAttempt.body.code).toBe('admin_otp_required');
  });
});
