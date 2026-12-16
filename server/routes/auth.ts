import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { AppConfig, loadConfig } from '../config.ts';
import { DEFAULT_EMAIL_PREFERENCES, MongoDatabase } from '../db/mongo.ts';
import {
  clearSessionCookie,
  createAdminNotification,
  createCustomerNotification,
  createRateLimiter,
  createSessionRecord,
  logAudit,
  mapCustomerRow,
  setSessionCookie,
} from '../middleware/security.ts';
import { EmailService } from '../services/emailService.ts';
import {
  GoogleTokenVerificationError,
  verifyGoogleIdToken,
  type GoogleTokenVerifier,
  type VerifiedGoogleIdentity,
} from '../services/googleOneTapService.ts';
import {
  generateSecureToken,
  hashPassword,
  hashToken,
  isValidEmail,
  isValidMobile,
  normalizeEmail,
  normalizeMobile,
  validatePasswordStrength,
  verifyPassword,
} from '../utils/crypto.ts';

function getRequestOrigin(req: any, fallback: string): string {
  const forwardedHost = (req.headers?.['x-forwarded-host'] || req.headers?.host || '').toString();
  if (forwardedHost && !forwardedHost.includes('localhost') && !forwardedHost.includes('127.0.0.1')) {
    const proto = (req.headers?.['x-forwarded-proto'] || (req.secure ? 'https' : 'http')).toString();
    return `${proto}://${forwardedHost}`.replace(/\/+$/, '');
  }
  return fallback;
}

function signOAuthLinkCookie(state: string, customerId: string, secret: string): string {
  const payload = `${state}:${customerId}`;
  const sig = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}:${sig}`;
}

function verifyOAuthLinkCookie(
  raw: string | undefined,
  expectedState: string,
  secret: string
): string | null {
  if (!raw || !expectedState) return null;
  const firstColon = raw.indexOf(':');
  const lastColon = raw.lastIndexOf(':');
  if (firstColon <= 0 || lastColon <= firstColon + 1) return null;
  const cookieState = raw.slice(0, firstColon);
  const customerId = raw.slice(firstColon + 1, lastColon);
  const sig = raw.slice(lastColon + 1);
  if (!cookieState || !customerId || !sig || cookieState !== expectedState) return null;
  const expectedSig = crypto
    .createHmac('sha256', secret)
    .update(`${cookieState}:${customerId}`)
    .digest('hex');
  try {
    const a = Buffer.from(sig, 'hex');
    const b = Buffer.from(expectedSig, 'hex');
    if (a.length === 0 || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return null;
    }
    return customerId;
  } catch {
    return null;
  }
}

const registerSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(100),
  email: z.string().trim().email('Please enter a valid email address'),
  mobileNumber: z.string().trim().min(10, 'Please enter a valid 10-digit mobile number').max(20),
  password: z.string().min(8).max(128),
  confirmPassword: z.string(),
  houseFlat: z.string().trim().min(1, 'House Number / Flat Number is required').max(150),
  streetArea: z.string().trim().min(2, 'Street / Area / Locality is required').max(200),
  city: z.string().trim().min(2, 'City is required').max(100),
  state: z.string().trim().min(2, 'State is required').max(100),
  pincode: z.string().trim().regex(/^\d{6}$/, 'PIN Code must be a 6-digit number'),
  country: z.string().trim().min(2, 'Country is required').default('India'),
  acceptTerms: z.literal(true, {
    message: 'You must accept the Terms & Conditions to register',
  }),
  marketingConsent: z.boolean().optional().default(false),
});

const loginSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address'),
  password: z.string().min(1, 'Password is required'),
  rememberMe: z.boolean().optional().default(false),
});

const adminOtpRequestSchema = z.object({
  email: z.string().trim().email('Please enter a valid administrator email address'),
});

const adminOtpVerifySchema = z.object({
  email: z.string().trim().email('Please enter a valid administrator email address'),
  otp: z
    .string()
    .trim()
    .regex(/^\d{6}$/, 'Please enter the 6-digit numeric verification code'),
  rememberMe: z.boolean().optional().default(true),
});

const googleOneTapSchema = z.object({
  credential: z.string().trim().min(10, 'Invalid Google credential token'),
});

export function createAuthRouter(
  db: MongoDatabase,
  config: AppConfig,
  emailService: EmailService,
  options?: { googleTokenVerifier?: GoogleTokenVerifier }
) {
  const router = Router();
  const resolveGoogleIdToken = options?.googleTokenVerifier || verifyGoogleIdToken;

  const authRateLimit = createRateLimiter({ windowMs: 15 * 60 * 1000, max: 30, keyPrefix: 'auth' });
  const strictAuthRateLimit = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 15,
    keyPrefix: 'auth-strict',
  });

  const resolveGoogleRuntimeConfig = () => {
    if (config.nodeEnv === 'test') {
      return {
        clientId: config.googleClientId,
        clientSecret: config.googleClientSecret,
        redirectUri: config.googleRedirectUri,
      };
    }
    const fresh = loadConfig();
    const rawRedirect = fresh.googleRedirectUri || config.googleRedirectUri;
    const redirectUri =
      config.isProduction && (rawRedirect.includes('localhost') || rawRedirect.includes('127.0.0.1'))
        ? `${config.appUrl}/api/auth/google/callback`
        : rawRedirect;
    return {
      clientId: config.googleClientId || fresh.googleClientId,
      clientSecret: config.googleClientSecret || fresh.googleClientSecret,
      redirectUri,
    };
  };

  router.get('/config', (_req, res) => {
    const g = resolveGoogleRuntimeConfig();
    res.json({
      googleOAuthEnabled: Boolean(g.clientId && g.clientSecret),
      googleOneTapEnabled: Boolean(g.clientId),
      googleClientId: g.clientId || null,
      emailVerificationRequired: true,
    });
  });

  router.get('/me', async (req, res) => {
    if (!req.user) {
      res.json({ user: null });
      return;
    }
    const defaultAddr =
      (await db.models.CustomerAddress.findOne({ customerId: req.user.id, isDefault: true }).lean()) ||
      (await db.models.CustomerAddress.findOne({ customerId: req.user.id }).lean());
    const customer = await db.models.Customer.findOne({ id: req.user.id }).lean();
    res.json({ user: customer ? mapCustomerRow(customer, defaultAddr) : req.user });
  });

  router.post('/register', strictAuthRateLimit, async (req, res) => {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data' });
      return;
    }

    const { fullName, email, mobileNumber, password, confirmPassword, marketingConsent } = parsed.data;
    const cleanEmail = normalizeEmail(email);
    const cleanPhone = normalizeMobile(mobileNumber);

    if (!isValidEmail(cleanEmail)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    if (!isValidMobile(cleanPhone)) {
      res.status(400).json({ error: 'Please provide a valid 10-digit mobile number.' });
      return;
    }
    if (password !== confirmPassword) {
      res.status(400).json({ error: 'Passwords do not match.' });
      return;
    }

    const strength = validatePasswordStrength(password);
    if (!strength.valid) {
      res.status(400).json({
        error:
          'Password must be at least 8 characters and include uppercase, lowercase, a number, and a special character.',
      });
      return;
    }

    const existingEmail = await db.models.Customer.findOne({ email: cleanEmail }).lean();
    if (existingEmail) {
      res.status(409).json({ error: 'An account with this email address already exists.' });
      return;
    }

    const existingPhone = await db.models.Customer.findOne({ phone: cleanPhone }).lean();
    if (existingPhone) {
      res.status(409).json({ error: 'An account with this mobile number is already registered.' });
      return;
    }

    const customerId = `cust_${crypto.randomUUID()}`;
    const passwordHash = await hashPassword(password);
    const now = new Date().toISOString();

    const prefs = {
      ...DEFAULT_EMAIL_PREFERENCES,
      marketing: {
        newProductAnnouncements: marketingConsent,
        festivalOffers: marketingConsent,
        promotionalDiscounts: marketingConsent,
        specialCampaigns: marketingConsent,
        newsletter: marketingConsent,
      },
    };

    const created = await db.models.Customer.create({
      id: customerId,
      name: fullName,
      email: cleanEmail,
      emailVerified: false,
      phone: cleanPhone,
      passwordHash,
      role: 'customer',
      isActive: true,
      tier: 'Privileged Patron',
      loyaltyPoints: 0,
      marketingConsent: Boolean(marketingConsent),
      marketingConsentAt: marketingConsent ? now : null,
      consentSource: marketingConsent ? 'registration' : null,
      emailPreferences: prefs,
      lastVerificationSentAt: now,
      createdAt: now,
      updatedAt: now,
    });

    const { raw, hash } = generateSecureToken(32);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await db.models.VerificationToken.create({
      id: `vtok_${crypto.randomUUID()}`,
      customerId,
      emailTarget: cleanEmail,
      purpose: 'email_verify',
      tokenHash: hash,
      expiresAt,
      createdAt: now,
    });

    await createCustomerNotification(db, {
      customerId,
      type: 'account_security',
      title: 'Verify Your Email Address',
      message: `Welcome to Seth And Sons DryFruits! Please verify ${cleanEmail} using the link sent to your inbox.`,
    });

    await createAdminNotification(db, {
      type: 'new_customer',
      title: `New Customer Registered: ${fullName}`,
      message: `${fullName} (${cleanEmail}) registered as a patron.`,
      severity: 'info',
      entityType: 'customer',
      entityId: customerId,
    });

    const addressId = `addr_${crypto.randomUUID()}`;
    const addressLine = `${parsed.data.houseFlat.trim()}, ${parsed.data.streetArea.trim()}`;
    const createdAddress = await db.models.CustomerAddress.create({
      id: addressId,
      customerId,
      label: 'Home',
      fullName,
      phone: cleanPhone,
      houseFlat: parsed.data.houseFlat.trim(),
      streetArea: parsed.data.streetArea.trim(),
      addressLine,
      city: parsed.data.city.trim(),
      state: parsed.data.state.trim(),
      pincode: parsed.data.pincode.trim(),
      country: (parsed.data.country || 'India').trim(),
      isDefault: true,
      createdAt: now,
      updatedAt: now,
    });

    let verificationEmailResult: Record<string, unknown> = {};
    const requestBaseUrl = getRequestOrigin(req, config.appUrl);
    try {
      verificationEmailResult = await emailService.sendVerificationEmail(
        { id: customerId, name: fullName, email: cleanEmail },
        raw,
        undefined,
        'email_verify',
        requestBaseUrl
      );
    } catch {
      verificationEmailResult = { queued: false };
    }

    const rawSession = await createSessionRecord(db, customerId, false, req);
    setSessionCookie(res, config, rawSession, false);

    res.status(201).json({
      message: 'Account created! Please check your email to verify your address within 24 hours.',
      user: mapCustomerRow(created.toObject(), createdAddress.toObject()),
      verificationRequired: true,
      emailStatus: verificationEmailResult,
    });
  });

  async function handleLogin(req: any, res: any, requireAdminPortal: boolean) {
    if (requireAdminPortal) {
      res.status(403).json({
        error: 'Password login is disabled for the Admin Portal. Please sign in using Email OTP.',
      });
      return;
    }

    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Email and password are required' });
      return;
    }

    const cleanEmail = normalizeEmail(parsed.data.email);
    const { password, rememberMe } = parsed.data;

    const row = await db.models.Customer.findOne({ email: cleanEmail }).lean();

    if (!row) {
      res.status(401).json({ error: 'Invalid email address or password.' });
      return;
    }

    if (row.role === 'admin') {
      res.status(403).json({
        error: 'Administrator accounts must sign in using Email OTP on the Admin Portal.',
      });
      return;
    }

    if (row.lockedUntil && new Date(row.lockedUntil).getTime() > Date.now()) {
      res.status(429).json({
        error: 'This account is temporarily locked due to repeated failed attempts. Please try again in 15 minutes.',
      });
      return;
    }

    const passwordOk = await verifyPassword(password, row.passwordHash || '');
    if (!passwordOk) {
      const nextFails = Number(row.failedLoginAttempts || 0) + 1;
      const lockedUntil = nextFails >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
      await db.models.Customer.updateOne(
        { id: row.id },
        { $set: { failedLoginAttempts: nextFails, lockedUntil, updatedAt: new Date().toISOString() } }
      );

      res.status(401).json({ error: 'Invalid email address or password.' });
      return;
    }

    if (row.isActive === false) {
      res.status(403).json({
        error: 'This account has been deactivated. Contact the Super Admin for assistance.',
      });
      return;
    }

    await db.models.Customer.updateOne(
      { id: row.id },
      { $set: { failedLoginAttempts: 0, lockedUntil: null, updatedAt: new Date().toISOString() } }
    );

    const defaultAddr = (await db.models.CustomerAddress.findOne({ customerId: row.id, isDefault: true }).lean())
      || (await db.models.CustomerAddress.findOne({ customerId: row.id }).sort({ createdAt: -1 }).lean());

    const rawSession = await createSessionRecord(db, row.id, Boolean(rememberMe), req);
    setSessionCookie(res, config, rawSession, Boolean(rememberMe));

    res.json({
      message: 'Signed in successfully.',
      user: mapCustomerRow(row, defaultAddr),
    });
  }

  router.post('/login', authRateLimit, (req, res) => {
    return handleLogin(req, res, false);
  });

  router.post('/admin-login', strictAuthRateLimit, (req, res) => {
    return handleLogin(req, res, true);
  });

  router.post('/admin-otp/request', strictAuthRateLimit, async (req, res) => {
    const parsed = adminOtpRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Valid email is required.' });
      return;
    }

    const cleanEmail = normalizeEmail(parsed.data.email);
    const genericMsg =
      'If an authorized administrator account matches this email, a 6-digit verification code has been sent (valid for 10 minutes).';

    const admin = await db.models.Customer.findOne({ email: cleanEmail }).lean();
    if (!admin || admin.role !== 'admin' || admin.isActive === false) {
      res.json({ message: genericMsg, expiresInSeconds: 600 });
      return;
    }

    const latestUnused = await db.models.VerificationToken.findOne({
      customerId: admin.id,
      purpose: 'admin_login_otp',
      usedAt: null,
    })
      .sort({ createdAt: -1 })
      .lean();

    if (latestUnused) {
      const elapsedSec = (Date.now() - new Date(latestUnused.createdAt).getTime()) / 1000;
      if (elapsedSec < 30) {
        res.status(429).json({
          error: `Please wait ${Math.ceil(30 - elapsedSec)} seconds before requesting another OTP.`,
          retryAfterSeconds: Math.ceil(30 - elapsedSec),
        });
        return;
      }
    }

    const now = new Date().toISOString();
    await db.models.VerificationToken.updateMany(
      { customerId: admin.id, purpose: 'admin_login_otp', usedAt: null },
      { $set: { usedAt: now } }
    );

    const otp = crypto.randomInt(100000, 1000000).toString();
    const tokenHash = hashToken(`admin-otp:${cleanEmail}:${otp}`);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();

    const tokenId = `vtok_${crypto.randomUUID()}`;
    await db.models.VerificationToken.create({
      id: tokenId,
      customerId: admin.id,
      emailTarget: cleanEmail,
      purpose: 'admin_login_otp',
      tokenHash,
      attempts: 0,
      expiresAt,
      createdAt: now,
    });

    let dispatchResult: Awaited<ReturnType<EmailService['sendAdminLoginOtpEmail']>> | null = null;
    let dispatchThrown: string | null = null;

    try {
      dispatchResult = await emailService.sendAdminLoginOtpEmail(
        { id: admin.id, name: admin.name, email: cleanEmail },
        otp,
        10,
        getRequestOrigin(req, config.adminUrl)
      );
    } catch (err) {
      dispatchThrown = err instanceof Error ? err.message : String(err);
    }

    const activeResult = dispatchResult && !dispatchResult.skipped ? dispatchResult : null;
    const deliveryFailed =
      Boolean(dispatchThrown) ||
      Boolean(dispatchResult?.skipped) ||
      (activeResult !== null &&
        activeResult.logStatus !== 'sent' &&
        activeResult.logStatus !== 'delivered');

    if (deliveryFailed) {
      const errDetail =
        dispatchThrown ||
        (dispatchResult?.skipped ? dispatchResult.reason : null) ||
        activeResult?.errorMessage ||
        'Email delivery failed';
      await db.models.VerificationToken.updateOne(
        { id: tokenId },
        { $set: { usedAt: new Date().toISOString() } }
      );
      await logAudit(db, {
        actorId: admin.id,
        actorEmail: cleanEmail,
        action: 'admin_otp_delivery_failed',
        entityType: 'session',
        details: { status: activeResult?.logStatus || 'error', error: errDetail },
        ipAddress: req.ip || '',
      });
      res.status(502).json({
        code: 'OTP_DELIVERY_FAILED',
        error: `Unable to deliver verification OTP email (${errDetail}). Please verify your email or check Communications → Delivery Logs.`,
      });
      return;
    }

    await logAudit(db, {
      actorId: admin.id,
      actorEmail: cleanEmail,
      action: 'admin_otp_requested',
      entityType: 'session',
      ipAddress: req.ip || '',
    });

    res.json({
      message: genericMsg,
      expiresInSeconds: 600,
    });
  });

  router.post('/admin-otp/verify', strictAuthRateLimit, async (req, res) => {
    const parsed = adminOtpVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Email and 6-digit OTP are required.' });
      return;
    }

    const cleanEmail = normalizeEmail(parsed.data.email);
    const { otp, rememberMe } = parsed.data;

    const admin = await db.models.Customer.findOne({ email: cleanEmail }).lean();
    if (!admin) {
      res.status(401).json({ error: 'Invalid or expired verification code.' });
      return;
    }
    if (admin.role !== 'admin') {
      res.status(403).json({ error: 'Customer credentials cannot access administrator routes.' });
      return;
    }
    if (admin.isActive === false) {
      res.status(403).json({ error: 'This account has been deactivated. Contact the Super Admin for assistance.' });
      return;
    }
    if (admin.lockedUntil && new Date(admin.lockedUntil).getTime() > Date.now()) {
      res.status(429).json({
        error: 'This administrator account is temporarily locked due to repeated invalid OTP attempts. Please try again in 15 minutes.',
      });
      return;
    }

    const tokenRow = await db.models.VerificationToken.findOne({
      customerId: admin.id,
      emailTarget: cleanEmail,
      purpose: 'admin_login_otp',
      usedAt: null,
    })
      .sort({ createdAt: -1 })
      .lean();

    if (!tokenRow) {
      res.status(401).json({ error: 'No active OTP found. Please request a verification code first.' });
      return;
    }

    const now = new Date().toISOString();
    if (new Date(tokenRow.expiresAt).getTime() <= Date.now()) {
      await db.models.VerificationToken.updateOne({ id: tokenRow.id }, { $set: { usedAt: now } });
      res.status(400).json({
        code: 'OTP_EXPIRED',
        error: 'This verification code has expired (10-minute validity). Please request a new OTP.',
      });
      return;
    }

    const expectedHash = hashToken(`admin-otp:${cleanEmail}:${otp}`);
    const a = Buffer.from(tokenRow.tokenHash, 'utf8');
    const b = Buffer.from(expectedHash, 'utf8');
    const matched = a.length === b.length && crypto.timingSafeEqual(a, b);

    if (!matched) {
      const nextAttempts = Number(tokenRow.attempts || 0) + 1;
      if (nextAttempts >= 5) {
        const lockedUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString();
        await Promise.all([
          db.models.VerificationToken.updateOne(
            { id: tokenRow.id },
            { $set: { attempts: nextAttempts, usedAt: now } }
          ),
          db.models.Customer.updateOne(
            { id: admin.id },
            { $set: { failedLoginAttempts: nextAttempts, lockedUntil, updatedAt: now } }
          ),
        ]);
        res.status(429).json({
          error: 'Too many invalid OTP attempts. Please wait 15 minutes and request a new verification code.',
        });
        return;
      }

      await db.models.VerificationToken.updateOne(
        { id: tokenRow.id },
        { $set: { attempts: nextAttempts } }
      );
      res.status(401).json({ error: 'Invalid verification code. Please check your inbox and try again.' });
      return;
    }

    await Promise.all([
      db.models.VerificationToken.updateOne({ id: tokenRow.id }, { $set: { usedAt: now } }),
      db.models.Customer.updateOne(
        { id: admin.id },
        { $set: { failedLoginAttempts: 0, lockedUntil: null, updatedAt: now } }
      ),
    ]);

    const rawSession = await createSessionRecord(db, admin.id, Boolean(rememberMe), req);
    setSessionCookie(res, config, rawSession, Boolean(rememberMe));

    await logAudit(db, {
      actorId: admin.id,
      actorEmail: cleanEmail,
      action: 'admin_otp_login',
      entityType: 'session',
      ipAddress: req.ip || '',
    });

    res.json({
      message: 'Signed in successfully.',
      user: mapCustomerRow(admin),
    });
  });

  router.post('/logout', async (req, res) => {
    if (req.sessionId) {
      await db.models.Session.updateOne(
        { id: req.sessionId },
        { $set: { revokedAt: new Date().toISOString() } }
      );
    }
    clearSessionCookie(res, config);
    res.json({ message: 'Signed out successfully.' });
  });

  router.post('/verify-email', authRateLimit, async (req, res) => {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!rawToken) {
      res.status(400).json({ error: 'Verification token is missing.' });
      return;
    }

    const tokenHash = hashToken(rawToken);
    const tokenRow = await db.models.VerificationToken.findOne({ tokenHash }).lean();

    if (!tokenRow) {
      res.status(400).json({ error: 'This verification link is invalid.' });
      return;
    }
    if (tokenRow.usedAt) {
      res.status(400).json({ error: 'This verification link has already been used.' });
      return;
    }
    if (new Date(tokenRow.expiresAt).getTime() <= Date.now()) {
      res.status(400).json({
        code: 'TOKEN_EXPIRED',
        error: 'This verification link has expired (24-hour validity). Please request a new verification email.',
      });
      return;
    }

    const cust = await db.models.Customer.findOne({ id: tokenRow.customerId }).lean();
    if (!cust) {
      res.status(400).json({ error: 'Account not found for this verification link.' });
      return;
    }

    const now = new Date().toISOString();

    if (tokenRow.purpose === 'email_verify') {
      if (cust.emailVerified) {
        await db.models.VerificationToken.updateOne({ id: tokenRow.id }, { $set: { usedAt: now } });
        res.status(400).json({ error: 'Your email address is already verified.' });
        return;
      }

      await db.models.VerificationToken.updateOne({ id: tokenRow.id }, { $set: { usedAt: now } });
      await db.models.Customer.updateOne(
        { id: tokenRow.customerId },
        { $set: { emailVerified: true, emailVerifiedAt: now, updatedAt: now } }
      );

      await createCustomerNotification(db, {
        customerId: tokenRow.customerId,
        type: 'account_security',
        title: 'Email Verified',
        message: 'Your email address has been verified. You can now complete checkout and receive order notifications.',
      });

      try {
        await emailService.sendWelcomeEmail({
          id: tokenRow.customerId,
          name: cust.name,
          email: cust.email,
        });
      } catch {
        // non-fatal
      }
    } else {
      const collision = await db.models.Customer.findOne({
        email: tokenRow.emailTarget,
        id: { $ne: tokenRow.customerId },
      }).lean();
      if (collision) {
        res.status(409).json({ error: 'That email address is already linked to another account.' });
        return;
      }

      await db.models.VerificationToken.updateOne({ id: tokenRow.id }, { $set: { usedAt: now } });
      await db.models.Customer.updateOne(
        { id: tokenRow.customerId },
        {
          $set: {
            email: tokenRow.emailTarget,
            pendingEmail: null,
            emailVerified: true,
            emailVerifiedAt: now,
            updatedAt: now,
          },
        }
      );

      await createCustomerNotification(db, {
        customerId: tokenRow.customerId,
        type: 'account_security',
        title: 'Email Address Updated',
        message: `Your verified account email has been updated to ${tokenRow.emailTarget}.`,
      });
    }

    const updated = await db.models.Customer.findOne({ id: tokenRow.customerId }).lean();
    let defaultAddr = null;
    if (updated) {
      defaultAddr = (await db.models.CustomerAddress.findOne({ customerId: updated.id, isDefault: true }).lean())
        || (await db.models.CustomerAddress.findOne({ customerId: updated.id }).sort({ createdAt: -1 }).lean());
    }
    res.json({
      message: 'Email verified successfully! You now have full checkout access.',
      user: updated ? mapCustomerRow(updated, defaultAddr) : null,
    });
  });

  router.post('/resend-verification', strictAuthRateLimit, async (req, res) => {
    const rawEmail =
      typeof req.body?.email === 'string' && req.body.email.trim()
        ? req.body.email.trim()
        : req.user?.email || '';

    const genericOk = {
      message:
        'If an unverified account matches that email address, a new verification link has been sent.',
      cooldownSeconds: 60,
    };

    if (!rawEmail || !isValidEmail(rawEmail)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }

    const cleanEmail = normalizeEmail(rawEmail);
    const customer = await db.models.Customer.findOne({ email: cleanEmail }).lean();

    if (!customer) {
      res.json(genericOk);
      return;
    }

    const isAuthenticatedOwner = req.user?.id === customer.id;
    const targetPurpose: 'email_verify' | 'email_change' = customer.pendingEmail
      ? 'email_change'
      : 'email_verify';
    const targetEmail = customer.pendingEmail || customer.email;

    if (customer.emailVerified && !customer.pendingEmail) {
      if (isAuthenticatedOwner) {
        res.status(400).json({ error: 'Your email address is already verified.' });
        return;
      }
      res.json(genericOk);
      return;
    }

    if (customer.lastVerificationSentAt) {
      const elapsedSec = (Date.now() - new Date(customer.lastVerificationSentAt).getTime()) / 1000;
      if (elapsedSec < 60) {
        const remaining = Math.ceil(60 - elapsedSec);
        if (isAuthenticatedOwner) {
          res.status(429).json({
            error: `Please wait ${remaining} seconds before requesting another verification email.`,
            retryAfterSeconds: remaining,
          });
          return;
        }
        res.json(genericOk);
        return;
      }
    }

    const now = new Date().toISOString();
    await db.models.VerificationToken.updateMany(
      { customerId: customer.id, purpose: targetPurpose, usedAt: null },
      { $set: { usedAt: now } }
    );

    const { raw, hash } = generateSecureToken(32);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    await db.models.VerificationToken.create({
      id: `vtok_${crypto.randomUUID()}`,
      customerId: customer.id,
      emailTarget: targetEmail,
      purpose: targetPurpose,
      tokenHash: hash,
      expiresAt,
      createdAt: now,
    });

    await db.models.Customer.updateOne(
      { id: customer.id },
      { $set: { lastVerificationSentAt: now, updatedAt: now } }
    );

    const resendBaseUrl = getRequestOrigin(req, config.appUrl);
    try {
      await emailService.sendVerificationEmail(
        { id: customer.id, name: customer.name, email: customer.email },
        raw,
        targetEmail,
        targetPurpose,
        resendBaseUrl
      );
    } catch {
      // non-fatal; queued
    }

    res.json(genericOk);
  });

  router.post('/forgot-password', strictAuthRateLimit, async (req, res) => {
    const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
    if (!rawEmail || !isValidEmail(rawEmail)) {
      res.status(400).json({ error: 'Please enter a valid email address.' });
      return;
    }

    const cleanEmail = normalizeEmail(rawEmail);
    const genericMsg =
      'If an account exists for that email address, a password reset link has been sent (valid for 30 minutes).';

    const customer = await db.models.Customer.findOne(
      { email: cleanEmail },
      { id: 1, name: 1, email: 1, role: 1, _id: 0 }
    ).lean();

    if (!customer || customer.role === 'admin') {
      res.json({ message: genericMsg });
      return;
    }

    const now = new Date().toISOString();
    await db.models.PasswordResetToken.updateMany(
      { customerId: customer.id, usedAt: null },
      { $set: { usedAt: now } }
    );

    const { raw, hash } = generateSecureToken(32);
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();
    await db.models.PasswordResetToken.create({
      id: `prtok_${crypto.randomUUID()}`,
      customerId: customer.id,
      tokenHash: hash,
      expiresAt,
      createdAt: now,
    });

    const resetBaseUrl = getRequestOrigin(req, config.appUrl);
    try {
      await emailService.sendPasswordResetEmail(customer, raw, resetBaseUrl);
    } catch {
      // queued
    }

    res.json({ message: genericMsg });
  });

  router.get('/reset-password/validate', authRateLimit, async (req, res) => {
    const rawToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    if (!rawToken) {
      res.json({ valid: false, error: 'Missing password reset token.' });
      return;
    }
    const tokenHash = hashToken(rawToken);
    const row = await db.models.PasswordResetToken.findOne({ tokenHash }).lean();

    if (!row) {
      res.json({ valid: false, error: 'Invalid password reset link.' });
      return;
    }
    if (row.usedAt) {
      res.json({ valid: false, error: 'This password reset link has already been used.' });
      return;
    }
    if (new Date(row.expiresAt).getTime() <= Date.now()) {
      res.json({ valid: false, error: 'This password reset link has expired (30-minute limit).' });
      return;
    }

    res.json({ valid: true });
  });

  router.post('/reset-password', strictAuthRateLimit, async (req, res) => {
    const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    const confirmPassword = typeof req.body?.confirmPassword === 'string' ? req.body.confirmPassword : '';

    if (!rawToken) {
      res.status(400).json({ error: 'Reset token is required.' });
      return;
    }
    if (password !== confirmPassword) {
      res.status(400).json({ error: 'Passwords do not match.' });
      return;
    }
    const strength = validatePasswordStrength(password);
    if (!strength.valid) {
      res.status(400).json({
        error:
          'Password must be at least 8 characters and include uppercase, lowercase, a number, and a special character.',
      });
      return;
    }

    const tokenHash = hashToken(rawToken);
    const tokenRow = await db.models.PasswordResetToken.findOne({ tokenHash }).lean();

    if (!tokenRow || tokenRow.usedAt) {
      res.status(400).json({ error: 'This password reset link is invalid or has already been used.' });
      return;
    }
    if (new Date(tokenRow.expiresAt).getTime() <= Date.now()) {
      res.status(400).json({ error: 'This password reset link has expired. Please request a new one.' });
      return;
    }

    const cust = await db.models.Customer.findOne({ id: tokenRow.customerId }).lean();
    if (!cust) {
      res.status(400).json({ error: 'Account not found.' });
      return;
    }

    const now = new Date().toISOString();
    const newHash = await hashPassword(password);

    await db.models.PasswordResetToken.updateOne({ id: tokenRow.id }, { $set: { usedAt: now } });
    await db.models.Customer.updateOne(
      { id: tokenRow.customerId },
      { $set: { passwordHash: newHash, failedLoginAttempts: 0, lockedUntil: null, updatedAt: now } }
    );
    await db.models.Session.updateMany(
      { customerId: tokenRow.customerId, revokedAt: null },
      { $set: { revokedAt: now } }
    );
    clearSessionCookie(res, config);

    await createCustomerNotification(db, {
      customerId: tokenRow.customerId,
      type: 'account_security',
      title: 'Password Reset Successful',
      message: 'Your password has been updated and all prior sessions were signed out.',
    });

    try {
      await emailService.sendPasswordChangedEmail({
        id: tokenRow.customerId,
        name: cust.name,
        email: cust.email,
      });
    } catch {
      // queued
    }

    res.json({
      message: 'Your password has been updated. All existing sessions were signed out; please sign in again.',
    });
  });

  async function upsertGoogleCustomerAccount(
    profile: VerifiedGoogleIdentity,
    req: any,
    method: 'google_oauth_login' | 'google_one_tap_login'
  ): Promise<
    | { ok: true; customer: any; defaultAddr: any; isNewUser: boolean }
    | { ok: false; status: number; code: string; error: string }
  > {
    const cleanEmail = normalizeEmail(profile.email);
    const now = new Date().toISOString();

    let existing = await db.models.Customer.findOne({ googleId: profile.sub }).lean();
    if (!existing) {
      const byEmail = await db.models.Customer.findOne({ email: cleanEmail }).lean();
      if (byEmail) {
        if (!profile.emailVerified) {
          return {
            ok: false,
            status: 401,
            code: 'google_email_unverified',
            error: 'A verified Google email address is required to link with an existing account.',
          };
        }
        if (byEmail.googleId && byEmail.googleId !== profile.sub) {
          return {
            ok: false,
            status: 409,
            code: 'google_account_conflict',
            error: 'This email is already connected to a different Google account.',
          };
        }
        existing = byEmail;
      }
    }

    if (existing) {
      if (existing.role === 'admin') {
        return {
          ok: false,
          status: 403,
          code: 'admin_otp_required',
          error: 'Administrator accounts must sign in using Email OTP on the Admin Portal.',
        };
      }
      if (existing.isActive === false) {
        return {
          ok: false,
          status: 403,
          code: 'account_deactivated',
          error: 'This account has been deactivated. Contact the Super Admin for assistance.',
        };
      }

      const isFirstGoogleLink = !existing.googleId;
      const wasOneTimeWithoutGoogle = Boolean(existing.isOneTime && isFirstGoogleLink);
      const wasEmailAccountConnectingGoogle = Boolean(
        isFirstGoogleLink && !existing.isOneTime && existing.passwordHash
      );
      const shouldSendWelcome =
        wasOneTimeWithoutGoogle || (wasEmailAccountConnectingGoogle && !existing.emailVerified);

      const nextUpdates: Record<string, unknown> = {
        googleId: existing.googleId || profile.sub,
        googleLinkedAt: existing.googleLinkedAt || (isFirstGoogleLink ? now : null),
        emailVerified: profile.emailVerified ? true : existing.emailVerified,
        emailVerifiedAt: existing.emailVerifiedAt || (profile.emailVerified ? now : null),
        ...(wasOneTimeWithoutGoogle ? { isOneTime: false, source: 'google' } : {}),
        failedLoginAttempts: 0,
        lockedUntil: null,
        updatedAt: now,
      };
      if (!existing.profilePicture && profile.picture) {
        nextUpdates.profilePicture = profile.picture;
      }
      await db.models.Customer.updateOne({ id: existing.id }, { $set: nextUpdates });
      existing = await db.models.Customer.findOne({ id: existing.id }).lean();

      if (wasEmailAccountConnectingGoogle) {
        await createCustomerNotification(db, {
          customerId: existing!.id,
          type: 'account_security',
          title: 'Google Account Connected',
          message:
            'Your Google account is now connected to your existing Seth And Sons DryFruits profile. You can sign in anytime using either Google or your email & password.',
        });
        await createAdminNotification(db, {
          type: 'customer_google_linked',
          title: `Google Connected to Existing User: ${existing!.name}`,
          message: `${existing!.name} (${existing!.email}) previously registered via email and just connected their Google account.`,
          severity: 'info',
          entityType: 'customer',
          entityId: existing!.id,
        });
      }

      if (wasOneTimeWithoutGoogle) {
        await createCustomerNotification(db, {
          customerId: existing!.id,
          type: 'account_security',
          title: 'Welcome to Seth And Sons DryFruits',
          message: 'Your Google account is now linked and verified. Explore direct Jammu & Kashmir harvests anytime.',
        });
      }

      if (shouldSendWelcome) {
        try {
          await emailService.sendWelcomeEmail(
            { id: existing!.id, name: existing!.name, email: existing!.email },
            getRequestOrigin(req, config.appUrl)
          );
        } catch {
          // non-fatal welcome email failure
        }
      }

      const defaultAddr =
        (await db.models.CustomerAddress.findOne({ customerId: existing!.id, isDefault: true }).lean()) ||
        (await db.models.CustomerAddress.findOne({ customerId: existing!.id }).sort({ createdAt: -1 }).lean());

      await logAudit(db, {
        actorId: existing!.id,
        actorEmail: existing!.email,
        action: method,
        entityType: 'customer',
        entityId: existing!.id,
        details: {
          isNewUser: wasOneTimeWithoutGoogle,
          googleAccountLinked: isFirstGoogleLink,
          linkedToExistingEmailAccount: wasEmailAccountConnectingGoogle,
        },
        ipAddress: req.ip || '',
      });

      return {
        ok: true,
        customer: existing,
        defaultAddr,
        isNewUser: wasOneTimeWithoutGoogle,
      };
    }

    const custId = `cust_${crypto.randomUUID()}`;
    const displayName = profile.name || cleanEmail.split('@')[0];
    const createdDoc = await db.models.Customer.create({
      id: custId,
      name: displayName,
      email: cleanEmail,
      emailVerified: Boolean(profile.emailVerified),
      emailVerifiedAt: profile.emailVerified ? now : null,
      phone: '',
      passwordHash: '',
      role: 'customer',
      source: 'google',
      isActive: true,
      profilePicture: profile.picture || null,
      tier: 'Privileged Patron',
      loyaltyPoints: 0,
      marketingConsent: false,
      emailPreferences: DEFAULT_EMAIL_PREFERENCES,
      googleId: profile.sub,
      googleLinkedAt: now,
      createdAt: now,
      updatedAt: now,
    });
    const createdObj = createdDoc.toObject ? createdDoc.toObject() : createdDoc;

    await createAdminNotification(db, {
      type: 'new_customer',
      title: `New Customer Registered via Google: ${displayName}`,
      message: `${displayName} (${cleanEmail}) joined via Google Sign-In.`,
      severity: 'info',
      entityType: 'customer',
      entityId: custId,
    });

    await createCustomerNotification(db, {
      customerId: custId,
      type: 'account_security',
      title: 'Welcome to Seth And Sons DryFruits',
      message: `Welcome ${displayName}! Your Google account is ready. Add a delivery address in Account to unlock city-specific dispatch options.`,
    });

    try {
      await emailService.sendWelcomeEmail(
        { id: custId, name: displayName, email: cleanEmail },
        getRequestOrigin(req, config.appUrl)
      );
    } catch {
      // non-fatal welcome email failure
    }

    await logAudit(db, {
      actorId: custId,
      actorEmail: cleanEmail,
      action: method,
      entityType: 'customer',
      entityId: custId,
      details: { isNewUser: true },
      ipAddress: req.ip || '',
    });

    return { ok: true, customer: createdObj, defaultAddr: null, isNewUser: true };
  }

  async function linkGoogleAccountToCustomer(
    customerId: string,
    profile: VerifiedGoogleIdentity,
    req: any,
    method: 'google_profile_link' | 'google_oauth_link'
  ): Promise<
    | { ok: true; customer: any; defaultAddr: any; alreadyConnected: boolean }
    | { ok: false; status: number; code: string; error: string }
  > {
    const current = await db.models.Customer.findOne({ id: customerId }).lean();
    if (!current) {
      return {
        ok: false,
        status: 404,
        code: 'account_not_found',
        error: 'Account not found.',
      };
    }
    if (current.role === 'admin') {
      return {
        ok: false,
        status: 403,
        code: 'admin_otp_required',
        error: 'Administrator accounts use Email OTP only.',
      };
    }
    if (current.isActive === false) {
      return {
        ok: false,
        status: 403,
        code: 'account_deactivated',
        error: 'This account has been deactivated.',
      };
    }
    if (!profile.emailVerified) {
      return {
        ok: false,
        status: 401,
        code: 'google_email_unverified',
        error: 'A verified Google email address is required to connect your Google account.',
      };
    }

    if (current.googleId) {
      if (current.googleId === profile.sub) {
        const defaultAddr =
          (await db.models.CustomerAddress.findOne({ customerId, isDefault: true }).lean()) ||
          (await db.models.CustomerAddress.findOne({ customerId }).sort({ createdAt: -1 }).lean());
        return { ok: true, customer: current, defaultAddr, alreadyConnected: true };
      }
      return {
        ok: false,
        status: 409,
        code: 'google_already_connected',
        error: 'Your profile is already connected to a Google account.',
      };
    }

    const otherBySub = await db.models.Customer.findOne({
      googleId: profile.sub,
      id: { $ne: customerId },
    }).lean();
    if (otherBySub) {
      return {
        ok: false,
        status: 409,
        code: 'google_account_conflict',
        error: 'This Google account is already connected to another Seth And Sons DryFruits account.',
      };
    }

    const cleanGoogleEmail = normalizeEmail(profile.email);
    const otherByEmail = await db.models.Customer.findOne({
      email: cleanGoogleEmail,
      id: { $ne: customerId },
    }).lean();
    if (otherByEmail) {
      return {
        ok: false,
        status: 409,
        code: 'google_email_conflict',
        error: 'That Google email belongs to a separate Seth And Sons DryFruits account.',
      };
    }

    const now = new Date().toISOString();
    const sameEmail = cleanGoogleEmail === normalizeEmail(current.email);
    const shouldVerifyAndWelcome = sameEmail && !current.emailVerified;

    const nextUpdates: Record<string, unknown> = {
      googleId: profile.sub,
      googleLinkedAt: current.googleLinkedAt || now,
      updatedAt: now,
    };
    if (sameEmail && profile.emailVerified && !current.emailVerified) {
      nextUpdates.emailVerified = true;
      nextUpdates.emailVerifiedAt = current.emailVerifiedAt || now;
    }
    if (!current.profilePicture && profile.picture) {
      nextUpdates.profilePicture = profile.picture;
    }

    await db.models.Customer.updateOne({ id: customerId }, { $set: nextUpdates });
    const updated = await db.models.Customer.findOne({ id: customerId }).lean();
    const targetCustomer = updated || { ...current, ...nextUpdates };

    await createCustomerNotification(db, {
      customerId,
      type: 'account_security',
      title: 'Google Account Connected',
      message:
        'Your Google account is now connected to your Seth And Sons DryFruits profile. You can sign in anytime using either Google or your email & password.',
    });
    await createAdminNotification(db, {
      type: 'customer_google_linked',
      title: `Google Connected to Existing User: ${targetCustomer.name}`,
      message: `${targetCustomer.name} (${targetCustomer.email}) connected their Google account from their Profile settings.`,
      severity: 'info',
      entityType: 'customer',
      entityId: customerId,
    });

    if (shouldVerifyAndWelcome) {
      try {
        await emailService.sendWelcomeEmail(
          { id: targetCustomer.id, name: targetCustomer.name, email: targetCustomer.email },
          getRequestOrigin(req, config.appUrl)
        );
      } catch {
        // non-fatal welcome email failure
      }
    }

    await logAudit(db, {
      actorId: customerId,
      actorEmail: targetCustomer.email,
      action: method,
      entityType: 'customer',
      entityId: customerId,
      details: {
        googleAccountLinked: true,
        linkedFromProfile: true,
        sameEmail,
      },
      ipAddress: req.ip || '',
    });

    const defaultAddr =
      (await db.models.CustomerAddress.findOne({ customerId, isDefault: true }).lean()) ||
      (await db.models.CustomerAddress.findOne({ customerId }).sort({ createdAt: -1 }).lean());

    return { ok: true, customer: targetCustomer, defaultAddr, alreadyConnected: false };
  }

  // Link Google account to the currently signed-in customer profile (ID token flow)
  router.post('/google/link', authRateLimit, async (req, res) => {
    if (!req.user) {
      res.status(401).json({ error: 'Please sign in to connect your Google account.' });
      return;
    }

    const g = resolveGoogleRuntimeConfig();
    if (!g.clientId) {
      res.status(501).json({ error: 'Google Sign-In is not configured on this server.' });
      return;
    }

    const parsed = googleOneTapSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Google credential is required.' });
      return;
    }

    try {
      const identity = await resolveGoogleIdToken(parsed.data.credential, g.clientId);
      const outcome = await linkGoogleAccountToCustomer(req.user.id, identity, req, 'google_profile_link');
      if (!outcome.ok) {
        const errOutcome = outcome as { ok: false; status: number; code: string; error: string };
        res.status(errOutcome.status).json({ error: errOutcome.error, code: errOutcome.code });
        return;
      }

      res.json({
        message: outcome.alreadyConnected
          ? 'This Google account is already connected to your profile.'
          : 'Google account connected to your profile successfully.',
        alreadyConnected: outcome.alreadyConnected,
        user: mapCustomerRow(outcome.customer, outcome.defaultAddr),
      });
    } catch (err) {
      if (err instanceof GoogleTokenVerificationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(401).json({ error: 'Google verification failed. Please try again.' });
    }
  });

  // Google One-Tap Sign-In (verifies signed Google Identity Services JWT credential)
  router.post('/google/one-tap', authRateLimit, async (req, res) => {
    const g = resolveGoogleRuntimeConfig();
    if (!g.clientId) {
      res.status(501).json({ error: 'Google One-Tap Sign-In is not configured on this server.' });
      return;
    }

    const parsed = googleOneTapSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Google credential is required.' });
      return;
    }

    try {
      const identity = await resolveGoogleIdToken(parsed.data.credential, g.clientId);
      const outcome = await upsertGoogleCustomerAccount(identity, req, 'google_one_tap_login');
      if (!outcome.ok) {
        const errOutcome = outcome as { ok: false; status: number; code: string; error: string };
        res.status(errOutcome.status).json({ error: errOutcome.error, code: errOutcome.code });
        return;
      }

      const rawSession = await createSessionRecord(db, outcome.customer.id, true, req);
      setSessionCookie(res, config, rawSession, true);

      res.json({
        message: outcome.isNewUser
          ? 'Welcome! Your account has been created with Google.'
          : 'Signed in with Google successfully.',
        user: mapCustomerRow(outcome.customer, outcome.defaultAddr),
        isNewUser: outcome.isNewUser,
      });
    } catch (err) {
      if (err instanceof GoogleTokenVerificationError) {
        res.status(err.statusCode).json({ error: err.message });
        return;
      }
      res.status(401).json({ error: 'Google One-Tap verification failed. Please try again.' });
    }
  });

  // Google Identity Services ux_mode="redirect" callback (double-submit g_csrf_token + RS256 ID token)
  router.post('/google/gsi-redirect', authRateLimit, async (req, res) => {
    const g = resolveGoogleRuntimeConfig();
    const appOrigin = getRequestOrigin(req, config.appUrl);
    if (!g.clientId) {
      res.redirect(303, `${appOrigin}/login?error=oauth_not_configured`);
      return;
    }

    const csrfCookie = typeof req.cookies?.g_csrf_token === 'string' ? req.cookies.g_csrf_token : '';
    const csrfBody = typeof req.body?.g_csrf_token === 'string' ? req.body.g_csrf_token : '';
    if (!csrfCookie || !csrfBody || csrfCookie.length < 8) {
      res.redirect(303, `${appOrigin}/login?error=oauth_state_mismatch`);
      return;
    }
    try {
      const a = Buffer.from(csrfCookie, 'utf8');
      const b = Buffer.from(csrfBody, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.redirect(303, `${appOrigin}/login?error=oauth_state_mismatch`);
        return;
      }
    } catch {
      res.redirect(303, `${appOrigin}/login?error=oauth_state_mismatch`);
      return;
    }

    const credential = typeof req.body?.credential === 'string' ? req.body.credential.trim() : '';
    if (!credential) {
      res.redirect(303, `${appOrigin}/login?error=oauth_token_failed`);
      return;
    }

    try {
      const identity = await resolveGoogleIdToken(credential, g.clientId);
      const outcome = await upsertGoogleCustomerAccount(identity, req, 'google_one_tap_login');
      if (!outcome.ok) {
        const errOutcome = outcome as { ok: false; status: number; code: string; error: string };
        res.redirect(303, `${appOrigin}/login?error=${encodeURIComponent(errOutcome.code)}`);
        return;
      }

      const rawSession = await createSessionRecord(db, outcome.customer.id, true, req);
      setSessionCookie(res, config, rawSession, true);
      res.redirect(303, `${appOrigin}/account`);
    } catch {
      res.redirect(303, `${appOrigin}/login?error=oauth_failed`);
    }
  });

  // Google OAuth 2.0
  router.get('/google', (req, res) => {
    const g = resolveGoogleRuntimeConfig();
    const appOrigin = getRequestOrigin(req, config.appUrl);
    const isLinkIntent = req.query.intent === 'link';

    if (!g.clientId || !g.clientSecret) {
      if (isLinkIntent) {
        res.redirect(`${appOrigin}/account?tab=profile&google_error=oauth_not_configured`);
        return;
      }
      res.status(501).json({ error: 'Google OAuth is not configured on this server.' });
      return;
    }

    if (isLinkIntent) {
      if (!req.user) {
        res.redirect(`${appOrigin}/login?error=login_required_to_link`);
        return;
      }
      if (req.user.role === 'admin') {
        res.redirect(`${appOrigin}/account?tab=profile&google_error=admin_otp_required`);
        return;
      }
    }

    const isHttps = Boolean(req.secure || req.get('x-forwarded-proto') === 'https');
    const state = crypto.randomBytes(20).toString('hex');
    res.cookie('as_oauth_state', state, {
      httpOnly: true,
      sameSite: 'lax',
      secure: config.isProduction && isHttps,
      maxAge: 10 * 60 * 1000,
    });

    if (isLinkIntent && req.user) {
      res.cookie(
        'as_oauth_intent',
        signOAuthLinkCookie(state, req.user.id, config.cookieSecret),
        {
          httpOnly: true,
          sameSite: 'lax',
          secure: config.isProduction && isHttps,
          maxAge: 10 * 60 * 1000,
        }
      );
    } else {
      res.clearCookie('as_oauth_intent');
    }

    const params = new URLSearchParams({
      client_id: g.clientId,
      redirect_uri: g.redirectUri,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      access_type: 'online',
      prompt: 'select_account',
    });

    res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
  });

  router.get('/google/callback', async (req, res) => {
    const g = resolveGoogleRuntimeConfig();
    const appOrigin = getRequestOrigin(req, config.appUrl);
    const rawIntentCookie = req.cookies?.as_oauth_intent as string | undefined;
    res.clearCookie('as_oauth_intent');

    if (!g.clientId || !g.clientSecret) {
      res.redirect(`${appOrigin}/login?error=oauth_not_configured`);
      return;
    }

    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const expectedState = req.cookies?.as_oauth_state as string | undefined;
    res.clearCookie('as_oauth_state');

    const linkCustomerId =
      rawIntentCookie && state && expectedState && state === expectedState
        ? verifyOAuthLinkCookie(rawIntentCookie, expectedState, config.cookieSecret)
        : null;
    const isLinkFlow = Boolean(linkCustomerId);
    const errorRedirectBase = isLinkFlow
      ? `${appOrigin}/account?tab=profile&google_error=`
      : `${appOrigin}/login?error=`;

    if (!code || !state || !expectedState || state !== expectedState) {
      res.redirect(`${appOrigin}/login?error=oauth_state_mismatch`);
      return;
    }

    if (isLinkFlow && (!req.user || req.user.id !== linkCustomerId)) {
      res.redirect(`${appOrigin}/account?tab=profile&google_error=link_session_mismatch`);
      return;
    }

    try {
      const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: g.clientId,
          client_secret: g.clientSecret,
          redirect_uri: g.redirectUri,
          grant_type: 'authorization_code',
        }),
      });
      const tokenJson = (await tokenRes.json()) as { access_token?: string };
      if (!tokenJson.access_token) {
        res.redirect(`${errorRedirectBase}oauth_token_failed`);
        return;
      }

      const profileRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      });
      const profile = (await profileRes.json()) as {
        sub?: string;
        email?: string;
        name?: string;
        picture?: string;
        email_verified?: boolean;
      };

      if (!profile.email || !profile.sub) {
        res.redirect(`${errorRedirectBase}oauth_profile_incomplete`);
        return;
      }

      if (linkCustomerId) {
        const linkOutcome = await linkGoogleAccountToCustomer(
          linkCustomerId,
          {
            sub: profile.sub,
            email: profile.email,
            emailVerified: Boolean(profile.email_verified),
            name: profile.name || '',
            picture: profile.picture || null,
          },
          req,
          'google_oauth_link'
        );
        if (!linkOutcome.ok) {
          const errOutcome = linkOutcome as { ok: false; status: number; code: string; error: string };
          res.redirect(`${appOrigin}/account?tab=profile&google_error=${encodeURIComponent(errOutcome.code)}`);
          return;
        }
        res.redirect(`${appOrigin}/account?tab=profile&google_linked=1`);
        return;
      }

      const outcome = await upsertGoogleCustomerAccount(
        {
          sub: profile.sub,
          email: profile.email,
          emailVerified: Boolean(profile.email_verified),
          name: profile.name || '',
          picture: profile.picture || null,
        },
        req,
        'google_oauth_login'
      );
      if (!outcome.ok) {
        const errOutcome = outcome as { ok: false; status: number; code: string; error: string };
        res.redirect(`${appOrigin}/login?error=${encodeURIComponent(errOutcome.code)}`);
        return;
      }

      const rawSession = await createSessionRecord(db, outcome.customer.id, true, req);
      setSessionCookie(res, config, rawSession, true);
      res.redirect(`${appOrigin}/account`);
    } catch {
      res.redirect(`${errorRedirectBase}oauth_failed`);
    }
  });

  return router;
}
