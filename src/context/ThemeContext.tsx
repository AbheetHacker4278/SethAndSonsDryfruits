import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';

export type ThemeMode = 'light' | 'dark';

export interface ThemeTransitionOrigin {
  x?: number;
  y?: number;
  sourceEl?: HTMLElement | null;
}

const STORAGE_KEY = 'rh_theme';

interface ThemeContextValue {
  theme: ThemeMode;
  isDark: boolean;
  setTheme: (next: ThemeMode) => void;
  toggleTheme: (origin?: ThemeTransitionOrigin) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

function isAdminRouteActive(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.location.pathname.startsWith('/admin') ||
    window.location.port === '8000'
  );
}

function getSystemTheme(): ThemeMode {
  if (typeof window === 'undefined' || !window.matchMedia) return 'light';
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function readInitialTheme(): ThemeMode {
  if (typeof document !== 'undefined') {
    const preset = document.documentElement.dataset.theme;
    if (preset === 'light' || preset === 'dark') return preset;
  }
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // ignore storage errors
  }
  return getSystemTheme();
}

function applyThemeToDom(theme: ThemeMode) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  if (isAdminRouteActive()) {
    root.dataset.admin = 'true';
    root.removeAttribute('data-theme');
    root.classList.remove('light', 'dark');
    root.style.colorScheme = 'light';
    return;
  }

  delete root.dataset.admin;
  root.dataset.theme = theme;
  root.classList.remove('light', 'dark');
  root.classList.add(theme);
  root.style.colorScheme = theme;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', theme === 'dark' ? '#10100F' : '#FAF8F3');
  }
}

function resolveTransitionCoordinates(origin?: ThemeTransitionOrigin) {
  if (typeof window === 'undefined') {
    return { x: 0, y: 0, maxRadius: 0 };
  }
  let x = origin?.x;
  let y = origin?.y;
  if ((typeof x !== 'number' || typeof y !== 'number' || (x === 0 && y === 0)) && origin?.sourceEl) {
    const rect = origin.sourceEl.getBoundingClientRect();
    x = rect.left + rect.width / 2;
    y = rect.top + rect.height / 2;
  }
  const cx = typeof x === 'number' && Number.isFinite(x) ? x : window.innerWidth / 2;
  const cy = typeof y === 'number' && Number.isFinite(y) ? y : 32;
  const maxRadius = Math.hypot(
    Math.max(cx, window.innerWidth - cx),
    Math.max(cy, window.innerHeight - cy)
  );
  return { x: cx, y: cy, maxRadius };
}

/**
 * Pure GPU compositor layer (`transform: scale3d(...)` + `opacity` only) providing a
 * 60fps Fade Flow Towards Outside (to Dark) / Fade Flow Towards Inside (to Light) pulse
 * with zero per-frame CPU clip-path mask rasterization.
 */
function launchGpuFadeFlowAura(
  origin: ThemeTransitionOrigin | undefined,
  isToDark: boolean
) {
  if (typeof document === 'undefined' || typeof document.body === 'undefined') return;
  const { x, y, maxRadius } = resolveTransitionCoordinates(origin);
  const baseSize = 240;
  const endScale = Math.max(2, Math.ceil((maxRadius * 2.2) / baseSize));

  const aura = document.createElement('div');
  aura.setAttribute('aria-hidden', 'true');
  aura.style.cssText = [
    'position:fixed',
    `left:${Math.round(x)}px`,
    `top:${Math.round(y)}px`,
    `width:${baseSize}px`,
    `height:${baseSize}px`,
    'border-radius:9999px',
    'pointer-events:none',
    'z-index:9999',
    'will-change:transform,opacity',
    `background:${
      isToDark
        ? 'radial-gradient(circle, rgba(16,16,15,0.48) 0%, rgba(198,161,91,0.16) 52%, transparent 74%)'
        : 'radial-gradient(circle, rgba(250,248,243,0.52) 0%, rgba(198,161,91,0.18) 52%, transparent 74%)'
    }`,
  ].join(';');

  document.body.appendChild(aura);

  if (typeof aura.animate === 'function') {
    const startTransform = isToDark
      ? 'translate3d(-50%, -50%, 0) scale3d(0.15, 0.15, 1)'
      : `translate3d(-50%, -50%, 0) scale3d(${endScale}, ${endScale}, 1)`;
    const endTransform = isToDark
      ? `translate3d(-50%, -50%, 0) scale3d(${endScale}, ${endScale}, 1)`
      : 'translate3d(-50%, -50%, 0) scale3d(0.08, 0.08, 1)';

    const anim = aura.animate(
      isToDark
        ? [
            { transform: startTransform, opacity: 0.72 },
            { transform: endTransform, opacity: 0 },
          ]
        : [
            { transform: startTransform, opacity: 0.2 },
            { transform: 'translate3d(-50%, -50%, 0) scale3d(1.6, 1.6, 1)', opacity: 0.65, offset: 0.45 },
            { transform: endTransform, opacity: 0 },
          ],
      {
        duration: 420,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        fill: 'forwards',
      }
    );
    anim.onfinish = () => aura.remove();
    window.setTimeout(() => {
      if (aura.parentNode) aura.remove();
    }, 520);
  } else {
    aura.remove();
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setThemeState] = useState<ThemeMode>(readInitialTheme);

  useEffect(() => {
    applyThemeToDom(theme);
  }, [theme]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');

    const handleChange = (e: MediaQueryListEvent) => {
      try {
        const stored = window.localStorage.getItem(STORAGE_KEY);
        if (stored === 'light' || stored === 'dark') return;
      } catch {
        // ignore storage errors
      }
      setThemeState(e.matches ? 'dark' : 'light');
    };

    const handleStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && (e.newValue === 'light' || e.newValue === 'dark')) {
        setThemeState(e.newValue);
      }
    };

    media.addEventListener('change', handleChange);
    window.addEventListener('storage', handleStorage);
    return () => {
      media.removeEventListener('change', handleChange);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const persistTheme = (next: ThemeMode) => {
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
    persistTheme(next);
  }, []);

  const toggleTheme = useCallback(
    (origin?: ThemeTransitionOrigin) => {
      const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
      persistTheme(next);

      if (typeof document === 'undefined' || isAdminRouteActive()) {
        setThemeState(next);
        return;
      }

      const reduceMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

      const root = document.documentElement;
      const isToDark = next === 'dark';

      const docWithVt = document as Document & {
        startViewTransition?: (cb: () => void) => {
          ready?: Promise<void>;
          finished?: Promise<void>;
        };
      };

      if (typeof docWithVt.startViewTransition === 'function' && !reduceMotion) {
        // Freeze 300ms DOM property transitions so the GPU snapshots & blends two static textures cleanly at 60fps
        root.classList.add('rh-vt-active');
        root.style.setProperty('--rh-vt-old-z', isToDark ? '1' : '999');
        root.style.setProperty('--rh-vt-new-z', isToDark ? '999' : '1');

        const transition = docWithVt.startViewTransition(() => {
          flushSync(() => {
            setThemeState(next);
          });
          applyThemeToDom(next);
        });

        transition?.ready
          ?.then(() => {
            launchGpuFadeFlowAura(origin, isToDark);
            if (isToDark) {
              root.animate(
                { opacity: [0, 1] },
                {
                  duration: 340,
                  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                  pseudoElement: '::view-transition-new(root)',
                  fill: 'both',
                }
              );
            } else {
              root.animate(
                { opacity: [1, 0] },
                {
                  duration: 340,
                  easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                  pseudoElement: '::view-transition-old(root)',
                  fill: 'forwards',
                }
              );
            }
          })
          .catch(() => {
            // Gracefully ignored if browser cancels intermediate transition
          });

        const cleanupVt = () => {
          root.classList.remove('rh-vt-active');
          root.style.removeProperty('--rh-vt-old-z');
          root.style.removeProperty('--rh-vt-new-z');
        };
        if (transition?.finished) {
          transition.finished.finally(cleanupVt);
        } else {
          cleanupVt();
        }
        return;
      }

      if (!reduceMotion) {
        launchGpuFadeFlowAura(origin, isToDark);
        root.classList.add('rh-theme-flowing');
        window.setTimeout(() => {
          root.classList.remove('rh-theme-flowing');
        }, 360);
      }
      setThemeState(next);
    },
    [theme]
  );

  return (
    <ThemeContext.Provider value={{ theme, isDark: theme === 'dark', setTheme, toggleTheme }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error('useTheme must be used within a ThemeProvider');
  }
  return ctx;
}
