import type { AppConfig } from '../config.ts';
import { validateGstin, type GstinValidationResult } from '../../shared/gstin.ts';

export const JAMKU_GST_APIDOCS_URL = 'https://gst.jamku.app/apidocs';

export interface JamkuGstMeta {
  plan: 'free' | 'paid';
  profileUpdatedAt?: string | null;
  returnsUpdatedAt: string | null;
  stale: boolean;
  requestId: string;
}

export interface JamkuGstProfile {
  gstin: string;
  pan: string;
  legalName: string | null;
  tradeName: string | null;
  registrationType: string | null;
  registrationStatus: string | null;
  registrationDate: string | null;
  cancellationDate: string | null;
  constitutionOfBusiness: string | null;
  principalPlaceOfBusiness: string | null;
  pincode: string | null;
  jurisdiction: {
    central: string | null;
    state: string | null;
  };
  natureOfBusiness: string[];
  complianceCategory: 'green' | 'yellow' | 'red' | 'orange' | 'black' | null;
  hsn: string[] | null;
  meta: JamkuGstMeta;
}

export interface JamkuGstReturnRow {
  financialYear: string;
  taxPeriod: string;
  returnType: string;
  filedOn: string | null;
}

export interface JamkuGstReturnsData {
  gstin: string;
  returns: JamkuGstReturnRow[];
  filingFrequency: Record<string, 'monthly' | 'quarterly'>;
  meta: JamkuGstMeta;
}

export interface JamkuRateHeaders {
  limit: number | null;
  remaining: number | null;
  reset: number | null;
  window: string | null;
  retryAfterSeconds: number | null;
  requestId: string | null;
}

export interface JamkuEndpointResult<T> {
  ok: boolean;
  httpStatus: number;
  data: T | null;
  pending: boolean;
  notFound: boolean;
  errorCode: string | null;
  message: string | null;
  retryAfterSeconds: number | null;
  pendingReason: string | null;
  headers: JamkuRateHeaders;
}

export interface JamkuSupplierSyncResult {
  validation: GstinValidationResult;
  configured: boolean;
  syncedAt: string;
  profileResult: JamkuEndpointResult<JamkuGstProfile> | null;
  returnsResult: JamkuEndpointResult<JamkuGstReturnsData> | null;
  rateHeaders: JamkuRateHeaders;
}

export class GstServiceError extends Error {
  statusCode: number;
  code: string;
  retryAfterSeconds?: number | null;

  constructor(message: string, statusCode = 502, code = 'GST_SYNC_FAILED', retryAfterSeconds?: number | null) {
    super(message);
    this.name = 'GstServiceError';
    this.statusCode = statusCode;
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds ?? null;
  }
}

function parseIntHeader(val: string | null): number | null {
  if (!val) return null;
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) ? n : null;
}

function parseRetryAfterSeconds(val: string | null): number | null {
  if (!val) return null;
  const n = Number.parseInt(val, 10);
  if (Number.isFinite(n) && n >= 0) return n;
  return null;
}

function sleepMs(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function extractRateHeaders(headers: Headers): JamkuRateHeaders {
  return {
    limit: parseIntHeader(headers.get('x-ratelimit-limit')),
    remaining: parseIntHeader(headers.get('x-ratelimit-remaining')),
    reset: parseIntHeader(headers.get('x-ratelimit-reset')),
    window: headers.get('x-ratelimit-window'),
    retryAfterSeconds: parseRetryAfterSeconds(headers.get('retry-after')),
    requestId: headers.get('x-request-id'),
  };
}

function getFriendlyErrorMessage(
  code: string | null,
  rawMsg: string | null,
  retryAfterSeconds: number | null
): string {
  switch (code) {
    case 'DATA_NOT_READY':
      return retryAfterSeconds
        ? `This GSTIN is valid, and Jamku is still fetching its live record from the GST portal (~${retryAfterSeconds}s). No daily quota was deducted.`
        : 'This GSTIN is valid, and Jamku is still fetching its live record from the GST portal. No daily quota was deducted.';
    case 'UNAUTHORIZED':
      return 'Invalid or missing RapidAPI subscription key for GST Return Status API.';
    case 'RAPIDAPI_NOT_SUBSCRIBED':
      return 'Your RapidAPI key is valid, but your RapidAPI account is not subscribed to GST Return Status yet. Activate the Free Basic plan at https://rapidapi.com/adarshmadrecha/api/gst-return-status/pricing.';
    case 'GSTIN_NOT_FOUND':
      return 'GSTIN was not found in public GST records (confirmed non-existent).';
    case 'QUOTA_EXCEEDED':
      return 'RapidAPI GST API plan quota exceeded for the current window.';
    case 'RATE_LIMITED':
      return retryAfterSeconds
        ? `GST API rate limit reached (${retryAfterSeconds}s cooldown). Please wait a few seconds before syncing again.`
        : 'GST API rate limit reached. Please wait a few seconds before syncing again.';
    case 'UPSTREAM_UNAVAILABLE':
    case 'SERVICE_UNAVAILABLE':
      return 'GST portal / Jamku refresh worker is temporarily unavailable. Please try again shortly.';
    default:
      if (rawMsg && /not subscribed/i.test(rawMsg)) {
        return 'Your RapidAPI key is valid, but your RapidAPI account is not subscribed to GST Return Status yet. Activate the Free Basic plan at https://rapidapi.com/adarshmadrecha/api/gst-return-status/pricing.';
      }
      if (rawMsg && /too many requests/i.test(rawMsg)) {
        return retryAfterSeconds
          ? `GST API rate limit reached (${retryAfterSeconds}s cooldown). Please wait a few seconds before syncing again.`
          : 'GST API rate limit reached. Please wait a few seconds before syncing again.';
      }
      return rawMsg || 'Unable to retrieve GST information right now.';
  }
}

async function fetchJamkuEndpointOnce<T>(
  kind: 'profile' | 'returns',
  gstin: string,
  config: Pick<AppConfig, 'gstRapidApiKey' | 'gstRapidApiHost' | 'gstApiBaseUrl'>,
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number }
): Promise<JamkuEndpointResult<T>> {
  const apiKey = String(config.gstRapidApiKey || '').trim();
  const baseUrl = String(config.gstApiBaseUrl || 'https://gst-return-status.p.rapidapi.com').replace(/\/+$/, '');
  const rapidHost = String(config.gstRapidApiHost || 'gst-return-status.p.rapidapi.com').trim();
  const fetchImpl = options?.fetchImpl || globalThis.fetch;
  const timeoutMs = options?.timeoutMs ?? 20000;

  const url = `${baseUrl}/api/v2/${kind}/${encodeURIComponent(gstin)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: 'GET',
      headers: {
        'X-RapidAPI-Key': apiKey,
        'X-RapidAPI-Host': rapidHost,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof Error && err.name === 'AbortError') {
      throw new GstServiceError('GST API request timed out.', 504, 'GST_TIMEOUT');
    }
    throw new GstServiceError('Unable to reach GST API endpoint.', 502, 'GST_NETWORK_ERROR');
  } finally {
    clearTimeout(timer);
  }

  const rateHeaders = extractRateHeaders(response.headers);
  const body = (await response.json().catch(() => null)) as {
    success?: boolean;
    data?: T | null;
    message?: string | null;
    error?: {
      code?: string;
      details?: {
        retryAfterSeconds?: number;
        reason?: string;
        provider?: string;
      };
    } | null;
  } | null;

  if (response.status === 200 && body?.success === true && body.data) {
    return {
      ok: true,
      httpStatus: 200,
      data: body.data,
      pending: false,
      notFound: false,
      errorCode: null,
      message: null,
      retryAfterSeconds: null,
      pendingReason: null,
      headers: rateHeaders,
    };
  }

  const rawBodyMsg = body?.message ? String(body.message) : null;
  let code = body?.error?.code || null;
  if (!code) {
    if (response.status === 202) code = 'DATA_NOT_READY';
    else if (response.status === 404) code = 'GSTIN_NOT_FOUND';
    else if (response.status === 401) code = 'UNAUTHORIZED';
    else if (response.status === 403 && rawBodyMsg && /not subscribed/i.test(rawBodyMsg)) {
      code = 'RAPIDAPI_NOT_SUBSCRIBED';
    } else if (response.status === 429) {
      code = rawBodyMsg && /quota/i.test(rawBodyMsg) ? 'QUOTA_EXCEEDED' : 'RATE_LIMITED';
    }
  }

  const retryAfter =
    typeof body?.error?.details?.retryAfterSeconds === 'number'
      ? body.error.details.retryAfterSeconds
      : rateHeaders.retryAfterSeconds;
  const pendingReason = body?.error?.details?.reason || null;
  const friendlyMsg = getFriendlyErrorMessage(code, rawBodyMsg, retryAfter);

  return {
    ok: false,
    httpStatus: response.status,
    data: null,
    pending: response.status === 202 || code === 'DATA_NOT_READY',
    notFound: response.status === 404 || code === 'GSTIN_NOT_FOUND',
    errorCode: code || `HTTP_${response.status}`,
    message: friendlyMsg,
    retryAfterSeconds: retryAfter,
    pendingReason,
    headers: rateHeaders,
  };
}

async function fetchJamkuEndpoint<T>(
  kind: 'profile' | 'returns',
  gstin: string,
  config: Pick<AppConfig, 'gstRapidApiKey' | 'gstRapidApiHost' | 'gstApiBaseUrl'>,
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number }
): Promise<JamkuEndpointResult<T>> {
  const first = await fetchJamkuEndpointOnce<T>(kind, gstin, config, options);
  if (first.ok || first.errorCode !== 'RATE_LIMITED') {
    return first;
  }
  const waitSec = first.retryAfterSeconds ?? 1;
  if (waitSec > 5) {
    return first;
  }
  await sleepMs(Math.max(1150, waitSec * 1000 + 150));
  return fetchJamkuEndpointOnce<T>(kind, gstin, config, options);
}

export async function syncSupplierGstFromJamku(
  rawGstin: string,
  config: Pick<AppConfig, 'gstRapidApiKey' | 'gstRapidApiHost' | 'gstApiBaseUrl'>,
  options?: { fetchImpl?: typeof fetch; timeoutMs?: number; sequentialDelayMs?: number }
): Promise<JamkuSupplierSyncResult> {
  const validation = validateGstin(rawGstin);
  if (!validation.valid) {
    throw new GstServiceError(
      validation.error || 'Invalid 15-character GSTIN.',
      400,
      `INVALID_GSTIN_${(validation.reason || 'format').toUpperCase()}`
    );
  }

  const apiKey = String(config.gstRapidApiKey || '').trim();
  if (!apiKey) {
    throw new GstServiceError(
      'RapidAPI GST key (RAPIDAPI_GST_KEY) is not configured yet. Subscribe to GST Return Status on RapidAPI and add RAPIDAPI_GST_KEY to .env.local.',
      503,
      'GST_API_KEY_MISSING'
    );
  }

  // Pace requests sequentially (>= 1.15s apart) so RapidAPI's 1 req/sec Paid burst / Free edge limit is respected
  const profileResult = await fetchJamkuEndpoint<JamkuGstProfile>(
    'profile',
    validation.gstin,
    config,
    options
  );

  if (profileResult.errorCode === 'UNAUTHORIZED') {
    throw new GstServiceError(
      'RapidAPI rejected the GST API credentials (401 UNAUTHORIZED). Check RAPIDAPI_GST_KEY in .env.local.',
      502,
      'UNAUTHORIZED'
    );
  }
  if (profileResult.errorCode === 'RAPIDAPI_NOT_SUBSCRIBED') {
    throw new GstServiceError(
      profileResult.message || 'Please subscribe to GST Return Status on RapidAPI.',
      403,
      'RAPIDAPI_NOT_SUBSCRIBED'
    );
  }

  // If Jamku hasn't cached this GSTIN yet (202 DATA_NOT_READY), skip the redundant /returns call
  // so we don't double-hit RapidAPI while the worker is still pulling from the GST portal.
  if (profileResult.pending) {
    return {
      validation,
      configured: true,
      syncedAt: new Date().toISOString(),
      profileResult,
      returnsResult: null,
      rateHeaders: profileResult.headers,
    };
  }

  const delayMs = options?.sequentialDelayMs ?? 1150;
  if (delayMs > 0) {
    await sleepMs(delayMs);
  }

  const returnsResult = await fetchJamkuEndpoint<JamkuGstReturnsData>(
    'returns',
    validation.gstin,
    config,
    options
  );

  if (returnsResult.errorCode === 'UNAUTHORIZED') {
    throw new GstServiceError(
      'RapidAPI rejected the GST API credentials (401 UNAUTHORIZED). Check RAPIDAPI_GST_KEY in .env.local.',
      502,
      'UNAUTHORIZED'
    );
  }
  if (returnsResult.errorCode === 'RAPIDAPI_NOT_SUBSCRIBED') {
    throw new GstServiceError(
      returnsResult.message || 'Please subscribe to GST Return Status on RapidAPI.',
      403,
      'RAPIDAPI_NOT_SUBSCRIBED'
    );
  }

  const mergedRateHeaders: JamkuRateHeaders = {
    limit: returnsResult.headers.limit ?? profileResult.headers.limit,
    remaining: returnsResult.headers.remaining ?? profileResult.headers.remaining,
    reset: returnsResult.headers.reset ?? profileResult.headers.reset,
    window: returnsResult.headers.window ?? profileResult.headers.window,
    retryAfterSeconds:
      profileResult.retryAfterSeconds ??
      returnsResult.retryAfterSeconds ??
      profileResult.headers.retryAfterSeconds ??
      returnsResult.headers.retryAfterSeconds,
    requestId: returnsResult.headers.requestId ?? profileResult.headers.requestId,
  };

  return {
    validation,
    configured: true,
    syncedAt: new Date().toISOString(),
    profileResult,
    returnsResult,
    rateHeaders: mergedRateHeaders,
  };
}
