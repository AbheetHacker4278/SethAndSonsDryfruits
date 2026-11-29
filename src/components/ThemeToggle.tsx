import { useTheme } from '../context/ThemeContext';

interface ThemeToggleProps {
  className?: string;
  compact?: boolean;
}

/**
 * Animated Sun / Moon luxury theme switch.
 * Animates only transform & opacity along the 500ms deceleration curve,
 * respecting prefers-reduced-motion automatically via CSS utilities.
 */
export default function ThemeToggle({ className = '', compact = false }: ThemeToggleProps) {
  const { isDark, toggleTheme } = useTheme();
  const label = isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode';

  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      aria-label={label}
      title={label}
      onClick={e =>
        toggleTheme({
          x: e.clientX,
          y: e.clientY,
          sourceEl: e.currentTarget,
        })
      }
      className={`group relative inline-flex items-center rounded-full border p-1 transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] cursor-pointer select-none active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--rh-accent-primary)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--rh-bg-primary)] ${
        compact ? 'h-8 w-14' : 'h-9 w-16'
      } ${className}`}
      style={{
        backgroundColor: 'var(--rh-bg-secondary)',
        borderColor: 'var(--rh-border)',
      }}
    >
      {/* Subtle Ambient Track Icons */}
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute left-2 flex items-center justify-center transition-opacity duration-300 ${
          isDark ? 'opacity-45 text-[var(--rh-text-secondary)]' : 'opacity-0'
        }`}
      >
        <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
          <circle cx="12" cy="12" r="4" />
          <path d="M12 3v2M12 19v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M3 12h2M19 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41" />
        </svg>
      </span>
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute right-2 flex items-center justify-center transition-opacity duration-300 ${
          isDark ? 'opacity-0' : 'opacity-50 text-[var(--rh-text-secondary)]'
        }`}
      >
        <svg viewBox="0 0 24 24" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20.354 15.354A9 9 0 0 1 8.646 3.646 9.003 9.003 0 0 0 12 21a9.003 9.003 0 0 0 8.354-5.646Z" />
        </svg>
      </span>

      {/* Animated Sliding Thumb with Morphing Sun/Moon Icon */}
      <span
        aria-hidden="true"
        className={`relative flex items-center justify-center rounded-full shadow-sm border rh-motion-transform ${
          compact ? 'h-6 w-6' : 'h-7 w-7'
        } ${isDark ? (compact ? 'translate-x-6' : 'translate-x-7') : 'translate-x-0'}`}
        style={{
          backgroundColor: 'var(--rh-card-bg)',
          borderColor: 'var(--rh-accent-secondary)',
          color: 'var(--rh-accent-primary)',
        }}
      >
        {/* Sun icon (active in Light Mode) */}
        <svg
          viewBox="0 0 24 24"
          className={`absolute w-3.5 h-3.5 rh-motion-transform ${
            isDark
              ? 'opacity-0 scale-50 -rotate-90'
              : 'opacity-100 scale-100 rotate-0 group-hover:rotate-45'
          }`}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
        >
          <circle cx="12" cy="12" r="4.2" fill="currentColor" fillOpacity="0.16" />
          <path d="M12 2.5v2M12 19.5v2M5.28 5.28l1.42 1.42M17.3 17.3l1.42 1.42M2.5 12h2M19.5 12h2M5.28 18.72l1.42-1.42M17.3 6.7l1.42-1.42" />
        </svg>

        {/* Moon icon (active in Dark Mode) */}
        <svg
          viewBox="0 0 24 24"
          className={`absolute w-3.5 h-3.5 rh-motion-transform ${
            isDark
              ? 'opacity-100 scale-100 rotate-0 group-hover:-rotate-12'
              : 'opacity-0 scale-50 rotate-90'
          }`}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path
            d="M20.354 15.354A9 9 0 0 1 8.646 3.646 9.003 9.003 0 0 0 12 21a9.003 9.003 0 0 0 8.354-5.646Z"
            fill="currentColor"
            fillOpacity="0.18"
          />
        </svg>
      </span>
    </button>
  );
}
