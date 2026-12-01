import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ANALYTICS_CONSENT_STORAGE_KEY,
  emitClarityEvent,
  getClarityDashboardUrl,
  grantAnalyticsConsent,
  isClarityTrackingActive,
  isExcludedAnalyticsRoute,
  readAnalyticsConsent,
  rejectAnalyticsConsent,
  resetClarityStateForTesting,
  syncClarityLifecycle,
} from '../src/services/analytics/clarity';
import {
  trackAddToCart,
  trackCategoryView,
  trackCheckoutStarted,
  trackCouponApplied,
  trackOrderPlaced,
  trackProductView,
  trackRemoveFromCart,
  trackSearchUsed,
} from '../src/services/analytics/analytics';

interface MockScriptElement {
  tagName: 'SCRIPT';
  async: boolean;
  src: string;
  dataset: Record<string, string>;
  onerror: (() => void) | null;
}

function installMockBrowserDom(initialPath = '/', initialPort = '3000', initialHostname = 'localhost') {
  const storage = new Map<string, string>();
  const injectedScripts: MockScriptElement[] = [];
  const cookieLog: string[] = [];
  const dispatchedEvents: string[] = [];

  const mockDocument = {
    head: {
      appendChild(el: MockScriptElement) {
        injectedScripts.push(el);
        return el;
      },
    },
    body: {
      appendChild(el: MockScriptElement) {
        injectedScripts.push(el);
        return el;
      },
    },
    createElement(tag: string): MockScriptElement {
      if (tag.toLowerCase() !== 'script') {
        throw new Error(`Unexpected tag created: ${tag}`);
      }
      return {
        tagName: 'SCRIPT',
        async: false,
        src: '',
        dataset: {},
        onerror: null,
      };
    },
    querySelector(selector: string): MockScriptElement | null {
      if (selector.includes('clarity')) {
        return (
          injectedScripts.find(
            s => s.dataset.rhClarity === 'true' || s.src.includes('clarity.ms/tag/')
          ) || null
        );
      }
      return null;
    },
    set cookie(value: string) {
      cookieLog.push(value);
    },
    get cookie() {
      return cookieLog.join('; ');
    },
  };

  class MockCustomEvent<T = unknown> {
    type: string;
    detail?: T;
    constructor(type: string, init?: { detail?: T }) {
      this.type = type;
      this.detail = init?.detail;
    }
  }

  const mockWindow: Record<string, unknown> = {
    location: {
      pathname: initialPath,
      port: initialPort,
      hostname: initialHostname,
    },
    localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, val: string) => {
        storage.set(key, String(val));
      },
      removeItem: (key: string) => {
        storage.delete(key);
      },
    },
    dispatchEvent: (ev: { type: string }) => {
      dispatchedEvents.push(ev.type);
      return true;
    },
  };

  vi.stubGlobal('window', mockWindow);
  vi.stubGlobal('document', mockDocument);
  vi.stubGlobal('CustomEvent', MockCustomEvent);

  return {
    mockWindow,
    injectedScripts,
    cookieLog,
    dispatchedEvents,
    storage,
  };
}

describe('Microsoft Clarity Analytics & DPDP Consent Integration', () => {
  beforeEach(() => {
    resetClarityStateForTesting();
    vi.stubEnv('VITE_CLARITY_PROJECT_ID', 'zmbii8j7mb');
  });

  afterEach(() => {
    resetClarityStateForTesting();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('does NOT load or initialize Clarity on storefront before consent is granted', () => {
    const { injectedScripts } = installMockBrowserDom('/', '3000');

    const active = syncClarityLifecycle('/');
    expect(active).toBe(false);
    expect(isClarityTrackingActive()).toBe(false);
    expect(injectedScripts).toHaveLength(0);
    expect(readAnalyticsConsent()).toEqual({
      status: 'unset',
      analytics_Storage: 'denied',
      ad_Storage: 'denied',
      updatedAt: null,
    });
    expect(trackProductView()).toBe(false);
  });

  it('injects Clarity async script once upon consent on storefront and sends consentv2 granted', () => {
    const { mockWindow, injectedScripts, storage } = installMockBrowserDom('/', '3000');

    const prefs = grantAnalyticsConsent({ pathname: '/' });
    expect(prefs.status).toBe('accepted');
    expect(prefs.analytics_Storage).toBe('granted');
    expect(prefs.ad_Storage).toBe('denied');
    expect(storage.has(ANALYTICS_CONSENT_STORAGE_KEY)).toBe(true);

    expect(isClarityTrackingActive()).toBe(true);
    expect(injectedScripts).toHaveLength(1);
    expect(injectedScripts[0].async).toBe(true);
    expect(injectedScripts[0].src).toBe('https://www.clarity.ms/tag/zmbii8j7mb');
    expect(injectedScripts[0].dataset.rhClarity).toBe('true');

    const clarityFn = mockWindow.clarity as { q?: unknown[][] };
    expect(clarityFn.q).toContainEqual([
      'consentv2',
      { ad_Storage: 'denied', analytics_Storage: 'granted' },
    ]);

    // Subsequent SPA navigations must not duplicate the script element
    expect(syncClarityLifecycle('/catalog')).toBe(true);
    expect(syncClarityLifecycle('/custom-order')).toBe(true);
    expect(injectedScripts).toHaveLength(1);
  });

  it('blocks Clarity loading and events when analytics consent is rejected', () => {
    const { injectedScripts } = installMockBrowserDom('/catalog', '3000');

    const prefs = rejectAnalyticsConsent();
    expect(prefs.status).toBe('rejected');
    expect(prefs.analytics_Storage).toBe('denied');
    expect(prefs.ad_Storage).toBe('denied');

    expect(syncClarityLifecycle('/catalog')).toBe(false);
    expect(isClarityTrackingActive()).toBe(false);
    expect(injectedScripts).toHaveLength(0);
    expect(trackAddToCart()).toBe(false);
    expect(trackCheckoutStarted()).toBe(false);
  });

  it('stops tracking, signals consentv2 denied, and clears Clarity cookies when consent is withdrawn', () => {
    const { mockWindow, cookieLog } = installMockBrowserDom('/catalog', '3000');

    grantAnalyticsConsent({ pathname: '/catalog' });
    expect(isClarityTrackingActive()).toBe(true);
    expect(trackAddToCart()).toBe(true);

    rejectAnalyticsConsent();
    expect(isClarityTrackingActive()).toBe(false);
    expect(trackAddToCart()).toBe(false);

    const clarityFn = mockWindow.clarity as { q?: unknown[][] };
    expect(clarityFn.q?.[clarityFn.q.length - 1]).toEqual([
      'consentv2',
      { ad_Storage: 'denied', analytics_Storage: 'denied' },
    ]);
    expect(cookieLog.some(c => c.startsWith('_clck=; Max-Age=0'))).toBe(true);
    expect(cookieLog.some(c => c.startsWith('_clsk=; Max-Age=0'))).toBe(true);
  });

  it('strictly excludes all admin routes and admin portal origins while permitting storefront routes', () => {
    expect(isExcludedAnalyticsRoute('/admin', { port: '3000', hostname: 'localhost' })).toBe(true);
    expect(isExcludedAnalyticsRoute('/admin/dashboard', { port: '3000', hostname: 'localhost' })).toBe(true);
    expect(isExcludedAnalyticsRoute('/admin/orders', { port: '3000', hostname: 'localhost' })).toBe(true);
    expect(isExcludedAnalyticsRoute('/admin/login', { port: '3000', hostname: 'localhost' })).toBe(true);
    expect(isExcludedAnalyticsRoute('/', { port: '8000', hostname: 'localhost' })).toBe(true);
    expect(isExcludedAnalyticsRoute('/catalog', { port: '3000', hostname: 'admin.sethandsons.in' })).toBe(true);

    expect(isExcludedAnalyticsRoute('/', { port: '3000', hostname: 'localhost' })).toBe(false);
    expect(isExcludedAnalyticsRoute('/catalog?q=admin', { port: '3000', hostname: 'localhost' })).toBe(false);
    expect(isExcludedAnalyticsRoute('/account/orders/AS-ORD-101', { port: '3000', hostname: 'localhost' })).toBe(false);
  });

  it('never injects Clarity on /admin routes even when consent is accepted, and deactivates on SPA transition', () => {
    const { mockWindow, injectedScripts } = installMockBrowserDom('/admin/dashboard', '3000');

    // Simulate pre-existing storefront consent in localStorage
    grantAnalyticsConsent({ pathname: '/admin/dashboard' });
    expect(isClarityTrackingActive()).toBe(false);
    expect(injectedScripts).toHaveLength(0);

    // Move to customer storefront: activates once
    (mockWindow.location as { pathname: string }).pathname = '/catalog';
    expect(syncClarityLifecycle('/catalog')).toBe(true);
    expect(isClarityTrackingActive()).toBe(true);
    expect(injectedScripts).toHaveLength(1);

    // Navigate back into Admin route: deactivates immediately and suppresses events
    (mockWindow.location as { pathname: string }).pathname = '/admin/orders';
    expect(syncClarityLifecycle('/admin/orders')).toBe(false);
    expect(isClarityTrackingActive()).toBe(false);
    expect(trackOrderPlaced()).toBe(false);

    // Navigate back to storefront: reactivates without adding duplicate script
    (mockWindow.location as { pathname: string }).pathname = '/';
    expect(syncClarityLifecycle('/')).toBe(true);
    expect(injectedScripts).toHaveLength(1);
  });

  it('transmits strictly event names with zero PII or business payload across all 8 storefront events', () => {
    const { mockWindow } = installMockBrowserDom('/catalog', '3000');
    grantAnalyticsConsent({ pathname: '/catalog' });

    const clarityFn = mockWindow.clarity as { q?: unknown[][] };
    const startIdx = clarityFn.q?.length ?? 0;

    expect(trackProductView()).toBe(true);
    expect(trackAddToCart()).toBe(true);
    expect(trackRemoveFromCart()).toBe(true);
    expect(trackSearchUsed()).toBe(true);
    expect(trackCategoryView()).toBe(true);
    expect(trackCheckoutStarted()).toBe(true);
    expect(trackCouponApplied()).toBe(true);
    expect(trackOrderPlaced()).toBe(true);

    const emittedCalls = (clarityFn.q || []).slice(startIdx);
    expect(emittedCalls).toEqual([
      ['event', 'product_view'],
      ['event', 'add_to_cart'],
      ['event', 'remove_from_cart'],
      ['event', 'search_used'],
      ['event', 'category_view'],
      ['event', 'checkout_started'],
      ['event', 'coupon_applied'],
      ['event', 'order_placed'],
    ]);

    for (const call of emittedCalls) {
      expect(call).toHaveLength(2);
    }

    // Disallow unknown event strings
    expect(emitClarityEvent('custom_pii_dump' as never)).toBe(false);
  });

  it('degrades gracefully without throwing when project ID is absent or script fails to load', () => {
    vi.stubEnv('VITE_CLARITY_PROJECT_ID', '');
    const domNoId = installMockBrowserDom('/', '3000');
    grantAnalyticsConsent({ pathname: '/' });
    expect(domNoId.injectedScripts).toHaveLength(0);
    expect(isClarityTrackingActive()).toBe(false);

    resetClarityStateForTesting();
    vi.stubEnv('VITE_CLARITY_PROJECT_ID', 'zmbii8j7mb');
    const domFail = installMockBrowserDom('/', '3000');
    grantAnalyticsConsent({ pathname: '/' });
    expect(domFail.injectedScripts).toHaveLength(1);

    // Simulate network failure blocking clarity.ms script
    domFail.injectedScripts[0].onerror?.();
    expect(isClarityTrackingActive()).toBe(false);
    expect(trackProductView()).toBe(false);
  });

  it('preserves static security, configuration, privacy masking, and Admin Clarity shortcut invariants', () => {
    expect(getClarityDashboardUrl()).toBe(
      'https://clarity.microsoft.com/projects/view/zmbii8j7mb/dashboard'
    );

    const envExample = readFileSync(resolve(process.cwd(), '.env.example'), 'utf8');
    expect(envExample).toContain('VITE_CLARITY_PROJECT_ID=');

    const indexHtml = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    expect(indexHtml).not.toContain('clarity.ms/tag');

    const securitySrc = readFileSync(resolve(process.cwd(), 'server/middleware/security.ts'), 'utf8');
    expect(securitySrc).toContain('https://www.clarity.ms');
    expect(securitySrc).toContain('https://*.clarity.ms');
    expect(securitySrc).toContain('https://c.bing.com');
    expect(securitySrc).toContain('https://checkout.razorpay.com');

    const adminLayoutSrc = readFileSync(resolve(process.cwd(), 'src/components/AdminLayout.tsx'), 'utf8');
    expect(adminLayoutSrc).toContain('getClarityDashboardUrl');
    expect(adminLayoutSrc).toContain('Microsoft Clarity');

    const footerSrc = readFileSync(resolve(process.cwd(), 'src/components/Footer.tsx'), 'utf8');
    expect(footerSrc).toContain('Analytics Preferences');

    const sensitiveFiles = [
      'src/components/CartDrawer.tsx',
      'src/components/Navbar.tsx',
      'src/pages/Account.tsx',
      'src/pages/OrderHistory.tsx',
      'src/pages/OrderTracking.tsx',
      'src/pages/Login.tsx',
      'src/pages/Register.tsx',
      'src/pages/ForgotPassword.tsx',
      'src/pages/ResetPassword.tsx',
      'src/pages/VerifyEmail.tsx',
      'src/pages/Unsubscribe.tsx',
      'src/pages/CustomerService.tsx',
      'src/pages/CustomOrder.tsx',
    ];

    for (const relPath of sensitiveFiles) {
      const content = readFileSync(resolve(process.cwd(), relPath), 'utf8');
      expect(content, `${relPath} must mask sensitive customer data`).toContain(
        'data-clarity-mask="true"'
      );
    }
  });
});
