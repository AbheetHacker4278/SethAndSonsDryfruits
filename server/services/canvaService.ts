import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../config.ts';
import type { MongoDatabase } from '../db/mongo.ts';

export const CANVA_AUTHORIZE_URL = 'https://www.canva.com/api/oauth/authorize';
export const CANVA_API_BASE = 'https://api.canva.com/rest/v1';
export const CANVA_REQUIRED_SCOPES = 'asset:read asset:write';

const CANVA_TOKEN_SETTING_KEY = 'canva_oauth_token';
const CANVA_USAGE_SETTING_KEY = 'canva_usage_metrics';
const CANVA_PENDING_STATE_PREFIX = 'canva_oauth_pending_';
const PENDING_STATE_TTL_MS = 10 * 60 * 1000;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;

export type CanvaFetch = typeof fetch;

export type CanvaAspectRatio = 'square' | 'landscape' | 'portrait';

export class CanvaServiceError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'CanvaServiceError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

interface StoredCanvaTokenPayload {
  accessTokenEnc: string;
  refreshTokenEnc: string | null;
  scope: string;
  expiresAt: string;
  connectedByAdminId: string;
  connectedAt: string;
}

interface PendingCanvaStatePayload {
  codeVerifier: string;
  adminId: string;
  returnOrigin: string;
  returnPath?: string;
  expiresAt: string;
}

export interface CanvaUsageMetrics {
  monthKey: string;
  monthlyGenerations: number;
  totalGenerations: number;
  totalAssetUploads: number;
  totalSavedToStorefront: number;
  lastGeneratedAt: string | null;
  lastSavedAt: string | null;
  quotaStatus: 'ok' | 'quota_exceeded' | 'rate_limited';
  lastQuotaError: string | null;
  lastQuotaErrorAt: string | null;
  monthlyBudgetLimit: number | null;
}

export interface CanvaAccountProbeResult {
  reachable: boolean;
  userId: string | null;
  teamId: string | null;
  capabilities: string[];
  probeError: string | null;
}

export interface CanvaStatusSummary {
  configured: boolean;
  connected: boolean;
  redirectUri: string;
  scope: string | null;
  connectedAt: string | null;
  expiresAt: string | null;
  requiredEnvVars: string[];
}

export interface CanvaRedesignResult {
  canvaImageUrl: string;
  previewDataUrl: string;
  mimeType: string;
  width: number | null;
  height: number | null;
  canvaAssetId: string | null;
  sourceAssetId: string;
  prompt: string;
  aspectRatio: CanvaAspectRatio;
}

function getEncryptionKey(secret: string): Buffer {
  return crypto.createHash('sha256').update(secret || 'canva-token-fallback-key').digest();
}

function encryptText(plain: string, secret: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getEncryptionKey(secret), iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

function decryptText(payload: string, secret: string): string {
  const [ivB64, tagB64, dataB64] = payload.split('.');
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error('Invalid encrypted Canva token payload.');
  }
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    getEncryptionKey(secret),
    Buffer.from(ivB64, 'base64')
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]);
  return plain.toString('utf8');
}

function isDisallowedNetworkHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (lower === 'localhost' || lower.endsWith('.local') || lower.endsWith('.internal')) return true;
  if (/^127\./.test(lower) || /^10\./.test(lower) || /^0\./.test(lower)) return true;
  if (/^169\.254\./.test(lower)) return true;
  if (/^192\.168\./.test(lower)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(lower)) return true;
  if (lower === '::1' || lower.startsWith('fe80:') || lower.startsWith('fc00:') || lower.startsWith('fd')) {
    return true;
  }
  return false;
}

export function isAllowedCanvaDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'canva.com' ||
      host.endsWith('.canva.com') ||
      host === 'canva-static.com' ||
      host.endsWith('.canva-static.com')
    );
  } catch {
    return false;
  }
}

function inferImageExtension(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  return 'jpg';
}

function sanitizeAssetFilename(name: string, mimeType: string): string {
  const ext = inferImageExtension(mimeType);
  const base = path
    .basename(name || `product.${ext}`)
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/\.[^.]+$/, '');
  const trimmedBase = (base || 'product').slice(0, 42);
  return `${trimmedBase}.${ext}`;
}

export function generatePkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = crypto.randomBytes(64).toString('base64url');
  const codeChallenge = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
  return { codeVerifier, codeChallenge };
}

export function normalizeCanvaReturnOrigin(rawOrigin: string, config: AppConfig): string {
  const fallback = config.adminUrl;
  try {
    const parsed = new URL(rawOrigin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return fallback;
    const allowedHosts = new Set<string>(['localhost', '127.0.0.1']);
    try {
      allowedHosts.add(new URL(config.adminUrl).hostname);
    } catch { }
    try {
      allowedHosts.add(new URL(config.appUrl).hostname);
    } catch { }
    if (allowedHosts.has(parsed.hostname)) {
      return `${parsed.protocol}//${parsed.host}`;
    }
  } catch { }
  return fallback;
}

export function normalizeCanvaReturnPath(rawPath: unknown): string {
  const s = typeof rawPath === 'string' ? rawPath.trim() : '';
  if (!s || !s.startsWith('/') || s.startsWith('//')) return '/products';
  const pathOnly = s.split('?')[0].split('#')[0];
  if (pathOnly === '/admin/connected-apps' || pathOnly === '/admin/products' || pathOnly === '/products') {
    return pathOnly;
  }
  return '/products';
}

function getCurrentMonthKey(d = new Date()): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function normalizeUsageMetrics(raw: Partial<CanvaUsageMetrics> | null | undefined): CanvaUsageMetrics {
  const currentMonth = getCurrentMonthKey();
  const sameMonth = raw?.monthKey === currentMonth;
  return {
    monthKey: currentMonth,
    monthlyGenerations: sameMonth ? Math.max(0, Number(raw?.monthlyGenerations || 0)) : 0,
    totalGenerations: Math.max(0, Number(raw?.totalGenerations || 0)),
    totalAssetUploads: Math.max(0, Number(raw?.totalAssetUploads || 0)),
    totalSavedToStorefront: Math.max(0, Number(raw?.totalSavedToStorefront || 0)),
    lastGeneratedAt: typeof raw?.lastGeneratedAt === 'string' ? raw.lastGeneratedAt : null,
    lastSavedAt: typeof raw?.lastSavedAt === 'string' ? raw.lastSavedAt : null,
    quotaStatus:
      raw?.quotaStatus === 'quota_exceeded' || raw?.quotaStatus === 'rate_limited'
        ? raw.quotaStatus
        : 'ok',
    lastQuotaError: typeof raw?.lastQuotaError === 'string' ? raw.lastQuotaError : null,
    lastQuotaErrorAt: typeof raw?.lastQuotaErrorAt === 'string' ? raw.lastQuotaErrorAt : null,
    monthlyBudgetLimit:
      typeof raw?.monthlyBudgetLimit === 'number' && Number.isFinite(raw.monthlyBudgetLimit) && raw.monthlyBudgetLimit > 0
        ? Math.round(raw.monthlyBudgetLimit)
        : null,
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; message?: string; code?: string };
  const msg = String(e.message || '').toLowerCase();
  return (
    e.name === 'TimeoutError' ||
    e.name === 'AbortError' ||
    e.code === 'ETIMEDOUT' ||
    e.code === 'UND_ERR_CONNECT_TIMEOUT' ||
    e.code === 'UND_ERR_HEADERS_TIMEOUT' ||
    e.code === 'UND_ERR_BODY_TIMEOUT' ||
    msg.includes('aborted due to timeout') ||
    msg.includes('timed out')
  );
}

export function createCanvaService(
  db: MongoDatabase,
  config: AppConfig,
  opts?: { fetchImpl?: CanvaFetch; pollIntervalMs?: number; maxPollAttempts?: number }
) {
  const httpFetch: CanvaFetch = opts?.fetchImpl || fetch;
  const pollIntervalMs = opts?.pollIntervalMs ?? 1500;
  const maxPollAttempts = opts?.maxPollAttempts ?? 40;

  function isConfigured(): boolean {
    return Boolean(config.canvaClientId && config.canvaClientSecret);
  }

  function getBasicAuthHeader(): string {
    return `Basic ${Buffer.from(`${config.canvaClientId}:${config.canvaClientSecret}`).toString('base64')}`;
  }

  async function fetchWithTimeout(
    url: string,
    init: RequestInit,
    optsFetch: { timeoutMs: number; retries?: number; stageCode: string; stageLabel: string }
  ): Promise<Response> {
    const attempts = 1 + Math.max(0, optsFetch.retries ?? 0);
    let lastErr: unknown;
    for (let i = 0; i < attempts; i += 1) {
      try {
        return await httpFetch(url, {
          ...init,
          signal: AbortSignal.timeout(optsFetch.timeoutMs),
        });
      } catch (err) {
        lastErr = err;
        if (i < attempts - 1 && (isTimeoutError(err) || err instanceof TypeError)) {
          await sleep(400 * (i + 1));
          continue;
        }
        break;
      }
    }
    if (isTimeoutError(lastErr)) {
      throw new CanvaServiceError(
        504,
        optsFetch.stageCode,
        `Timed out while ${optsFetch.stageLabel} (${Math.round(optsFetch.timeoutMs / 1000)}s). Please retry.`
      );
    }
    throw lastErr;
  }

  async function getStatus(): Promise<CanvaStatusSummary> {
    const configured = isConfigured();
    const row = await db.models.SiteSetting.findOne({ key: CANVA_TOKEN_SETTING_KEY }).lean();
    const stored = (row?.value || null) as StoredCanvaTokenPayload | null;
    const hasToken = Boolean(stored?.accessTokenEnc);
    return {
      configured,
      connected: Boolean(configured && hasToken),
      redirectUri: config.canvaRedirectUri,
      scope: hasToken ? stored?.scope || null : null,
      connectedAt: hasToken ? stored?.connectedAt || null : null,
      expiresAt: hasToken ? stored?.expiresAt || null : null,
      requiredEnvVars: ['CANVA_CLIENT_ID', 'CANVA_CLIENT_SECRET', 'CANVA_REDIRECT_URI'],
    };
  }

  async function createAuthorizeSession(
    adminId: string,
    requestOrigin: string,
    requestPath = '/products'
  ): Promise<{
    authorizeUrl: string;
    state: string;
    redirectUri: string;
  }> {
    if (!isConfigured()) {
      throw new CanvaServiceError(
        503,
        'CANVA_NOT_CONFIGURED',
        'Canva integration requires CANVA_CLIENT_ID and CANVA_CLIENT_SECRET on the server.'
      );
    }

    const { codeVerifier, codeChallenge } = generatePkcePair();
    const state = crypto.randomBytes(24).toString('base64url');
    const returnOrigin = normalizeCanvaReturnOrigin(requestOrigin, config);
    const returnPath = normalizeCanvaReturnPath(requestPath);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + PENDING_STATE_TTL_MS).toISOString();

    const payload: PendingCanvaStatePayload = {
      codeVerifier,
      adminId,
      returnOrigin,
      returnPath,
      expiresAt,
    };

    await db.models.SiteSetting.updateOne(
      { key: `${CANVA_PENDING_STATE_PREFIX}${state}` },
      {
        $set: {
          key: `${CANVA_PENDING_STATE_PREFIX}${state}`,
          value: payload,
          updatedAt: now.toISOString(),
        },
      },
      { upsert: true }
    );

    const params = new URLSearchParams({
      code_challenge: codeChallenge,
      code_challenge_method: 's256',
      scope: CANVA_REQUIRED_SCOPES,
      response_type: 'code',
      client_id: config.canvaClientId,
      redirect_uri: config.canvaRedirectUri,
      state,
    });

    return {
      authorizeUrl: `${CANVA_AUTHORIZE_URL}?${params.toString()}`,
      state,
      redirectUri: config.canvaRedirectUri,
    };
  }

  async function exchangeToken(bodyParams: Record<string, string>) {
    const tokenRes = await fetchWithTimeout(
      `${CANVA_API_BASE}/oauth/token`,
      {
        method: 'POST',
        headers: {
          Authorization: getBasicAuthHeader(),
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams(bodyParams).toString(),
      },
      {
        timeoutMs: 30_000,
        retries: 1,
        stageCode: 'CANVA_TOKEN_TIMEOUT',
        stageLabel: 'connecting to Canva OAuth server',
      }
    );

    const data = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      error?: string;
      error_description?: string;
    };

    if (!tokenRes.ok || !data.access_token) {
      throw new CanvaServiceError(
        401,
        'CANVA_TOKEN_ERROR',
        data.error_description || data.error || 'Failed to obtain Canva OAuth access token.'
      );
    }

    return data;
  }

  async function persistTokens(
    tokenData: {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    },
    adminId: string,
    fallbackRefreshEnc: string | null = null
  ) {
    const now = Date.now();
    const expiresInSec = Number(tokenData.expires_in || 14400);
    const payload: StoredCanvaTokenPayload = {
      accessTokenEnc: encryptText(tokenData.access_token, config.cookieSecret),
      refreshTokenEnc: tokenData.refresh_token
        ? encryptText(tokenData.refresh_token, config.cookieSecret)
        : fallbackRefreshEnc,
      scope: tokenData.scope || CANVA_REQUIRED_SCOPES,
      expiresAt: new Date(now + expiresInSec * 1000).toISOString(),
      connectedByAdminId: adminId,
      connectedAt: new Date(now).toISOString(),
    };

    await db.models.SiteSetting.updateOne(
      { key: CANVA_TOKEN_SETTING_KEY },
      {
        $set: {
          key: CANVA_TOKEN_SETTING_KEY,
          value: payload,
          updatedAt: new Date(now).toISOString(),
        },
      },
      { upsert: true }
    );
  }

  async function handleOAuthCallback(
    code: string,
    state: string
  ): Promise<{ returnOrigin: string; returnPath: string }> {
    if (!isConfigured()) {
      throw new CanvaServiceError(503, 'CANVA_NOT_CONFIGURED', 'Canva client credentials are not configured.');
    }
    if (!code || !state) {
      throw new CanvaServiceError(400, 'CANVA_INVALID_CALLBACK', 'Missing Canva authorization code or state.');
    }

    const pendingKey = `${CANVA_PENDING_STATE_PREFIX}${state}`;
    const row = await db.models.SiteSetting.findOne({ key: pendingKey }).lean();
    await db.models.SiteSetting.deleteOne({ key: pendingKey });

    const pending = row?.value as PendingCanvaStatePayload | undefined;
    if (!pending || !pending.codeVerifier) {
      throw new CanvaServiceError(400, 'CANVA_STATE_MISMATCH', 'Canva OAuth session expired or invalid.');
    }
    if (Date.now() > new Date(pending.expiresAt).getTime()) {
      throw new CanvaServiceError(400, 'CANVA_STATE_EXPIRED', 'Canva OAuth session timed out. Please retry.');
    }

    const tokenData = await exchangeToken({
      grant_type: 'authorization_code',
      code,
      code_verifier: pending.codeVerifier,
      redirect_uri: config.canvaRedirectUri,
    });

    await persistTokens(
      {
        access_token: tokenData.access_token!,
        refresh_token: tokenData.refresh_token,
        expires_in: tokenData.expires_in,
        scope: tokenData.scope,
      },
      pending.adminId
    );

    return {
      returnOrigin: pending.returnOrigin,
      returnPath: normalizeCanvaReturnPath(pending.returnPath),
    };
  }

  async function getUsageMetrics(): Promise<CanvaUsageMetrics> {
    const row = await db.models.SiteSetting.findOne({ key: CANVA_USAGE_SETTING_KEY }).lean();
    return normalizeUsageMetrics((row?.value || null) as Partial<CanvaUsageMetrics> | null);
  }

  async function saveUsageMetrics(metrics: CanvaUsageMetrics): Promise<CanvaUsageMetrics> {
    const nowIso = new Date().toISOString();
    await db.models.SiteSetting.updateOne(
      { key: CANVA_USAGE_SETTING_KEY },
      {
        $set: {
          key: CANVA_USAGE_SETTING_KEY,
          value: metrics,
          updatedAt: nowIso,
        },
      },
      { upsert: true }
    );
    return metrics;
  }

  async function recordUsageEvent(
    event:
      | { type: 'asset_upload' }
      | { type: 'generation_success' }
      | { type: 'saved_to_storefront' }
      | { type: 'quota_error'; status: 'quota_exceeded' | 'rate_limited'; message: string }
  ): Promise<CanvaUsageMetrics> {
    const current = await getUsageMetrics();
    const nowIso = new Date().toISOString();
    const next: CanvaUsageMetrics = { ...current };

    if (event.type === 'asset_upload') {
      next.totalAssetUploads += 1;
    } else if (event.type === 'generation_success') {
      next.monthlyGenerations += 1;
      next.totalGenerations += 1;
      next.lastGeneratedAt = nowIso;
      next.quotaStatus = 'ok';
      next.lastQuotaError = null;
      next.lastQuotaErrorAt = null;
    } else if (event.type === 'saved_to_storefront') {
      next.totalSavedToStorefront += 1;
      next.lastSavedAt = nowIso;
    } else if (event.type === 'quota_error') {
      next.quotaStatus = event.status;
      next.lastQuotaError = event.message.slice(0, 240);
      next.lastQuotaErrorAt = nowIso;
    }

    return saveUsageMetrics(next);
  }

  async function setMonthlyBudgetLimit(limit: number | null): Promise<CanvaUsageMetrics> {
    const current = await getUsageMetrics();
    const cleaned =
      typeof limit === 'number' && Number.isFinite(limit) && limit > 0
        ? Math.min(100_000, Math.round(limit))
        : null;
    return saveUsageMetrics({
      ...current,
      monthlyBudgetLimit: cleaned,
    });
  }

  async function probeAccountInfo(): Promise<CanvaAccountProbeResult> {
    if (!isConfigured()) {
      return {
        reachable: false,
        userId: null,
        teamId: null,
        capabilities: [],
        probeError: 'Canva credentials not configured.',
      };
    }

    let accessToken = '';
    try {
      accessToken = await getValidAccessToken();
    } catch (err) {
      return {
        reachable: false,
        userId: null,
        teamId: null,
        capabilities: [],
        probeError: err instanceof Error ? err.message : 'Canva account is not connected.',
      };
    }

    try {
      const meRes = await httpFetch(`${CANVA_API_BASE}/users/me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(4500),
      });
      const meJson = (await meRes.json().catch(() => ({}))) as {
        team_user?: { user_id?: string; team_id?: string };
        user_id?: string;
        team_id?: string;
        message?: string;
      };

      if (!meRes.ok) {
        return {
          reachable: false,
          userId: null,
          teamId: null,
          capabilities: [],
          probeError: meJson.message || `Canva /users/me returned HTTP ${meRes.status}`,
        };
      }

      const userId = meJson.team_user?.user_id || meJson.user_id || null;
      const teamId = meJson.team_user?.team_id || meJson.team_id || null;

      let capabilities: string[] = [];
      try {
        const capRes = await httpFetch(`${CANVA_API_BASE}/users/me/capabilities`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(3500),
        });
        if (capRes.ok) {
          const capJson = (await capRes.json().catch(() => ({}))) as { capabilities?: unknown };
          if (Array.isArray(capJson.capabilities)) {
            capabilities = capJson.capabilities.filter((c): c is string => typeof c === 'string');
          }
        }
      } catch {
        // Optional capabilities lookup failed cleanly
      }

      return {
        reachable: true,
        userId,
        teamId,
        capabilities,
        probeError: null,
      };
    } catch (err) {
      return {
        reachable: false,
        userId: null,
        teamId: null,
        capabilities: [],
        probeError: err instanceof Error ? err.message : 'Failed reaching Canva Connect API.',
      };
    }
  }

  async function disconnect(): Promise<void> {
    await db.models.SiteSetting.deleteOne({ key: CANVA_TOKEN_SETTING_KEY });
  }

  async function getValidAccessToken(): Promise<string> {
    if (!isConfigured()) {
      throw new CanvaServiceError(
        503,
        'CANVA_NOT_CONFIGURED',
        'Set CANVA_CLIENT_ID and CANVA_CLIENT_SECRET to enable Canva image redesign.'
      );
    }

    const row = await db.models.SiteSetting.findOne({ key: CANVA_TOKEN_SETTING_KEY }).lean();
    const stored = (row?.value || null) as StoredCanvaTokenPayload | null;
    if (!stored?.accessTokenEnc) {
      throw new CanvaServiceError(
        401,
        'CANVA_NOT_CONNECTED',
        'Canva account is not connected yet. Click "Connect Canva Account" first.'
      );
    }

    let accessToken = '';
    try {
      accessToken = decryptText(stored.accessTokenEnc, config.cookieSecret);
    } catch {
      throw new CanvaServiceError(
        401,
        'CANVA_TOKEN_CORRUPT',
        'Stored Canva token could not be decrypted. Please reconnect your Canva account.'
      );
    }

    const expiresAtMs = new Date(stored.expiresAt || 0).getTime();
    if (!Number.isFinite(expiresAtMs) || Date.now() >= expiresAtMs - 60_000) {
      if (!stored.refreshTokenEnc) {
        throw new CanvaServiceError(
          401,
          'CANVA_SESSION_EXPIRED',
          'Canva session expired. Please click "Connect Canva Account" to authorize again.'
        );
      }
      const refreshToken = decryptText(stored.refreshTokenEnc, config.cookieSecret);
      const refreshed = await exchangeToken({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      });
      await persistTokens(
        {
          access_token: refreshed.access_token!,
          refresh_token: refreshed.refresh_token,
          expires_in: refreshed.expires_in,
          scope: refreshed.scope || stored.scope,
        },
        stored.connectedByAdminId,
        stored.refreshTokenEnc
      );
      return refreshed.access_token!;
    }

    return accessToken;
  }

  async function resolveSourceImageBuffer(optsInput: {
    uploadedBuffer?: Buffer;
    uploadedMimeType?: string;
    uploadedName?: string;
    sourceImageUrl?: string;
  }): Promise<{ buffer: Buffer; mimeType: string; filename: string }> {
    if (optsInput.uploadedBuffer && optsInput.uploadedBuffer.length > 0) {
      const mime = optsInput.uploadedMimeType || 'image/jpeg';
      return {
        buffer: optsInput.uploadedBuffer,
        mimeType: mime,
        filename: sanitizeAssetFilename(optsInput.uploadedName || 'uploaded-source', mime),
      };
    }

    const rawUrl = (optsInput.sourceImageUrl || '').trim();
    if (!rawUrl) {
      throw new CanvaServiceError(400, 'CANVA_SOURCE_MISSING', 'Existing product image or uploaded image is required.');
    }

    // Handle base64 data URL safely
    const dataMatch = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(rawUrl);
    if (dataMatch) {
      const buf = Buffer.from(dataMatch[2], 'base64');
      if (buf.length > MAX_IMAGE_BYTES) {
        throw new CanvaServiceError(400, 'CANVA_SOURCE_TOO_LARGE', 'Source image exceeds 15 MB limit.');
      }
      const mime = dataMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataMatch[1].toLowerCase();
      return {
        buffer: buf,
        mimeType: mime,
        filename: sanitizeAssetFilename('product-image', mime),
      };
    }

    // Resolve relative local public asset safely (e.g. /assets/products/makhanas.jpg)
    if (rawUrl.startsWith('/')) {
      const cleanRel = rawUrl.split('?')[0].replace(/^\/+/, '');
      const publicRoot = path.resolve(process.cwd(), 'public');
      const fullPath = path.resolve(publicRoot, cleanRel);
      if (!fullPath.startsWith(`${publicRoot}${path.sep}`) || !fs.existsSync(fullPath)) {
        throw new CanvaServiceError(404, 'CANVA_SOURCE_NOT_FOUND', 'Local product image file could not be found.');
      }
      const buf = fs.readFileSync(fullPath);
      const ext = path.extname(fullPath).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      return {
        buffer: buf,
        mimeType: mime,
        filename: sanitizeAssetFilename(path.basename(fullPath), mime),
      };
    }

    // External URL (Cloudinary CDN or HTTPS)
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      throw new CanvaServiceError(400, 'CANVA_SOURCE_INVALID', 'Invalid source image URL.');
    }
    if (parsed.protocol !== 'https:' || isDisallowedNetworkHost(parsed.hostname)) {
      throw new CanvaServiceError(400, 'CANVA_SOURCE_FORBIDDEN', 'Only public HTTPS product image URLs are allowed.');
    }

    const res = await fetchWithTimeout(
      parsed.toString(),
      {},
      {
        timeoutMs: 45_000,
        retries: 1,
        stageCode: 'CANVA_SOURCE_TIMEOUT',
        stageLabel: 'downloading existing product image for Canva',
      }
    );
    if (!res.ok) {
      throw new CanvaServiceError(400, 'CANVA_SOURCE_FETCH_FAILED', `Could not fetch source image (${res.status}).`);
    }
    const mime = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
    if (!mime.startsWith('image/')) {
      throw new CanvaServiceError(400, 'CANVA_SOURCE_NOT_IMAGE', 'Source URL did not return an image.');
    }
    let buf: Buffer;
    try {
      buf = Buffer.from(await res.arrayBuffer());
    } catch (err) {
      if (isTimeoutError(err)) {
        throw new CanvaServiceError(
          504,
          'CANVA_SOURCE_TIMEOUT',
          'Timed out reading product source image stream. Please retry or upload the image directly.'
        );
      }
      throw err;
    }
    if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) {
      throw new CanvaServiceError(400, 'CANVA_SOURCE_SIZE_INVALID', 'Source image size must be under 15 MB.');
    }
    return {
      buffer: buf,
      mimeType: mime,
      filename: sanitizeAssetFilename(parsed.pathname.split('/').pop() || 'product', mime),
    };
  }

  async function uploadAssetToCanva(accessToken: string, buffer: Buffer, filename: string): Promise<string> {
    const metadataHeader = JSON.stringify({
      name_base64: Buffer.from(filename, 'utf8').toString('base64'),
    });

    const uploadRes = await fetchWithTimeout(
      `${CANVA_API_BASE}/asset-uploads`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/octet-stream',
          'Asset-Upload-Metadata': metadataHeader,
        },
        body: new Uint8Array(buffer),
      },
      {
        timeoutMs: 60_000,
        retries: 0,
        stageCode: 'CANVA_ASSET_TIMEOUT',
        stageLabel: 'uploading source image to Canva',
      }
    );

    const uploadData = (await uploadRes.json().catch(() => ({}))) as {
      job?: { id?: string; status?: string; asset?: { id?: string }; error?: { message?: string; code?: string } };
      message?: string;
      code?: string;
    };

    if (!uploadRes.ok || !uploadData.job?.id) {
      throw new CanvaServiceError(
        uploadRes.status >= 400 ? uploadRes.status : 502,
        uploadData.code || 'CANVA_ASSET_UPLOAD_FAILED',
        uploadData.message || 'Canva rejected the source asset upload.'
      );
    }

    if (uploadData.job.status === 'success' && uploadData.job.asset?.id) {
      return uploadData.job.asset.id;
    }

    const jobId = uploadData.job.id;
    for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
      await sleep(Math.min(pollIntervalMs + attempt * 150, 4000));
      const pollRes = await fetchWithTimeout(
        `${CANVA_API_BASE}/asset-uploads/${encodeURIComponent(jobId)}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        },
        {
          timeoutMs: 30_000,
          retries: 1,
          stageCode: 'CANVA_ASSET_TIMEOUT',
          stageLabel: 'checking Canva asset upload status',
        }
      );
      const pollJson = (await pollRes.json().catch(() => ({}))) as typeof uploadData;
      if (!pollRes.ok) {
        throw new CanvaServiceError(
          pollRes.status,
          pollJson.code || 'CANVA_ASSET_POLL_FAILED',
          pollJson.message || 'Failed checking Canva asset upload status.'
        );
      }
      if (pollJson.job?.status === 'success' && pollJson.job.asset?.id) {
        return pollJson.job.asset.id;
      }
      if (pollJson.job?.status === 'failed') {
        throw new CanvaServiceError(
          422,
          pollJson.job.error?.code || 'CANVA_ASSET_FAILED',
          pollJson.job.error?.message || 'Canva asset processing failed.'
        );
      }
    }

    throw new CanvaServiceError(504, 'CANVA_ASSET_TIMEOUT', 'Timed out waiting for Canva asset upload.');
  }

  async function redesignImage(input: {
    prompt: string;
    aspectRatio?: CanvaAspectRatio;
    uploadedBuffer?: Buffer;
    uploadedMimeType?: string;
    uploadedName?: string;
    sourceImageUrl?: string;
    referenceBuffer?: Buffer;
    referenceMimeType?: string;
    referenceName?: string;
  }): Promise<CanvaRedesignResult> {
    const cleanPrompt = String(input.prompt || '').trim();
    if (!cleanPrompt || cleanPrompt.length < 3) {
      throw new CanvaServiceError(400, 'CANVA_PROMPT_REQUIRED', 'Please enter a redesign prompt (at least 3 characters).');
    }

    const aspectRatio: CanvaAspectRatio =
      input.aspectRatio === 'landscape' || input.aspectRatio === 'portrait' ? input.aspectRatio : 'square';

    const accessToken = await getValidAccessToken();
    const resolvedSource = await resolveSourceImageBuffer({
      uploadedBuffer: input.uploadedBuffer,
      uploadedMimeType: input.uploadedMimeType,
      uploadedName: input.uploadedName,
      sourceImageUrl: input.sourceImageUrl,
    });

    const sourceAssetId = await uploadAssetToCanva(accessToken, resolvedSource.buffer, resolvedSource.filename);
    await recordUsageEvent({ type: 'asset_upload' });
    const imagesPayload: Array<{ type: 'asset'; asset_id: string }> = [
      { type: 'asset', asset_id: sourceAssetId },
    ];

    if (input.referenceBuffer && input.referenceBuffer.length > 0) {
      const refName = sanitizeAssetFilename(
        input.referenceName || 'reference-style',
        input.referenceMimeType || 'image/jpeg'
      );
      const refAssetId = await uploadAssetToCanva(accessToken, input.referenceBuffer, refName);
      await recordUsageEvent({ type: 'asset_upload' });
      imagesPayload.push({ type: 'asset', asset_id: refAssetId });
    }

    const genRes = await fetchWithTimeout(
      `${CANVA_API_BASE}/image-generations`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prompt: cleanPrompt,
          model: 'craft_v1_2k',
          images: imagesPayload,
          aspect_ratio: aspectRatio,
          asset_upload: { type: 'upload' },
          idempotency_key: crypto.randomUUID(),
        }),
      },
      {
        timeoutMs: 45_000,
        retries: 0,
        stageCode: 'CANVA_GENERATION_TIMEOUT',
        stageLabel: 'starting Canva Craft 2K image generation',
      }
    );

    const genData = (await genRes.json().catch(() => ({}))) as {
      job?: {
        id?: string;
        status?: string;
        result?: {
          image?: { url?: string; width?: number; height?: number; asset?: { id?: string } };
        };
        error?: { code?: string; message?: string };
      };
      code?: string;
      message?: string;
    };

    if (!genRes.ok || !genData.job?.id) {
      if (genRes.status === 401) {
        throw new CanvaServiceError(
          401,
          'CANVA_AUTH_EXPIRED',
          'Canva authorization expired or missing asset:write scope. Reconnect Canva and retry.'
        );
      }
      if (genRes.status === 402 || genRes.status === 429) {
        const msg = genData.message || 'Canva AI credit quota or rate limit reached.';
        await recordUsageEvent({
          type: 'quota_error',
          status: genRes.status === 402 ? 'quota_exceeded' : 'rate_limited',
          message: msg,
        });
        throw new CanvaServiceError(
          genRes.status,
          genData.code || 'CANVA_QUOTA_OR_RATE',
          msg
        );
      }
      throw new CanvaServiceError(
        genRes.status >= 400 ? genRes.status : 502,
        genData.code || 'CANVA_GENERATION_FAILED',
        genData.message || 'Canva image generation request failed.'
      );
    }

    let finalJob = genData.job;
    const jobId = finalJob.id!;

    if (finalJob.status !== 'success') {
      let completed = false;
      for (let attempt = 0; attempt < maxPollAttempts; attempt += 1) {
        await sleep(Math.min(pollIntervalMs + attempt * 250, 4500));
        const pollRes = await fetchWithTimeout(
          `${CANVA_API_BASE}/image-generations/${encodeURIComponent(jobId)}`,
          {
            headers: { Authorization: `Bearer ${accessToken}` },
          },
          {
            timeoutMs: 30_000,
            retries: 1,
            stageCode: 'CANVA_GENERATION_TIMEOUT',
            stageLabel: 'polling Canva generation job',
          }
        );
        const pollJson = (await pollRes.json().catch(() => ({}))) as typeof genData;
        if (!pollRes.ok) {
          throw new CanvaServiceError(
            pollRes.status,
            pollJson.code || 'CANVA_POLL_FAILED',
            pollJson.message || 'Failed checking Canva image generation status.'
          );
        }
        if (pollJson.job?.status === 'success') {
          finalJob = pollJson.job;
          completed = true;
          break;
        }
        if (pollJson.job?.status === 'failed') {
          throw new CanvaServiceError(
            422,
            pollJson.job.error?.code || 'CANVA_GENERATION_FAILED',
            pollJson.job.error?.message || 'Canva failed to generate redesigned image.'
          );
        }
      }
      if (!completed) {
        throw new CanvaServiceError(504, 'CANVA_GENERATION_TIMEOUT', 'Canva redesign timed out. Please try again.');
      }
    }

    const generatedUrl = finalJob.result?.image?.url || '';
    if (!generatedUrl || !isAllowedCanvaDownloadUrl(generatedUrl)) {
      throw new CanvaServiceError(502, 'CANVA_OUTPUT_INVALID', 'Canva completed without a valid image download URL.');
    }

    const { buffer, mimeType } = await downloadGeneratedImage(generatedUrl);
    await recordUsageEvent({ type: 'generation_success' });
    return {
      canvaImageUrl: generatedUrl,
      previewDataUrl: `data:${mimeType};base64,${buffer.toString('base64')}`,
      mimeType,
      width: typeof finalJob.result?.image?.width === 'number' ? finalJob.result.image.width : null,
      height: typeof finalJob.result?.image?.height === 'number' ? finalJob.result.image.height : null,
      canvaAssetId: finalJob.result?.image?.asset?.id || null,
      sourceAssetId,
      prompt: cleanPrompt,
      aspectRatio,
    };
  }

  async function downloadGeneratedImage(imageUrlOrDataUrl: string): Promise<{ buffer: Buffer; mimeType: string }> {
    const dataMatch = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=]+)$/i.exec(
      imageUrlOrDataUrl.trim()
    );
    if (dataMatch) {
      const buf = Buffer.from(dataMatch[2], 'base64');
      if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) {
        throw new CanvaServiceError(400, 'CANVA_SAVE_INVALID_SIZE', 'Generated image exceeds maximum allowed size.');
      }
      const mimeType = dataMatch[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : dataMatch[1].toLowerCase();
      return { buffer: buf, mimeType };
    }

    if (!isAllowedCanvaDownloadUrl(imageUrlOrDataUrl)) {
      throw new CanvaServiceError(400, 'CANVA_SAVE_FORBIDDEN_URL', 'Only verified Canva image URLs can be saved.');
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const imgRes = await httpFetch(imageUrlOrDataUrl, {
          signal: AbortSignal.timeout(90_000),
        });
        if (!imgRes.ok) {
          throw new CanvaServiceError(502, 'CANVA_DOWNLOAD_FAILED', `Could not download Canva image (${imgRes.status}).`);
        }
        const mimeType = (imgRes.headers.get('content-type') || 'image/png').split(';')[0].trim().toLowerCase();
        if (!mimeType.startsWith('image/')) {
          throw new CanvaServiceError(502, 'CANVA_INVALID_MIME', 'Canva download did not return an image.');
        }
        const buffer = Buffer.from(await imgRes.arrayBuffer());
        if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
          throw new CanvaServiceError(400, 'CANVA_SAVE_INVALID_SIZE', 'Downloaded Canva image exceeded 25 MB.');
        }
        return { buffer, mimeType };
      } catch (err) {
        if (attempt === 0 && (isTimeoutError(err) || err instanceof TypeError)) {
          await sleep(500);
          continue;
        }
        if (isTimeoutError(err)) {
          throw new CanvaServiceError(
            504,
            'CANVA_DOWNLOAD_TIMEOUT',
            'Timed out downloading generated 2K image from Canva CDN after 90s. Please retry.'
          );
        }
        throw err;
      }
    }
    throw new CanvaServiceError(504, 'CANVA_DOWNLOAD_TIMEOUT', 'Failed downloading Canva generated image.');
  }

  return {
    isConfigured,
    getStatus,
    createAuthorizeSession,
    handleOAuthCallback,
    disconnect,
    redesignImage,
    downloadGeneratedImage,
    getUsageMetrics,
    recordSavedToStorefront: () => recordUsageEvent({ type: 'saved_to_storefront' }),
    setMonthlyBudgetLimit,
    probeAccountInfo,
  };
}

export type CanvaService = ReturnType<typeof createCanvaService>;
