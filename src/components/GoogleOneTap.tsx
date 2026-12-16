import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { CheckCircle2, Sparkles, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ApiError, toApiUrl } from '../services/api';

interface GoogleCredentialResponse {
  credential?: string;
  select_by?: string;
}

interface GooglePromptMomentNotification {
  isDismissedMoment?: () => boolean;
  isNotDisplayed?: () => boolean;
  isSkippedMoment?: () => boolean;
}

interface GoogleAccountsIdApi {
  initialize: (config: {
    client_id: string;
    callback?: (response: GoogleCredentialResponse) => void;
    ux_mode?: 'popup' | 'redirect';
    login_uri?: string;
    auto_select?: boolean;
    cancel_on_tap_outside?: boolean;
    context?: 'signin' | 'signup' | 'use';
    use_fedcm_for_prompt?: boolean;
    itp_support?: boolean;
  }) => void;
  prompt: (momentListener?: (notification: GooglePromptMomentNotification) => void) => void;
  renderButton: (
    parent: HTMLElement,
    options: {
      type?: 'standard' | 'icon';
      theme?: 'outline' | 'filled_blue' | 'filled_black';
      size?: 'large' | 'medium' | 'small';
      text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
      shape?: 'rectangular' | 'pill' | 'circle' | 'square';
      logo_alignment?: 'left' | 'center';
      width?: number;
    }
  ) => void;
  cancel: () => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsIdApi;
      };
    };
  }
}

const GSI_SCRIPT_ID = 'google-identity-services-script';
const GSI_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const DISMISS_COOLDOWN_KEY = 'as_google_onetap_dismissed_at';
const DISMISS_COOLDOWN_MS = 30 * 60 * 1000;

let gsiLoadPromise: Promise<boolean> | null = null;
let initializedKey: string | null = null;
let credentialSubscribers = new Set<(credential: string) => void>();
let linkCredentialSubscribers = new Set<(credential: string) => void>();

export function loadGoogleIdentityScript(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  if (window.google?.accounts?.id) {
    return Promise.resolve(true);
  }
  if (gsiLoadPromise) {
    return gsiLoadPromise;
  }

  gsiLoadPromise = new Promise<boolean>(resolve => {
    const existing = document.getElementById(GSI_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      if (window.google?.accounts?.id) {
        resolve(true);
        return;
      }
      existing.addEventListener('load', () => resolve(Boolean(window.google?.accounts?.id)), { once: true });
      existing.addEventListener('error', () => {
        gsiLoadPromise = null;
        resolve(false);
      }, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.id = GSI_SCRIPT_ID;
    script.src = GSI_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(Boolean(window.google?.accounts?.id));
    script.onerror = () => {
      gsiLoadPromise = null;
      resolve(false);
    };
    document.head.appendChild(script);
  });

  return gsiLoadPromise;
}

function ensureGoogleInitialized(
  clientId: string,
  mode: 'prompt_fedcm' | 'redirect_button' | 'link_popup'
) {
  const gsi = window.google?.accounts?.id;
  if (!gsi || !clientId) return false;
  const key = `${clientId}:${mode}`;
  if (initializedKey !== key) {
    if (mode === 'redirect_button') {
      gsi.initialize({
        client_id: clientId,
        ux_mode: 'redirect',
        login_uri: toApiUrl('/api/auth/google/gsi-redirect'),
        cancel_on_tap_outside: true,
        context: 'signin',
        itp_support: true,
      });
    } else if (mode === 'link_popup') {
      gsi.initialize({
        client_id: clientId,
        ux_mode: 'popup',
        callback: (response: GoogleCredentialResponse) => {
          if (!response?.credential) return;
          for (const handler of linkCredentialSubscribers) {
            handler(response.credential);
          }
        },
        auto_select: false,
        cancel_on_tap_outside: true,
        context: 'use',
        itp_support: true,
      });
    } else {
      gsi.initialize({
        client_id: clientId,
        callback: (response: GoogleCredentialResponse) => {
          if (!response?.credential) return;
          for (const handler of credentialSubscribers) {
            handler(response.credential);
          }
        },
        auto_select: false,
        cancel_on_tap_outside: true,
        context: 'signin',
        use_fedcm_for_prompt: true,
        itp_support: true,
      });
    }
    initializedKey = key;
  }
  return true;
}

function GoogleLogoIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 5c1.6 0 3 .6 4.1 1.6l3.1-3.1C17.3 1.8 14.8 1 12 1 7.5 1 3.7 3.6 1.9 7.3l3.7 2.9C6.5 7.4 9 5 12 5z"
      />
      <path
        fill="#4285F4"
        d="M23.5 12.3c0-.8-.1-1.7-.2-2.3H12v4.5h6.5c-.3 1.5-1.1 2.8-2.4 3.7l3.7 2.9c2.2-2 3.7-5 3.7-8.8z"
      />
      <path
        fill="#FBBC05"
        d="M5.6 14.8c-.2-.7-.4-1.5-.4-2.3s.1-1.6.4-2.3L1.9 7.3C.7 9.7 0 12.3 0 15s.7 5.3 1.9 7.7l3.7-2.9c-.2-.7-.4-1.5-.4-2.3z"
      />
      <path
        fill="#34A853"
        d="M12 23c3.2 0 6-1.1 8-3l-3.7-2.9c-1.1.7-2.5 1.2-4.3 1.2-3 0-5.5-2-6.4-4.8L1.9 16.4C3.7 20.1 7.5 23 12 23z"
      />
    </svg>
  );
}

/**
 * Floating Google One-Tap Sign-In prompt shown automatically on Storefront pages for signed-out visitors.
 */
export function GoogleOneTapPrompt() {
  const { user, loading, googleOneTapEnabled, googleClientId, signInWithGoogleCredential } = useAuth();
  const location = useLocation();
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const signingInRef = useRef(false);

  // Skip floating prompt on Login/Register pages where explicit Google buttons already handle auth cleanly
  const isAuthPage =
    location.pathname.startsWith('/login') || location.pathname.startsWith('/register');

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (loading || user || !googleOneTapEnabled || !googleClientId || isAuthPage) {
      try {
        window.google?.accounts?.id?.cancel?.();
      } catch {
        // ignore cleanup
      }
      return;
    }

    let cancelled = false;

    const handleCredential = async (credential: string) => {
      if (signingInRef.current) return;
      signingInRef.current = true;
      try {
        const res = await signInWithGoogleCredential(credential);
        if (cancelled) return;
        try {
          sessionStorage.removeItem(DISMISS_COOLDOWN_KEY);
        } catch {
          // ignore storage unavailability
        }
        setNotice({
          type: 'ok',
          text: res.isNewUser
            ? `Welcome to Seth & Sons, ${res.user.name}!`
            : `Signed in via Google as ${res.user.name}.`,
        });
      } catch (err) {
        if (!cancelled) {
          setNotice({
            type: 'err',
            text:
              err instanceof ApiError
                ? err.message
                : 'Google One-Tap sign-in could not be verified. Please try the Sign In page.',
          });
        }
      } finally {
        signingInRef.current = false;
      }
    };

    credentialSubscribers.add(handleCredential);

    try {
      const dismissedAt = Number(sessionStorage.getItem(DISMISS_COOLDOWN_KEY) || 0);
      if (dismissedAt > 0 && Date.now() - dismissedAt < DISMISS_COOLDOWN_MS) {
        return () => {
          cancelled = true;
          credentialSubscribers.delete(handleCredential);
        };
      }
    } catch {
      // ignore storage unavailability
    }

    void loadGoogleIdentityScript().then(loaded => {
      if (cancelled || !loaded) return;
      if (!ensureGoogleInitialized(googleClientId, 'prompt_fedcm')) return;

      try {
        window.google?.accounts?.id?.prompt(notification => {
          if (
            notification?.isDismissedMoment?.() ||
            notification?.isNotDisplayed?.() ||
            notification?.isSkippedMoment?.()
          ) {
            try {
              sessionStorage.setItem(DISMISS_COOLDOWN_KEY, String(Date.now()));
            } catch {
              // ignore storage unavailability
            }
          }
        });
      } catch {
        // GIS prompt is progressive enhancement; fallback button remains on /login & /register
      }
    });

    return () => {
      cancelled = true;
      credentialSubscribers.delete(handleCredential);
      try {
        window.google?.accounts?.id?.cancel?.();
      } catch {
        // ignore cleanup failure
      }
    };
  }, [
    loading,
    user,
    googleOneTapEnabled,
    googleClientId,
    isAuthPage,
    signInWithGoogleCredential,
  ]);

  if (!notice) return null;

  return (
    <div className="fixed bottom-5 right-5 z-[70] max-w-sm rounded-2xl border border-[#dfc471]/60 bg-[#140C08]/95 backdrop-blur-md px-4 py-3 text-xs text-[#faf6f0] shadow-[0_18px_45px_rgba(0,0,0,0.45)] flex items-center gap-2.5">
      {notice.type === 'ok' ? (
        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
      ) : (
        <Sparkles className="w-4 h-4 text-amber-400 shrink-0" />
      )}
      <span className="leading-snug flex-1">{notice.text}</span>
      <button
        type="button"
        onClick={() => setNotice(null)}
        aria-label="Close notification"
        className="text-[#d5c4b4]/70 hover:text-white cursor-pointer p-0.5"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

/**
 * Reliable Google Sign-In / Sign-Up button for Login & Register pages:
 * Uses full-page OAuth 2.0 redirect when configured (immune to Chrome FedCM cooldowns & COOP popup postMessage blocks),
 * or GIS ux_mode="redirect" button when only GOOGLE_CLIENT_ID is present.
 */
export function GoogleSignInButton({
  mode = 'signin',
}: {
  mode?: 'signin' | 'signup';
}) {
  const { googleOneTapEnabled, googleOAuthEnabled, googleClientId } = useAuth();
  const btnContainerRef = useRef<HTMLDivElement | null>(null);
  const [gsiReady, setGsiReady] = useState(false);

  const shouldUseGisRedirectButton = !googleOAuthEnabled && googleOneTapEnabled && Boolean(googleClientId);

  useEffect(() => {
    if (!shouldUseGisRedirectButton || !googleClientId) {
      setGsiReady(false);
      return;
    }

    let cancelled = false;
    void loadGoogleIdentityScript().then(loaded => {
      if (cancelled || !loaded || !btnContainerRef.current) return;
      if (!ensureGoogleInitialized(googleClientId, 'redirect_button')) return;

      try {
        btnContainerRef.current.innerHTML = '';
        window.google?.accounts?.id?.renderButton(btnContainerRef.current, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: mode === 'signup' ? 'signup_with' : 'continue_with',
          shape: 'pill',
          logo_alignment: 'left',
          width: 320,
        });
        setGsiReady(true);
      } catch {
        setGsiReady(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [shouldUseGisRedirectButton, googleClientId, mode]);

  if (!googleOneTapEnabled && !googleOAuthEnabled) {
    return null;
  }

  return (
    <div className="space-y-2.5">
      {googleOAuthEnabled ? (
        <a
          href={toApiUrl('/api/auth/google')}
          className="w-full py-3.5 px-6 rounded-full text-xs font-bold tracking-wider uppercase bg-white/95 hover:bg-white dark:bg-[#21150E]/85 dark:hover:bg-[#281A12]/95 backdrop-blur-xs text-[#281A12] dark:text-[#faf6f0] border-2 border-[#543d2c]/45 dark:border-[#543d2c] hover:border-[#dfc471] transition-all flex items-center justify-center gap-3 shadow-sm hover:shadow-[0_0_20px_rgba(223,196,113,0.18)]"
        >
          <GoogleLogoIcon />
          <span>{mode === 'signup' ? 'Sign up with Google' : 'Continue with Google'}</span>
        </a>
      ) : (
        <div className="flex flex-col items-center justify-center">
          <div
            ref={btnContainerRef}
            className="min-h-[42px] flex items-center justify-center"
          />
          {gsiReady && (
            <p className="text-[11px] text-[#5C4634] dark:text-[#d5c4b4]/85 font-medium tracking-wide mt-1.5">
              Instant One-Tap authentication powered by Google
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Connect Google button for signed-in patrons inside My Profile:
 * Uses OAuth 2.0 redirect (`intent=link`) when configured, or GIS credential verification fallback.
 */
export function GoogleProfileConnectButton({
  onSuccess,
  onError,
}: {
  onSuccess?: (message: string) => void;
  onError?: (message: string) => void;
}) {
  const { googleOneTapEnabled, googleOAuthEnabled, googleClientId, linkGoogleCredential } = useAuth();
  const btnContainerRef = useRef<HTMLDivElement | null>(null);
  const linkingRef = useRef(false);
  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);
  onSuccessRef.current = onSuccess;
  onErrorRef.current = onError;
  const [gsiReady, setGsiReady] = useState(false);

  const shouldUseGisButton = !googleOAuthEnabled && googleOneTapEnabled && Boolean(googleClientId);

  useEffect(() => {
    if (!shouldUseGisButton || !googleClientId) {
      setGsiReady(false);
      return;
    }

    let cancelled = false;
    const handleCredential = async (credential: string) => {
      if (linkingRef.current) return;
      linkingRef.current = true;
      try {
        const res = await linkGoogleCredential(credential);
        if (!cancelled) {
          onSuccessRef.current?.(res.message);
        }
      } catch (err) {
        if (!cancelled) {
          onErrorRef.current?.(
            err instanceof ApiError
              ? err.message
              : 'Could not connect Google account. Please try again.'
          );
        }
      } finally {
        linkingRef.current = false;
      }
    };

    linkCredentialSubscribers.add(handleCredential);

    void loadGoogleIdentityScript().then(loaded => {
      if (cancelled || !loaded || !btnContainerRef.current) return;
      if (!ensureGoogleInitialized(googleClientId, 'link_popup')) return;

      try {
        btnContainerRef.current.innerHTML = '';
        window.google?.accounts?.id?.renderButton(btnContainerRef.current, {
          type: 'standard',
          theme: 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'pill',
          logo_alignment: 'left',
          width: 280,
        });
        setGsiReady(true);
      } catch {
        setGsiReady(false);
      }
    });

    return () => {
      cancelled = true;
      linkCredentialSubscribers.delete(handleCredential);
    };
  }, [shouldUseGisButton, googleClientId, linkGoogleCredential]);

  if (!googleOneTapEnabled && !googleOAuthEnabled) {
    return null;
  }

  return (
    <div className="inline-flex flex-col items-start gap-2">
      {googleOAuthEnabled ? (
        <a
          href={toApiUrl('/api/auth/google?intent=link')}
          className="inline-flex items-center justify-center gap-2.5 px-5 py-2.5 rounded-full text-xs font-semibold uppercase tracking-wider bg-white hover:bg-[#faf6f0] dark:bg-[#21150E] dark:hover:bg-[#281A12] text-[#281A12] dark:text-[#faf6f0] border border-[#C6A15B]/60 dark:border-[#543d2c] hover:border-[#dfc471] transition-all shadow-xs"
        >
          <GoogleLogoIcon />
          <span>Connect with Google</span>
        </a>
      ) : (
        <div className="flex flex-col items-start gap-1">
          <div ref={btnContainerRef} className="min-h-[42px] flex items-center" />
          {gsiReady && (
            <span className="text-[11px] text-[#d5c4b4]/75">
              Choose the Google account to connect with your profile.
            </span>
          )}
        </div>
      )}
    </div>
  );
}
