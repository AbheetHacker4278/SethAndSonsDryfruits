import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { PRODUCTS, type CatalogProduct, isSuratCity, GUEST_HIDDEN_PRODUCT_IDS } from '../data/products';
import {
  ApiError,
  apiRequest,
  AuthUser,
  fetchPublicCategories,
  fetchPublicSettings,
  fetchPublishedProducts,
  type PublicCategory,
  type PublicSettingsPayload,
} from '../services/api';
import { adjustProductListForMargin } from '../utils/priceCalculator';

interface AuthContextValue {
  user: AuthUser | null;
  loading: boolean;
  googleOAuthEnabled: boolean;
  googleOneTapEnabled: boolean;
  googleClientId: string | null;
  products: CatalogProduct[];
  categories: PublicCategory[];
  publicSettings: PublicSettingsPayload | null;
  profitMargin: number;
  shippingFee: number;
  shippingCity: string;
  isSurat: boolean;
  hasCompleteShippingAddress: boolean;
  refreshProducts: () => Promise<void>;
  refreshPublicSettings: () => Promise<void>;
  refreshUser: () => Promise<AuthUser | null>;
  signInWithGoogleCredential: (credential: string) => Promise<{ user: AuthUser; isNewUser: boolean }>;
  linkGoogleCredential: (
    credential: string
  ) => Promise<{ message: string; user: AuthUser; alreadyConnected: boolean }>;
  setUser: (user: AuthUser | null) => void;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const RETRY_DELAYS_MS = [800, 1500, 2500];

function isTransientApiFailure(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.status === 502 || err.status === 503 || err.status === 504;
  }
  return err instanceof TypeError;
}

async function withTransientRetry<T>(fn: () => Promise<T>, isCancelled?: () => boolean): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (!isTransientApiFailure(err) || attempt >= RETRY_DELAYS_MS.length || isCancelled?.()) {
        throw err;
      }
      const waitMs = RETRY_DELAYS_MS[attempt++];
      await new Promise(resolve => setTimeout(resolve, waitMs));
      if (isCancelled?.()) throw err;
    }
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleOAuthEnabled, setGoogleOAuthEnabled] = useState(false);
  const [googleOneTapEnabled, setGoogleOneTapEnabled] = useState(false);
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);
  const [rawProducts, setRawProducts] = useState<CatalogProduct[]>(PRODUCTS);
  const [productsLoadedFromApi, setProductsLoadedFromApi] = useState(false);
  const [categories, setCategories] = useState<PublicCategory[]>([]);
  const [publicSettings, setPublicSettings] = useState<PublicSettingsPayload | null>(null);
  const [sessionChecked, setSessionChecked] = useState(false);

  const shippingAddress = user?.shippingAddress;
  const shippingCity = shippingAddress?.city?.trim() || '';
  const hasShippingCity = Boolean(shippingCity);
  const isSurat = Boolean(user && hasShippingCity && isSuratCity(shippingCity));
  const profitMargin = user
    ? (hasShippingCity ? (isSurat ? 25 : 40) : (user.profitMargin ?? 25))
    : 25;
  const shippingFee = user ? (isSurat ? 0 : 158) : 158;
  const hasCompleteShippingAddress = Boolean(
    user &&
      shippingAddress &&
      shippingAddress.fullName?.trim() &&
      shippingAddress.phone?.trim() &&
      (shippingAddress.houseFlat?.trim() ||
        shippingAddress.streetArea?.trim() ||
        shippingAddress.addressLine?.trim()) &&
      shippingAddress.city?.trim() &&
      shippingAddress.state?.trim() &&
      shippingAddress.pincode?.trim()
  );

  const products = useMemo(() => {
    if (productsLoadedFromApi) {
      return rawProducts;
    }
    return adjustProductListForMargin(rawProducts, profitMargin);
  }, [rawProducts, profitMargin, productsLoadedFromApi]);

  const applyBrowserBranding = useCallback((settings: PublicSettingsPayload | null) => {
    if (typeof document === 'undefined' || !settings?.website) return;
    if (settings.website.brandName) {
      document.title = `${settings.website.brandName} — Sourced From Jammu`;
    }
    if (settings.website.faviconUrl) {
      const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
      if (link && link.getAttribute('href') !== settings.website.faviconUrl) {
        link.href = settings.website.faviconUrl;
      }
    }
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const data = await withTransientRetry(() =>
        apiRequest<{ user: AuthUser | null }>('/api/auth/me')
      );
      setUser(data.user);
      return data.user;
    } catch {
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshProducts = useCallback(async () => {
    try {
      const [list, cats] = await Promise.all([
        withTransientRetry(() => fetchPublishedProducts()),
        withTransientRetry(() => fetchPublicCategories()).catch(() => []),
      ]);
      if (list.length > 0) {
        setRawProducts(list);
        setProductsLoadedFromApi(true);
      }
      if (cats.length > 0) setCategories(cats);
    } catch {
      // retain static fallback if backend unreachable
    }
  }, []);

  const refreshPublicSettings = useCallback(async () => {
    try {
      const data = await withTransientRetry(() => fetchPublicSettings());
      setPublicSettings(data);
      applyBrowserBranding(data);
    } catch {
      // retain static fallback when offline
    }
  }, [applyBrowserBranding]);

  useEffect(() => {
    let cancelled = false;
    const isCancelled = () => cancelled;

    void withTransientRetry(() => apiRequest<{ user: AuthUser | null }>('/api/auth/me'), isCancelled)
      .then(data => {
        if (!cancelled) setUser(data.user);
      })
      .catch(() => {
        if (!cancelled) setUser(null);
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
          setSessionChecked(true);
        }
      });

    void withTransientRetry(() => fetchPublishedProducts(), isCancelled)
      .then(list => {
        if (!cancelled && list.length > 0) {
          setRawProducts(list);
          setProductsLoadedFromApi(true);
        }
      })
      .catch(() => {
        // retain fallback catalog when offline
      });

    void withTransientRetry(() => fetchPublicCategories(), isCancelled)
      .then(cats => {
        if (!cancelled && cats.length > 0) setCategories(cats);
      })
      .catch(() => {
        // non-fatal; categories fallback derived from products
      });

    void withTransientRetry(() => fetchPublicSettings(), isCancelled)
      .then(data => {
        if (!cancelled) {
          setPublicSettings(data);
          applyBrowserBranding(data);
        }
      })
      .catch(() => {
        // retain default branding when offline
      });

    void withTransientRetry(
      () =>
        apiRequest<{
          googleOAuthEnabled: boolean;
          googleOneTapEnabled?: boolean;
          googleClientId?: string | null;
        }>('/api/auth/config'),
      isCancelled
    )
      .then(cfg => {
        if (!cancelled) {
          setGoogleOAuthEnabled(Boolean(cfg.googleOAuthEnabled));
          setGoogleOneTapEnabled(Boolean(cfg.googleOneTapEnabled ?? cfg.googleClientId));
          setGoogleClientId(cfg.googleClientId || null);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setGoogleOAuthEnabled(false);
          setGoogleOneTapEnabled(false);
          setGoogleClientId(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [applyBrowserBranding]);

  // Re-fetch products when user authentication or delivery city changes so server-calculated prices refresh
  useEffect(() => {
    if (sessionChecked) {
      void refreshProducts();
    }
  }, [user?.id, user?.shippingAddress?.city, profitMargin, sessionChecked, refreshProducts]);

  useEffect(() => {
    const onExpired = () => {
      setUser(null);
    };
    window.addEventListener('as:session-expired', onExpired);
    return () => window.removeEventListener('as:session-expired', onExpired);
  }, []);

  const signInWithGoogleCredential = useCallback(async (credential: string) => {
    const res = await apiRequest<{ user: AuthUser; isNewUser?: boolean }>('/api/auth/google/one-tap', {
      method: 'POST',
      body: { credential },
    });
    setUser(res.user);
    return { user: res.user, isNewUser: Boolean(res.isNewUser) };
  }, []);

  const linkGoogleCredential = useCallback(async (credential: string) => {
    const res = await apiRequest<{
      message: string;
      user: AuthUser;
      alreadyConnected?: boolean;
    }>('/api/auth/google/link', {
      method: 'POST',
      body: { credential },
    });
    setUser(res.user);
    return {
      message: res.message,
      user: res.user,
      alreadyConnected: Boolean(res.alreadyConnected),
    };
  }, []);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // clear local session even if server request fails
    } finally {
      setUser(null);
    }
  }, []);

  const contextValue = useMemo(() => ({
    user,
    loading,
    googleOAuthEnabled,
    googleOneTapEnabled,
    googleClientId,
    products,
    categories,
    publicSettings,
    profitMargin,
    shippingFee,
    shippingCity,
    isSurat,
    hasCompleteShippingAddress,
    refreshProducts,
    refreshPublicSettings,
    refreshUser,
    signInWithGoogleCredential,
    linkGoogleCredential,
    setUser,
    logout,
  }), [user, loading, googleOAuthEnabled, googleOneTapEnabled, googleClientId, products, categories, publicSettings, profitMargin, shippingFee, shippingCity, isSurat, hasCompleteShippingAddress, refreshProducts, refreshPublicSettings, refreshUser, signInWithGoogleCredential, linkGoogleCredential, setUser, logout]);

  return (
    <AuthContext.Provider
      value={contextValue}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}

