import crypto from 'node:crypto';

export interface VerifiedGoogleIdentity {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture: string | null;
}

export type GoogleTokenVerifier = (
  credential: string,
  expectedClientId: string
) => Promise<VerifiedGoogleIdentity>;

interface GoogleJwk extends crypto.JsonWebKey {
  kid?: string;
  alg?: string;
  use?: string;
}

const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const VALID_GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);

export class GoogleTokenVerificationError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 401) {
    super(message);
    this.name = 'GoogleTokenVerificationError';
    this.statusCode = statusCode;
  }
}

function decodeBase64UrlJson<T>(segment: string, label: string): T {
  try {
    const json = Buffer.from(segment, 'base64url').toString('utf8');
    return JSON.parse(json) as T;
  } catch {
    throw new GoogleTokenVerificationError(`Invalid Google credential ${label}.`, 401);
  }
}

function parseCacheControlMaxAgeMs(headerValue: string | null): number {
  if (!headerValue) return 3600 * 1000;
  const match = headerValue.match(/max-age=(\d+)/i);
  if (!match) return 3600 * 1000;
  const seconds = Math.max(60, Math.min(86400, Number(match[1]) || 3600));
  return seconds * 1000;
}

export function createGoogleOneTapVerifier(options?: {
  jwksUrl?: string;
  fetchImpl?: typeof fetch;
}): GoogleTokenVerifier {
  const jwksUrl = options?.jwksUrl || GOOGLE_JWKS_URL;
  const fetchImpl = options?.fetchImpl || globalThis.fetch;

  let cachedKeys: GoogleJwk[] = [];
  let cacheExpiresAt = 0;

  async function loadJwks(forceRefresh = false): Promise<GoogleJwk[]> {
    const now = Date.now();
    if (!forceRefresh && cachedKeys.length > 0 && now < cacheExpiresAt) {
      return cachedKeys;
    }

    const res = await fetchImpl(jwksUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new GoogleTokenVerificationError('Unable to reach Google certificate service.', 502);
    }
    const body = (await res.json()) as { keys?: GoogleJwk[] };
    if (!Array.isArray(body?.keys) || body.keys.length === 0) {
      throw new GoogleTokenVerificationError('Invalid Google certificate set received.', 502);
    }

    cachedKeys = body.keys;
    cacheExpiresAt = now + parseCacheControlMaxAgeMs(res.headers.get('cache-control'));
    return cachedKeys;
  }

  return async function verifyGoogleIdToken(
    credential: string,
    expectedClientId: string
  ): Promise<VerifiedGoogleIdentity> {
    if (!expectedClientId || !expectedClientId.trim()) {
      throw new GoogleTokenVerificationError('Google One-Tap is not configured on this server.', 501);
    }

    const token = String(credential || '').trim();
    const parts = token.split('.');
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
      throw new GoogleTokenVerificationError('Malformed Google ID token.', 401);
    }

    const [encodedHeader, encodedPayload, encodedSignature] = parts;
    const header = decodeBase64UrlJson<{ alg?: string; kid?: string; typ?: string }>(
      encodedHeader,
      'header'
    );

    if (header.alg !== 'RS256' || !header.kid) {
      throw new GoogleTokenVerificationError('Unsupported Google ID token algorithm.', 401);
    }

    let keys = await loadJwks(false);
    let matchedJwk = keys.find(k => k.kid === header.kid);
    if (!matchedJwk) {
      // Handle Google key rotation cleanly once
      keys = await loadJwks(true);
      matchedJwk = keys.find(k => k.kid === header.kid);
    }
    if (!matchedJwk) {
      throw new GoogleTokenVerificationError('Unrecognized Google signing key.', 401);
    }

    let publicKey: crypto.KeyObject;
    try {
      publicKey = crypto.createPublicKey({ key: matchedJwk, format: 'jwk' });
    } catch {
      throw new GoogleTokenVerificationError('Invalid Google signing certificate.', 401);
    }

    const signingInput = `${encodedHeader}.${encodedPayload}`;
    const signatureBuf = Buffer.from(encodedSignature, 'base64url');
    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(signingInput);
    verifier.end();

    if (!verifier.verify(publicKey, signatureBuf)) {
      throw new GoogleTokenVerificationError('Invalid Google ID token signature.', 401);
    }

    const payload = decodeBase64UrlJson<{
      iss?: string;
      aud?: string | string[];
      azp?: string;
      sub?: string;
      email?: string;
      email_verified?: boolean | string;
      name?: string;
      picture?: string;
      exp?: number;
      nbf?: number;
    }>(encodedPayload, 'payload');

    if (!payload.iss || !VALID_GOOGLE_ISSUERS.has(payload.iss)) {
      throw new GoogleTokenVerificationError('Untrusted Google token issuer.', 401);
    }

    const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (!audiences.includes(expectedClientId)) {
      throw new GoogleTokenVerificationError('Google token audience mismatch.', 401);
    }

    if (payload.azp && payload.azp !== expectedClientId) {
      throw new GoogleTokenVerificationError('Google token authorized party mismatch.', 401);
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const expSec = Number(payload.exp || 0);
    if (!Number.isFinite(expSec) || expSec <= nowSec - 30) {
      throw new GoogleTokenVerificationError('Google sign-in session has expired. Please try again.', 401);
    }

    if (payload.nbf !== undefined) {
      const nbfSec = Number(payload.nbf);
      if (!Number.isFinite(nbfSec) || nbfSec > nowSec + 30) {
        throw new GoogleTokenVerificationError('Google sign-in token is not active yet.', 401);
      }
    }

    const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
    if (!payload.sub || !payload.email || !emailVerified) {
      throw new GoogleTokenVerificationError(
        'Your Google account must have a verified email address to sign in.',
        401
      );
    }

    return {
      sub: String(payload.sub),
      email: String(payload.email),
      emailVerified: true,
      name: String(payload.name || '').trim(),
      picture: typeof payload.picture === 'string' && payload.picture.trim() ? payload.picture.trim() : null,
    };
  };
}

export const verifyGoogleIdToken = createGoogleOneTapVerifier();
