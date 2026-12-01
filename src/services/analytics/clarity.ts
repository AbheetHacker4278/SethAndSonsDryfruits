export type ClarityEventName =
  | 'product_view'
  | 'add_to_cart'
  | 'remove_from_cart'
  | 'search_used'
  | 'category_view'
  | 'checkout_started'
  | 'coupon_applied'
  | 'order_placed';

export type ConsentStorageState = 'granted' | 'denied';
export type ConsentDecisionStatus = 'unset' | 'accepted' | 'rejected';

export interface AnalyticsConsentPreferences {
  status: ConsentDecisionStatus;
  analytics_Storage: ConsentStorageState;
  ad_Storage: ConsentStorageState;
  updatedAt: string | null;
}

export interface RouteExclusionContext {
  pathname: string;
  port?: string;
  hostname?: string;
}

declare global {
  interface Window {
    clarity?: ((...args: unknown[]) => void) & { q?: unknown[][] };
  }
}

export const ANALYTICS_CONSENT_STORAGE_KEY = 'rh_analytics_consent_v1';
export const OPEN_ANALYTICS_PREFS_EVENT = 'rh:open-analytics-preferences';
export const ANALYTICS_CONSENT_CHANGED_EVENT = 'rh:analytics-consent-changed';

const CLARITY_ALLOWED_EVENTS = new Set<ClarityEventName>([
  'product_view',
  'add_to_cart',
  'remove_from_cart',
  'search_used',
  'category_view',
  'checkout_started',
  'coupon_applied',
  'order_placed',
]);

// Customer-facing storefront routes defined in src/App.tsx
const CUSTOMER_STOREFRONT_EXACT_ROUTES = new Set<string>([
  '/',
  '/catalog',
  '/custom-order',
  '/customer-service',
  '/orders',
  '/register',
  '/login',
  '/verify-email',
  '/forgot-password',
  '/reset-password',
  '/unsubscribe',
  '/account',
]);

let scriptInjected = false;
let trackingActive = false;
let scriptFailed = false;

export function getClarityProjectId(): string {
  try {
    const raw = import.meta.env?.VITE_CLARITY_PROJECT_ID;
    return typeof raw === 'string' ? raw.trim() : '';
  } catch {
    return '';
  }
}

export function getClarityDashboardUrl(): string {
  const projectId = getClarityProjectId();
  return projectId
    ? `https://clarity.microsoft.com/projects/view/${encodeURIComponent(projectId)}/dashboard`
    : 'https://clarity.microsoft.com/';
}

/**
 * Normalizes pathname cleanly without altering case beyond path matching rules.
 */
function normalizePathname(rawPathname: string): string {
  const base = (rawPathname || '/').split('?')[0].split('#')[0].trim();
  if (!base) return '/';
  if (base.length > 1 && base.endsWith('/')) {
    return base.slice(0, -1);
  }
  return base;
}

/**
 * Determines whether Microsoft Clarity must be strictly excluded based on the
 * actual storefront vs Admin Portal route and origin boundaries in src/App.tsx.
 */
export function isExcludedAnalyticsRoute(
  pathnameInput: string,
  context?: Partial<RouteExclusionContext>
): boolean {
  const port =
    context?.port ??
    (typeof window !== 'undefined' ? window.location.port : '');
  const hostname =
    context?.hostname ??
    (typeof window !== 'undefined' ? window.location.hostname : '');

  if (port === '8000' || hostname.startsWith('admin.')) {
    return true;
  }

  const pathname = normalizePathname(pathnameInput);
  if (pathname === '/admin' || pathname.startsWith('/admin/')) {
    return true;
  }

  if (CUSTOMER_STOREFRONT_EXACT_ROUTES.has(pathname)) {
    return false;
  }

  // Protected customer order tracking path: /account/orders/:orderId
  if (pathname.startsWith('/account/orders/')) {
    return false;
  }

  // Unknown non-storefront paths default to excluded until redirected
  return true;
}

export function readAnalyticsConsent(): AnalyticsConsentPreferences {
  const fallback: AnalyticsConsentPreferences = {
    status: 'unset',
    analytics_Storage: 'denied',
    ad_Storage: 'denied',
    updatedAt: null,
  };

  if (typeof window === 'undefined') return fallback;

  try {
    const raw = window.localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<AnalyticsConsentPreferences>;
    if (parsed.status === 'accepted') {
      return {
        status: 'accepted',
        analytics_Storage: parsed.analytics_Storage === 'granted' ? 'granted' : 'denied',
        ad_Storage: parsed.ad_Storage === 'granted' ? 'granted' : 'denied',
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
      };
    }
    if (parsed.status === 'rejected') {
      return {
        status: 'rejected',
        analytics_Storage: 'denied',
        ad_Storage: 'denied',
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null,
      };
    }
    return fallback;
  } catch {
    return fallback;
  }
}

function writeAnalyticsConsent(prefs: AnalyticsConsentPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, JSON.stringify(prefs));
    window.dispatchEvent(new CustomEvent(ANALYTICS_CONSENT_CHANGED_EVENT, { detail: prefs }));
  } catch {
    // Non-fatal if storage is blocked
  }
}

function clearClarityCookies(): void {
  if (typeof document === 'undefined') return;
  try {
    const cookieNames = ['_clck', '_clsk', 'CLID', 'ANONCHK', 'MR', 'MUID', 'SM'];
    for (const name of cookieNames) {
      document.cookie = `${name}=; Max-Age=0; path=/; SameSite=Lax`;
    }
  } catch {
    // Non-fatal cookie cleanup
  }
}

function ensureClarityQueueStub(): void {
  if (typeof window === 'undefined') return;
  if (typeof window.clarity === 'function') return;

  const stub = (...args: unknown[]) => {
    (stub.q = stub.q || []).push(args);
  };
  stub.q = [] as unknown[][];
  window.clarity = stub;
}

function pushConsentV2Signal(analyticsStorage: ConsentStorageState, adStorage: ConsentStorageState): void {
  if (typeof window === 'undefined') return;
  try {
    if (typeof window.clarity === 'function') {
      window.clarity('consentv2', {
        ad_Storage: adStorage,
        analytics_Storage: analyticsStorage,
      });
    }
  } catch {
    // Analytics consent propagation must never disrupt UI
  }
}

function injectClarityScriptOnce(projectId: string): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (!projectId || scriptFailed) return false;

  try {
    ensureClarityQueueStub();

    const existing = document.querySelector(
      'script[data-rh-clarity="true"], script[src*="clarity.ms/tag/"]'
    );
    if (scriptInjected || existing) {
      scriptInjected = true;
      return true;
    }

    const script = document.createElement('script');
    script.async = true;
    script.src = `https://www.clarity.ms/tag/${encodeURIComponent(projectId)}`;
    script.dataset.rhClarity = 'true';
    script.onerror = () => {
      scriptFailed = true;
      trackingActive = false;
    };

    const target = document.head || document.body || document.documentElement;
    if (!target) return false;
    target.appendChild(script);
    scriptInjected = true;
    return true;
  } catch {
    scriptFailed = true;
    trackingActive = false;
    return false;
  }
}

/**
 * Synchronizes Clarity lifecycle cleanly on storefront vs excluded routes.
 * Guarantees script injection occurs at most once and never activates on Admin routes or before consent.
 */
export function syncClarityLifecycle(
  pathnameInput: string,
  context?: Partial<RouteExclusionContext>
): boolean {
  if (typeof window === 'undefined') return false;

  if (isExcludedAnalyticsRoute(pathnameInput, context)) {
    trackingActive = false;
    pushConsentV2Signal('denied', 'denied');
    return false;
  }

  const prefs = readAnalyticsConsent();
  if (prefs.status !== 'accepted' || prefs.analytics_Storage !== 'granted') {
    trackingActive = false;
    pushConsentV2Signal('denied', 'denied');
    return false;
  }

  const projectId = getClarityProjectId();
  if (!projectId) {
    trackingActive = false;
    return false;
  }

  const ready = injectClarityScriptOnce(projectId);
  if (!ready || scriptFailed) {
    trackingActive = false;
    return false;
  }

  trackingActive = true;
  pushConsentV2Signal(prefs.analytics_Storage, prefs.ad_Storage);
  return true;
}

export function grantAnalyticsConsent(options?: {
  pathname?: string;
  adStorage?: ConsentStorageState;
  routeContext?: Partial<RouteExclusionContext>;
}): AnalyticsConsentPreferences {
  const next: AnalyticsConsentPreferences = {
    status: 'accepted',
    analytics_Storage: 'granted',
    ad_Storage: options?.adStorage === 'granted' ? 'granted' : 'denied',
    updatedAt: new Date().toISOString(),
  };
  writeAnalyticsConsent(next);

  const activePath =
    options?.pathname ??
    (typeof window !== 'undefined' ? window.location.pathname : '/');
  syncClarityLifecycle(activePath, options?.routeContext);
  return next;
}

export function rejectAnalyticsConsent(): AnalyticsConsentPreferences {
  const next: AnalyticsConsentPreferences = {
    status: 'rejected',
    analytics_Storage: 'denied',
    ad_Storage: 'denied',
    updatedAt: new Date().toISOString(),
  };
  trackingActive = false;
  writeAnalyticsConsent(next);
  pushConsentV2Signal('denied', 'denied');
  clearClarityCookies();
  return next;
}

export function emitClarityEvent(eventName: ClarityEventName): boolean {
  if (!CLARITY_ALLOWED_EVENTS.has(eventName)) return false;
  if (typeof window === 'undefined') return false;
  if (scriptFailed || !trackingActive) return false;

  try {
    if (isExcludedAnalyticsRoute(window.location.pathname)) {
      trackingActive = false;
      return false;
    }

    const prefs = readAnalyticsConsent();
    if (prefs.status !== 'accepted' || prefs.analytics_Storage !== 'granted') {
      trackingActive = false;
      return false;
    }

    if (typeof window.clarity !== 'function') {
      return false;
    }

    // Send strictly the canonical event name with zero customer/business payload
    window.clarity('event', eventName);
    return true;
  } catch {
    return false;
  }
}

export function isClarityTrackingActive(): boolean {
  return trackingActive;
}

export function resetClarityStateForTesting(): void {
  scriptInjected = false;
  trackingActive = false;
  scriptFailed = false;
}
