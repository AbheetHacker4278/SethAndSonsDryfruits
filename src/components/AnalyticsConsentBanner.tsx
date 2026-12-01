import { useEffect, useState } from 'react';
import { ShieldCheck, SlidersHorizontal, X } from 'lucide-react';
import {
  ANALYTICS_CONSENT_CHANGED_EVENT,
  OPEN_ANALYTICS_PREFS_EVENT,
  grantAnalyticsConsent,
  readAnalyticsConsent,
  rejectAnalyticsConsent,
  type AnalyticsConsentPreferences,
} from '../services/analytics/clarity';

interface AnalyticsConsentBannerProps {
  currentPathname: string;
}

export default function AnalyticsConsentBanner({ currentPathname }: AnalyticsConsentBannerProps) {
  const [prefs, setPrefs] = useState<AnalyticsConsentPreferences>(() => readAnalyticsConsent());
  const [prefsOpen, setPrefsOpen] = useState(false);

  useEffect(() => {
    const onOpen = () => {
      setPrefs(readAnalyticsConsent());
      setPrefsOpen(true);
    };
    const onChanged = () => {
      setPrefs(readAnalyticsConsent());
    };
    window.addEventListener(OPEN_ANALYTICS_PREFS_EVENT, onOpen);
    window.addEventListener(ANALYTICS_CONSENT_CHANGED_EVENT, onChanged);
    return () => {
      window.removeEventListener(OPEN_ANALYTICS_PREFS_EVENT, onOpen);
      window.removeEventListener(ANALYTICS_CONSENT_CHANGED_EVENT, onChanged);
    };
  }, []);

  const handleAccept = () => {
    const next = grantAnalyticsConsent({
      pathname: currentPathname,
      adStorage: 'denied',
    });
    setPrefs(next);
    setPrefsOpen(false);
  };

  const handleReject = () => {
    const next = rejectAnalyticsConsent();
    setPrefs(next);
    setPrefsOpen(false);
  };

  const showBanner = prefs.status === 'unset' && !prefsOpen;

  return (
    <>
      {showBanner && (
        <aside
          role="dialog"
          aria-live="polite"
          aria-label="Analytics privacy consent"
          className="fixed bottom-4 left-4 right-4 sm:left-auto sm:right-5 sm:max-w-md z-40 rounded-2xl bg-[#150d09]/96 border border-[#dfc471]/40 text-[#ede4dc] p-4 shadow-2xl backdrop-blur-md"
        >
          <div className="flex items-start gap-3">
            <span className="w-8 h-8 rounded-full bg-[#251a13] border border-[#dfc471]/35 flex items-center justify-center text-[#dfc471] shrink-0 mt-0.5">
              <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            </span>
            <div className="space-y-2.5 text-xs min-w-0">
              <div>
                <h2 className="font-serif text-sm font-semibold text-[#f9f6f2]">
                  Privacy &amp; Shopping Experience Analytics
                </h2>
                <p className="mt-1 text-[11px] leading-relaxed text-[#d5c4b4]/85">
                  With your consent, Royal Harvest uses Microsoft Clarity strictly on storefront pages to understand navigation and improve shopping usability. Personal details, addresses, and payment inputs are masked and never sold.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={handleAccept}
                  className="px-3.5 py-1.5 rounded-full text-[11px] font-semibold bg-[#dfc471] text-[#0d0805] hover:brightness-110 transition-all cursor-pointer"
                >
                  Accept Analytics
                </button>
                <button
                  type="button"
                  onClick={handleReject}
                  className="px-3.5 py-1.5 rounded-full text-[11px] font-medium bg-[#251a13] text-[#ede4dc] border border-[#38281d] hover:border-[#dfc471]/50 transition-colors cursor-pointer"
                >
                  Reject Analytics
                </button>
                <button
                  type="button"
                  onClick={() => setPrefsOpen(true)}
                  className="inline-flex items-center gap-1 px-2 py-1 text-[11px] text-[#dfc471] hover:underline cursor-pointer"
                >
                  <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                  <span>Details</span>
                </button>
              </div>
            </div>
          </div>
        </aside>
      )}

      {prefsOpen && (
        <div
          className="fixed inset-0 z-50 bg-[#0d0805]/80 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="analytics-prefs-title"
          onClick={() => setPrefsOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-[#150d09] border border-[#dfc471]/40 text-[#ede4dc] p-6 shadow-2xl space-y-4 text-xs"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#38281d]">
              <div>
                <h2 id="analytics-prefs-title" className="font-serif text-xl text-[#f9f6f2]">
                  Analytics Preferences
                </h2>
                <p className="text-[11px] text-[#d5c4b4]/75 mt-0.5">
                  Manage storefront usability telemetry under DPDP privacy controls.
                </p>
              </div>
              <button
                type="button"
                aria-label="Close analytics preferences"
                onClick={() => setPrefsOpen(false)}
                className="p-1.5 rounded-lg text-[#d5c4b4] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5">
              <div className="p-3 rounded-2xl bg-[#1c120c] border border-[#38281d] flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-[#f9f6f2]">Essential Storefront Functions</div>
                  <div className="text-[11px] text-[#d5c4b4]/75">
                    Authentication session, CSRF security, and cart persistence.
                  </div>
                </div>
                <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-emerald-950/70 text-emerald-300 border border-emerald-500/30 shrink-0">
                  Always Active
                </span>
              </div>

              <div className="p-3 rounded-2xl bg-[#1c120c] border border-[#38281d] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#f9f6f2]">Storefront Experience Analytics</span>
                  <span
                    className={`text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full border shrink-0 ${
                      prefs.status === 'accepted'
                        ? 'bg-emerald-950/70 text-emerald-300 border-emerald-500/30'
                        : 'bg-[#251a13] text-[#d5c4b4] border-[#38281d]'
                    }`}
                  >
                    {prefs.status === 'accepted'
                      ? 'Accepted'
                      : prefs.status === 'rejected'
                        ? 'Rejected'
                        : 'Not Selected'}
                  </span>
                </div>
                <p className="text-[11px] text-[#d5c4b4]/80 leading-relaxed">
                  Uses Microsoft Clarity (`analytics_Storage: {prefs.analytics_Storage}`, `ad_Storage: {prefs.ad_Storage}`) strictly on public storefront routes. Customer accounts, addresses, checkout forms, order history, and passwords remain explicitly masked.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={handleReject}
                className="px-4 py-2 rounded-full text-xs font-medium bg-[#251a13] text-[#ede4dc] border border-[#38281d] hover:border-[#dfc471]/50 cursor-pointer"
              >
                {prefs.status === 'accepted' ? 'Withdraw & Reject' : 'Reject Analytics'}
              </button>
              <button
                type="button"
                onClick={handleAccept}
                className="px-5 py-2 rounded-full text-xs font-semibold bg-[#dfc471] text-[#0d0805] hover:brightness-110 cursor-pointer"
              >
                Accept Analytics
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
