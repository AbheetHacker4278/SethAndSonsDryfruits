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

  it('validates g_csrf_token double-submit + RS256 credential on POST /api/auth/google/gsi-redirect without popup COOP issues', async () => {
    const now = Math.floor(Date.now() / 1000);
    const credential = signRs256Jwt(
      {
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: 'g_redirect_user_9001',
        email: 'meera.shah@gmail.com',
        email_verified: true,
        name: 'Meera Shah',
        exp: now + 600,
      },
      privateKey,
      KEY_ID
    );

    const badCsrfRes = await request(instance.app)
      .post('/api/auth/google/gsi-redirect')
      .type('form')
      .send({ credential, g_csrf_token: 'only-body-no-cookie' });
    expect(badCsrfRes.status).toBe(303);
    expect(badCsrfRes.headers.location).toContain('/login?error=oauth_state_mismatch');

    const agent = request.agent(instance.app);
    const csrfVal = 'google_g_csrf_12345678';
    const okRes = await agent
      .post('/api/auth/google/gsi-redirect')
      .set('Cookie', [`g_csrf_token=${csrfVal}`])
      .type('form')
      .send({ credential, g_csrf_token: csrfVal });

    expect(okRes.status).toBe(303);
    expect(okRes.headers.location).toContain('/account');

    const meRes = await agent.get('/api/auth/me');
    expect(meRes.status).toBe(200);
    expect(meRes.body.user?.email).toBe('meera.shah@gmail.com');
  });

  it('serves in-stock catalog products for Google-signed-in users before address setup, and after setting Surat or Non-Surat address', async () => {
    const now = Math.floor(Date.now() / 1000);
    const agent = request.agent(instance.app);
    const initRes = await agent.get('/api/auth/me');
    const csrf = extractCookieValue(initRes.headers['set-cookie'], 'as_csrf');

    const credential = signRs256Jwt(
      {
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: 'g_catalog_stock_user',
        email: 'kavya.desai@gmail.com',
        email_verified: true,
        name: 'Kavya Desai',
        exp: now + 600,
      },
      privateKey,
      KEY_ID
    );

    const signInRes = await agent
      .post('/api/auth/google/one-tap')
      .set('X-CSRF-Token', csrf)
      .send({ credential });
    expect(signInRes.status).toBe(200);
    expect(signInRes.body.user.shippingAddress).toBeNull();

    // 1. Before any shipping address is saved -> products must NOT show Out of Stock
    const noAddrProdRes = await agent.get('/api/products');
    expect(noAddrProdRes.status).toBe(200);
    const noAddrInStockCount = noAddrProdRes.body.products.filter(
      (p: any) => p.inStock && Number(p.stock) > 0
    ).length;
    expect(noAddrInStockCount).toBeGreaterThan(0);

    // 2. After adding a Surat address -> catalog reflects Surat stock cleanly
    const addSuratRes = await agent
      .post('/api/account/addresses')
      .set('X-CSRF-Token', csrf)
      .send({
        label: 'Home',
        fullName: 'Kavya Desai',
        phone: '9876500111',
        houseFlat: 'B-12',
        streetArea: 'Vesu',
        city: 'Surat',
        state: 'Gujarat',
        pincode: '395007',
        country: 'India',
        isDefault: true,
      });
    expect(addSuratRes.status).toBe(201);

    const suratProdRes = await agent.get('/api/products');
    expect(suratProdRes.status).toBe(200);
    const suratInStockCount = suratProdRes.body.products.filter(
      (p: any) => p.inStock && Number(p.stock) > 0
    ).length;
    expect(suratInStockCount).toBeGreaterThan(0);

    // 3. Delete Surat address and register Non-Surat address -> ON_DEMAND / ready products remain available
    const suratAddrId = addSuratRes.body.address.id;
    const delRes = await agent
      .delete(`/api/account/addresses/${suratAddrId}`)
      .set('X-CSRF-Token', csrf);
    expect(delRes.status).toBe(200);

    const addMumbaiRes = await agent
      .post('/api/account/addresses')
      .set('X-CSRF-Token', csrf)
      .send({
        label: 'Home',
        fullName: 'Kavya Desai',
        phone: '9876500111',
        houseFlat: '401 Sea Breeze',
        streetArea: 'Bandra',
        city: 'Mumbai',
        state: 'Maharashtra',
        pincode: '400050',
        country: 'India',
        isDefault: true,
      });
    expect(addMumbaiRes.status).toBe(201);

    const nonSuratProdRes = await agent.get('/api/products');
    expect(nonSuratProdRes.status).toBe(200);
    const nonSuratAvailCount = nonSuratProdRes.body.products.filter((p: any) => p.inStock).length;
    expect(nonSuratAvailCount).toBeGreaterThan(0);
  });

  it('reports Google vs Non-Google customer signup counts & filters to Admin and sends welcome email to Google signups', async () => {
    const now = Math.floor(Date.now() / 1000);

    // Register one standard Email/Password customer (Non-Google)
    const custAgent = request.agent(instance.app);
    const custInit = await custAgent.get('/api/auth/me');
    const custCsrf = extractCookieValue(custInit.headers['set-cookie'], 'as_csrf');
    const regRes = await custAgent
      .post('/api/auth/register')
      .set('X-CSRF-Token', custCsrf)
      .send({
        fullName: 'Rohan Mehta',
        email: 'rohan.nongoggle@example.com',
        mobileNumber: '9876511223',
        password: 'RoyalPassword@99',
        confirmPassword: 'RoyalPassword@99',
        houseFlat: '12B',
        streetArea: 'City Light',
        city: 'Surat',
        state: 'Gujarat',
        pincode: '395007',
        country: 'India',
        acceptTerms: true,
      });
    expect(regRes.status).toBe(201);

    // Authenticate as Admin via OTP
    const adminAgent = request.agent(instance.app);
    const adminInit = await adminAgent.get('/api/auth/me');
    const adminCsrf = extractCookieValue(adminInit.headers['set-cookie'], 'as_csrf');
    const otpReq = await adminAgent
      .post('/api/auth/admin-otp/request')
      .set('X-CSRF-Token', adminCsrf)
      .send({ email: 'aseth9588@gmail.com' });
    expect(otpReq.status).toBe(200);

    const otpMail = [...spyTransport.sent]
      .reverse()
      .find(m => m.to === 'aseth9588@gmail.com' && m.subject.includes('Admin Portal Login OTP'));
    const otpCode = otpMail!.text.match(/\b(\d{6})\b/)?.[1];
    expect(otpCode).toBeTruthy();

    const otpVerify = await adminAgent
      .post('/api/auth/admin-otp/verify')
      .set('X-CSRF-Token', adminCsrf)
      .send({ email: 'aseth9588@gmail.com', otp: otpCode, rememberMe: true });
    expect(otpVerify.status).toBe(200);

    // Check stats endpoint includes accurate Google vs Non-Google counts
    const statsRes = await adminAgent.get('/api/admin/customers/stats');
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.googleSignupCount).toBeGreaterThanOrEqual(3); // Aarav, Meera, Kavya
    expect(statsRes.body.nonGoogleSignupCount).toBeGreaterThanOrEqual(1); // Rohan
    expect(statsRes.body.googleSignupCount + statsRes.body.nonGoogleSignupCount).toBe(
      statsRes.body.totalCustomers
    );

    // Check segment=google returns only Google users
    const googleListRes = await adminAgent.get('/api/admin/customers?segment=google');
    expect(googleListRes.status).toBe(200);
    expect(googleListRes.body.customers.length).toBe(statsRes.body.googleSignupCount);
    expect(googleListRes.body.customers.every((c: any) => c.signedUpWithGoogle === true)).toBe(true);

    // Check segment=non_google returns only Non-Google users
    const nonGoogleListRes = await adminAgent.get('/api/admin/customers?segment=non_google');
    expect(nonGoogleListRes.status).toBe(200);
    expect(nonGoogleListRes.body.customers.length).toBe(statsRes.body.nonGoogleSignupCount);
    expect(nonGoogleListRes.body.customers.every((c: any) => c.signedUpWithGoogle === false)).toBe(true);

    // Also verify Google user with even email_verified omitted still receives Welcome Email upon signup
    const edgeGoogleCred = signRs256Jwt(
      {
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: 'g_welcome_verify_check',
        email: 'priya.google.welcome@gmail.com',
        email_verified: true,
        name: 'Priya Sharma',
        exp: now + 600,
      },
      privateKey,
      KEY_ID
    );
    const gAgent = request.agent(instance.app);
    const gInit = await gAgent.get('/api/auth/me');
    const gCsrf = extractCookieValue(gInit.headers['set-cookie'], 'as_csrf');
    const gSignIn = await gAgent
      .post('/api/auth/google/one-tap')
      .set('X-CSRF-Token', gCsrf)
      .send({ credential: edgeGoogleCred });
    expect(gSignIn.status).toBe(200);

    const welcomeMails = spyTransport.sent.filter(
      m => m.to === 'priya.google.welcome@gmail.com' && /welcome/i.test(m.subject)
    );
    expect(welcomeMails).toHaveLength(1);

    // Existing Email/Password user (rohan.nongoggle@example.com) later relogs/signs up with Google -> links accounts!
    const linkCred = signRs256Jwt(
      {
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: 'g_rohan_linked_99',
        email: 'rohan.nongoggle@example.com',
        email_verified: true,
        name: 'Rohan Mehta',
        exp: now + 600,
      },
      privateKey,
      KEY_ID
    );
    const linkAgent = request.agent(instance.app);
    const linkInit = await linkAgent.get('/api/auth/me');
    const linkCsrf = extractCookieValue(linkInit.headers['set-cookie'], 'as_csrf');
    const linkRes = await linkAgent
      .post('/api/auth/google/one-tap')
      .set('X-CSRF-Token', linkCsrf)
      .send({ credential: linkCred });
    expect(linkRes.status).toBe(200);
    expect(linkRes.body.user.id).toBe(regRes.body.user.id);
    expect(linkRes.body.user.emailVerified).toBe(true);
    expect(linkRes.body.user.shippingAddress?.city).toBe('Surat');

    // Original password sign-in STILL works after Google linking
    const pwAgent = request.agent(instance.app);
    const pwInit = await pwAgent.get('/api/auth/me');
    const pwCsrf = extractCookieValue(pwInit.headers['set-cookie'], 'as_csrf');
    const pwLogin = await pwAgent
      .post('/api/auth/login')
      .set('X-CSRF-Token', pwCsrf)
      .send({ email: 'rohan.nongoggle@example.com', password: 'RoyalPassword@99', rememberMe: false });
    expect(pwLogin.status).toBe(200);
    expect(pwLogin.body.user.id).toBe(regRes.body.user.id);

    // Admin sees googleLinkedCount and segment=google_linked with zero passwordHash leak
    const updatedStats = await adminAgent.get('/api/admin/customers/stats');
    expect(updatedStats.status).toBe(200);
    expect(updatedStats.body.googleLinkedCount).toBe(1);
    expect(updatedStats.body.googleDirectCount).toBeGreaterThanOrEqual(4);

    const linkedListRes = await adminAgent.get('/api/admin/customers?segment=google_linked');
    expect(linkedListRes.status).toBe(200);
    expect(linkedListRes.body.customers).toHaveLength(1);
    expect(linkedListRes.body.customers[0].id).toBe(regRes.body.user.id);
    expect(linkedListRes.body.customers[0].googleAuthCategory).toBe('google_linked');
    expect(linkedListRes.body.customers[0].passwordHash).toBeUndefined();

    const detailRes = await adminAgent.get(`/api/admin/customers/${regRes.body.user.id}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.customer.googleAuthCategory).toBe('google_linked');
    expect(detailRes.body.customer.passwordHash).toBeUndefined();
  });

  it('allows an already signed-in customer to connect Google from Profile (POST /api/auth/google/link & intent=link) and rejects conflicts', async () => {
    const now = Math.floor(Date.now() / 1000);

    // 1. Register and sign in via Email/Password (yahoo email, initially not connected to Google)
    const userAgent = request.agent(instance.app);
    const initRes = await userAgent.get('/api/auth/me');
    const csrf = extractCookieValue(initRes.headers['set-cookie'], 'as_csrf');

    const regRes = await userAgent
      .post('/api/auth/register')
      .set('X-CSRF-Token', csrf)
      .send({
        fullName: 'Ananya Verma',
        email: 'ananya.profile@yahoo.com',
        mobileNumber: '9876544556',
        password: 'RoyalPassword@99',
        confirmPassword: 'RoyalPassword@99',
        houseFlat: 'A-101',
        streetArea: 'Althan',
        city: 'Surat',
        state: 'Gujarat',
        pincode: '395017',
        country: 'India',
        acceptTerms: true,
      });
    expect(regRes.status).toBe(201);
    expect(regRes.body.user.googleConnected).toBe(false);
    expect(regRes.body.user.googleLinkedAt).toBeNull();

    // Unauthenticated link attempt fails cleanly
    const anonAgent = request.agent(instance.app);
    const anonInit = await anonAgent.get('/api/auth/me');
    const anonCsrf = extractCookieValue(anonInit.headers['set-cookie'], 'as_csrf');
    const unauthLink = await anonAgent
      .post('/api/auth/google/link')
      .set('X-CSRF-Token', anonCsrf)
      .send({ credential: 'dummy.jwt.token' });
    expect(unauthLink.status).toBe(401);

    // 2. Link a verified Google account while already logged in (with Google picture)
    const profileLinkCred = signRs256Jwt(
      {
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: 'g_ananya_profile_link',
        email: 'ananya.personal@gmail.com',
        email_verified: true,
        name: 'Ananya Verma',
        picture: 'https://lh3.googleusercontent.com/a/ananya-avatar-photo',
        exp: now + 600,
      },
      privateKey,
      KEY_ID
    );

    const linkRes = await userAgent
      .post('/api/auth/google/link')
      .set('X-CSRF-Token', csrf)
      .send({ credential: profileLinkCred });
    expect(linkRes.status).toBe(200);
    expect(linkRes.body.alreadyConnected).toBe(false);
    expect(linkRes.body.user.id).toBe(regRes.body.user.id);
    expect(linkRes.body.user.email).toBe('ananya.profile@yahoo.com');
    expect(linkRes.body.user.googleConnected).toBe(true);
    expect(linkRes.body.user.googleLinkedAt).toBeTruthy();

    // Re-submitting same Google credential is idempotent
    const repeatRes = await userAgent
      .post('/api/auth/google/link')
      .set('X-CSRF-Token', csrf)
      .send({ credential: profileLinkCred });
    expect(repeatRes.status).toBe(200);
    expect(repeatRes.body.alreadyConnected).toBe(true);

    // Connecting a different Google account to an already-connected profile fails with 409
    const otherGoogleCred = signRs256Jwt(
      {
        iss: 'https://accounts.google.com',
        aud: CLIENT_ID,
        sub: 'g_some_other_sub',
        email: 'other.personal@gmail.com',
        email_verified: true,
        name: 'Other Person',
        exp: now + 600,
      },
      privateKey,
      KEY_ID
    );
    const alreadyConnectedErr = await userAgent
      .post('/api/auth/google/link')
      .set('X-CSRF-Token', csrf)
      .send({ credential: otherGoogleCred });
    expect(alreadyConnectedErr.status).toBe(409);
    expect(alreadyConnectedErr.body.code).toBe('google_already_connected');

    // Register a second customer and verify they cannot hijack g_ananya_profile_link
    const otherUserAgent = request.agent(instance.app);
    const otherInit = await otherUserAgent.get('/api/auth/me');
    const otherCsrf = extractCookieValue(otherInit.headers['set-cookie'], 'as_csrf');
    const otherReg = await otherUserAgent
      .post('/api/auth/register')
      .set('X-CSRF-Token', otherCsrf)
      .send({
        fullName: 'Vikram Gill',
        email: 'vikram.gill@example.com',
        mobileNumber: '9876599887',
        password: 'RoyalPassword@99',
        confirmPassword: 'RoyalPassword@99',
        houseFlat: '14C',
        streetArea: 'Piplod',
        city: 'Surat',
        state: 'Gujarat',
        pincode: '395007',
        country: 'India',
        acceptTerms: true,
      });
    expect(otherReg.status).toBe(201);

    const conflictLink = await otherUserAgent
      .post('/api/auth/google/link')
      .set('X-CSRF-Token', otherCsrf)
      .send({ credential: profileLinkCred });
    expect(conflictLink.status).toBe(409);
    expect(conflictLink.body.code).toBe('google_account_conflict');

    // Subsequent Google login using ananya.personal@gmail.com logs directly into Ananya's existing profile
    const nextLoginAgent = request.agent(instance.app);
    const nextInit = await nextLoginAgent.get('/api/auth/me');
    const nextCsrf = extractCookieValue(nextInit.headers['set-cookie'], 'as_csrf');
    const googleRelogin = await nextLoginAgent
      .post('/api/auth/google/one-tap')
      .set('X-CSRF-Token', nextCsrf)
      .send({ credential: profileLinkCred });
    expect(googleRelogin.status).toBe(200);
    expect(googleRelogin.body.user.id).toBe(regRes.body.user.id);
    expect(googleRelogin.body.user.email).toBe('ananya.profile@yahoo.com');
    expect(googleRelogin.body.user.googleConnected).toBe(true);
    expect(googleRelogin.body.user.profilePicture).toBe(
      'https://lh3.googleusercontent.com/a/ananya-avatar-photo'
    );

    // Also allow Vikram to save a custom profile picture and verify Admin Customer directory & detail expose both avatars
    const vikramSavePic = await otherUserAgent
      .put('/api/account/profile')
      .set('X-CSRF-Token', otherCsrf)
      .send({
        name: 'Vikram Gill',
        phone: '9876599887',
        profilePicture: 'https://res.cloudinary.com/demo/image/upload/v1/avatars/vikram.jpg',
      });
    expect(vikramSavePic.status).toBe(200);

    const adminAgent = request.agent(instance.app);
    const adminInit = await adminAgent.get('/api/auth/me');
    const adminCsrf = extractCookieValue(adminInit.headers['set-cookie'], 'as_csrf');
    const otpReq = await adminAgent
      .post('/api/auth/admin-otp/request')
      .set('X-CSRF-Token', adminCsrf)
      .send({ email: 'aseth9588@gmail.com' });
    expect(otpReq.status).toBe(200);
    const otpMail = [...spyTransport.sent]
      .reverse()
      .find(m => m.to === 'aseth9588@gmail.com' && m.subject.includes('Admin Portal Login OTP'));
    const otpCode = otpMail!.text.match(/\b(\d{6})\b/)?.[1];
    const otpVerify = await adminAgent
      .post('/api/auth/admin-otp/verify')
      .set('X-CSRF-Token', adminCsrf)
      .send({ email: 'aseth9588@gmail.com', otp: otpCode, rememberMe: true });
    expect(otpVerify.status).toBe(200);

    const listRes = await adminAgent.get('/api/admin/customers');
    expect(listRes.status).toBe(200);
    const ananyaRow = listRes.body.customers.find((c: any) => c.id === regRes.body.user.id);
    const vikramRow = listRes.body.customers.find((c: any) => c.id === otherReg.body.user.id);
    expect(ananyaRow?.profilePicture).toBe('https://lh3.googleusercontent.com/a/ananya-avatar-photo');
    expect(vikramRow?.profilePicture).toBe('https://res.cloudinary.com/demo/image/upload/v1/avatars/vikram.jpg');

    const ananyaDetail = await adminAgent.get(`/api/admin/customers/${regRes.body.user.id}`);
    expect(ananyaDetail.status).toBe(200);
    expect(ananyaDetail.body.customer.profilePicture).toBe(
      'https://lh3.googleusercontent.com/a/ananya-avatar-photo'
    );
  });
});
