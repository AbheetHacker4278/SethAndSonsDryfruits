interface HeroNewYearAccentProps {
  isDark: boolean;
  shouldReduceMotion?: boolean;
}

/**
 * Minimal, razor-sharp luxury New Year 2027 accent overlay for #hero.
 * Uses pure lightweight vector champagne-gold sparkles & tiny dots tucked
 * symmetrically into the upper outer margins — zero bulky props or images.
 */
export function HeroNewYearAccent({ isDark, shouldReduceMotion = false }: HeroNewYearAccentProps) {
  const twinkleA = shouldReduceMotion ? '' : 'rh-ny-twinkle';
  const twinkleB = shouldReduceMotion ? '' : 'rh-ny-twinkle-delay';
  const gold = isDark ? '#F5D384' : '#C49A45';
  const bright = isDark ? '#FFF7D6' : '#E5B952';

  const leftStars = [
    { x: 64, y: 120, s: 0.9, cls: twinkleA },
    { x: 148, y: 92, s: 0.62, cls: twinkleB },
    { x: 112, y: 186, s: 0.52, cls: twinkleA },
    { x: 204, y: 148, s: 0.45, cls: twinkleB },
  ];

  const leftDots = [
    { cx: 88, cy: 158, r: 2 },
    { cx: 176, cy: 118, r: 1.8 },
    { cx: 48, cy: 204, r: 1.6 },
    { cx: 136, cy: 222, r: 1.5 },
    { cx: 230, cy: 96, r: 1.4 },
  ];

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden select-none z-[2]">
      {/* Symmetrical delicate vector sparkle glints (Desktop/Tablet) */}
      <svg
        viewBox="0 0 1440 360"
        fill="none"
        preserveAspectRatio="xMidYMin slice"
        className="hidden sm:block absolute top-0 inset-x-0 w-full h-auto"
      >
        {/* Left & mirrored Right 4-point gold stars */}
        {leftStars.map((st, idx) => (
          <g key={`star-${idx}`}>
            <g transform={`translate(${st.x}, ${st.y}) scale(${st.s})`} className={st.cls}>
              <path
                d="M0-11 L2.2-2.2 L11 0 L2.2 2.2 L0 11 L-2.2 2.2 L-11 0 L-2.2-2.2 Z"
                fill={gold}
                fillOpacity={isDark ? 0.9 : 0.78}
              />
              <circle r="1.8" fill={bright} fillOpacity="0.95" />
            </g>
            <g transform={`translate(${1440 - st.x}, ${st.y}) scale(${st.s})`} className={st.cls}>
              <path
                d="M0-11 L2.2-2.2 L11 0 L2.2 2.2 L0 11 L-2.2 2.2 L-11 0 L-2.2-2.2 Z"
                fill={gold}
                fillOpacity={isDark ? 0.9 : 0.78}
              />
              <circle r="1.8" fill={bright} fillOpacity="0.95" />
            </g>
          </g>
        ))}

        {/* Tiny symmetric champagne-gold confetti dots */}
        {leftDots.map((d, idx) => (
          <g key={`dot-${idx}`} opacity={isDark ? 0.65 : 0.52}>
            <circle cx={d.cx} cy={d.cy} r={d.r} fill={gold} />
            <circle cx={1440 - d.cx} cy={d.cy} r={d.r} fill={gold} />
          </g>
        ))}
      </svg>

      {/* Subtle corner sparkles on mobile */}
      <svg
        viewBox="0 0 420 180"
        fill="none"
        className="block sm:hidden absolute top-14 inset-x-0 w-full h-auto"
      >
        {[
          { x: 26, y: 28, s: 0.72 },
          { x: 394, y: 28, s: 0.72 },
          { x: 54, y: 66, s: 0.45 },
          { x: 366, y: 66, s: 0.45 },
        ].map((st, i) => (
          <g key={i} transform={`translate(${st.x}, ${st.y}) scale(${st.s})`} opacity={isDark ? 0.75 : 0.6}>
            <path d="M0-10 L2-2 L10 0 L2 2 L0 10 L-2 2 L-10 0 L-2-2 Z" fill={gold} />
          </g>
        ))}
      </svg>
    </div>
  );
}

/**
 * Refined minimal New Year 2027 greeting pill rendered neatly beside the hero eyebrow.
 */
export function HeroNewYearBadge({ isDark }: { isDark: boolean }) {
  return (
    <div
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-[10px] sm:text-[11px] font-semibold tracking-[0.06em] shadow-xs ${
        isDark
          ? 'bg-[#211E16]/90 border-[#C6A15B]/55 text-[#FCE59A]'
          : 'bg-[#FFFDF6]/95 border-[#D8B979] text-[#6B4A14]'
      }`}
    >
      <span aria-hidden="true" className="text-[#C89B3C]">✦</span>
      <span className="font-serif italic text-[12px] leading-none">Happy New Year 2027</span>
      <span aria-hidden="true" className="text-[#C89B3C]">✦</span>
    </div>
  );
}
