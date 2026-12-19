interface HeroChristmasDecorProps {
  isDark: boolean;
  shouldReduceMotion?: boolean;
}

/**
 * Renders the luxury festive Christmas hero overlay using Nano Banana generated
 * transparent WebP props (pine garnish, kraft gift box, hanging gold ornaments,
 * hammered brass saffron cluster) and delicate SVG fairy-light garlands.
 *
 * Strictly pointer-events-none so no buttons, cards, or text are ever blocked.
 */
export function HeroChristmasDecor({ isDark, shouldReduceMotion = false }: HeroChristmasDecorProps) {
  const twinkleClass = shouldReduceMotion ? '' : 'rh-xmas-twinkle';
  const twinkleDelayClass = shouldReduceMotion ? '' : 'rh-xmas-twinkle-delay';
  const twinkleSlowClass = shouldReduceMotion ? '' : 'rh-xmas-twinkle-slow';
  const swayClass = shouldReduceMotion ? '' : 'rh-xmas-ornament-sway';

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden select-none z-[2]">
      {/* Subtle Left Mountain Warm Fairy-Light Garland */}
      <svg
        viewBox="0 0 600 320"
        fill="none"
        className={`hidden sm:block absolute top-10 left-0 w-[44%] max-w-[560px] h-auto ${
          isDark ? 'opacity-95' : 'opacity-90'
        }`}
      >
        <defs>
          <radialGradient id="rhXmasBulbGlowL" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FFF7D6" stopOpacity="1" />
            <stop offset="32%" stopColor="#F8D27A" stopOpacity="0.82" />
            <stop offset="68%" stopColor="#E6B24C" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#E6B24C" stopOpacity="0" />
          </radialGradient>
          <filter id="rhXmasSoftBlurL" x="-50%" y="-50%" width="200%" height="200%">
            <feGaussianBlur stdDeviation="2.4" />
          </filter>
        </defs>

        {/* Sweeping thin champagne-gold light wire */}
        <path
          d="M -10 112 Q 95 162 215 104 Q 320 55 445 8"
          stroke={isDark ? 'rgba(246, 214, 134, 0.55)' : 'rgba(201, 157, 74, 0.52)'}
          strokeWidth="1.25"
        />

        {/* Delicate glowing snowflake charms on left wire */}
        <g transform="translate(152,126)" className={twinkleDelayClass} opacity="0.92">
          <circle r="13" fill="url(#rhXmasBulbGlowL)" />
          <path
            d="M0-7V7M-6-3.5L6 3.5M-6 3.5L6-3.5M-2-5.5L0-4L2-5.5M-2 5.5L0 4L2 5.5"
            stroke="#FFF3C4"
            strokeWidth="1"
            strokeLinecap="round"
          />
        </g>

        {/* Warm twinkling fairy bulbs */}
        {[
          { cx: 18, cy: 126, r: 10, cls: twinkleClass },
          { cx: 64, cy: 138, r: 14, cls: twinkleDelayClass },
          { cx: 112, cy: 134, r: 11, cls: twinkleSlowClass },
          { cx: 196, cy: 112, r: 15, cls: twinkleClass },
          { cx: 244, cy: 90, r: 12, cls: twinkleDelayClass },
          { cx: 294, cy: 67, r: 14, cls: twinkleSlowClass },
          { cx: 348, cy: 46, r: 12, cls: twinkleClass },
          { cx: 400, cy: 25, r: 11, cls: twinkleDelayClass },
        ].map((b, i) => (
          <g key={i} className={b.cls}>
            <circle cx={b.cx} cy={b.cy} r={b.r} fill="url(#rhXmasBulbGlowL)" />
            <circle cx={b.cx} cy={b.cy} r="2.6" fill="#FFFDF0" />
          </g>
        ))}

        {/* Soft ambient bokeh sparkles along lower left ridge */}
        {[
          { cx: 130, cy: 196, r: 9 },
          { cx: 230, cy: 162, r: 7 },
          { cx: 306, cy: 124, r: 8 },
        ].map((sp, i) => (
          <circle
            key={`sp-l-${i}`}
            cx={sp.cx}
            cy={sp.cy}
            r={sp.r}
            fill="url(#rhXmasBulbGlowL)"
            opacity={isDark ? '0.6' : '0.42'}
            filter="url(#rhXmasSoftBlurL)"
          />
        ))}
      </svg>

      {/* Subtle Right Mountain Warm Fairy-Light Garland */}
      <svg
        viewBox="0 0 600 420"
        fill="none"
        className={`hidden sm:block absolute top-12 right-0 w-[44%] max-w-[560px] h-auto ${
          isDark ? 'opacity-95' : 'opacity-90'
        }`}
      >
        <defs>
          <radialGradient id="rhXmasBulbGlowR" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#FFF7D6" stopOpacity="1" />
            <stop offset="32%" stopColor="#F8D27A" stopOpacity="0.82" />
            <stop offset="68%" stopColor="#E6B24C" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#E6B24C" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Sweeping upper right fairy wire */}
        <path
          d="M 185 8 Q 315 58 430 112 Q 525 154 610 176"
          stroke={isDark ? 'rgba(246, 214, 134, 0.52)' : 'rgba(201, 157, 74, 0.5)'}
          strokeWidth="1.25"
        />

        {/* Lower diagonal warm accent wire toward saffron corner */}
        <path
          d="M 412 246 Q 515 294 610 368"
          stroke={isDark ? 'rgba(246, 214, 134, 0.42)' : 'rgba(201, 157, 74, 0.42)'}
          strokeWidth="1.15"
        />

        {/* Upper wire bulbs */}
        {[
          { cx: 235, cy: 26, r: 10, cls: twinkleDelayClass },
          { cx: 292, cy: 48, r: 13, cls: twinkleClass },
          { cx: 348, cy: 73, r: 11, cls: twinkleSlowClass },
          { cx: 404, cy: 100, r: 14, cls: twinkleClass },
          { cx: 462, cy: 126, r: 15, cls: twinkleDelayClass },
          { cx: 522, cy: 150, r: 12, cls: twinkleSlowClass },
          { cx: 576, cy: 168, r: 12, cls: twinkleClass },
        ].map((b, i) => (
          <g key={`ru-${i}`} className={b.cls}>
            <circle cx={b.cx} cy={b.cy} r={b.r} fill="url(#rhXmasBulbGlowR)" />
            <circle cx={b.cx} cy={b.cy} r="2.6" fill="#FFFDF0" />
          </g>
        ))}

        {/* Lower wire bulbs */}
        {[
          { cx: 446, cy: 264, r: 11, cls: twinkleSlowClass },
          { cx: 498, cy: 292, r: 14, cls: twinkleClass },
          { cx: 548, cy: 324, r: 12, cls: twinkleDelayClass },
          { cx: 586, cy: 350, r: 11, cls: twinkleSlowClass },
        ].map((b, i) => (
          <g key={`rl-${i}`} className={b.cls}>
            <circle cx={b.cx} cy={b.cy} r={b.r} fill="url(#rhXmasBulbGlowR)" />
            <circle cx={b.cx} cy={b.cy} r="2.5" fill="#FFFDF0" />
          </g>
        ))}
      </svg>

      {/* Top-Left Pine Branch with Red Winter Berries & Pinecone (Nano Banana) */}
      <img
        src="/assets/christmas/christmas-pine-top-left.webp"
        alt=""
        decoding="async"
        className={`absolute top-12 sm:top-14 left-0 w-[135px] sm:w-[215px] lg:w-[255px] h-auto object-contain object-left-top transition-opacity duration-500 ${
          isDark ? 'opacity-85 drop-shadow-[0_6px_18px_rgba(0,0,0,0.55)]' : 'opacity-95 mix-blend-multiply'
        }`}
      />

      {/* Top-Right Hanging Gold Filigree Snowflake & Hammered Bauble (Nano Banana) */}
      <img
        src="/assets/christmas/christmas-ornaments-top-right.webp"
        alt=""
        decoding="async"
        className={`absolute top-12 sm:top-[3.5rem] right-0 sm:right-2 w-[82px] sm:w-[138px] lg:w-[162px] h-auto object-contain object-top transition-opacity duration-500 origin-top ${swayClass} ${
          isDark ? 'opacity-92 drop-shadow-[0_8px_20px_rgba(218,176,84,0.22)]' : 'opacity-96 mix-blend-multiply'
        }`}
      />

      {/* Bottom-Left Kraft Gift Box, Pine Cone, Berries & Gold Bauble (Nano Banana) */}
      <img
        src="/assets/christmas/christmas-gift-bottom-left.webp"
        alt=""
        decoding="async"
        className={`hidden md:block absolute bottom-0 left-0 w-[210px] lg:w-[255px] xl:w-[285px] h-auto object-contain object-left-bottom transition-opacity duration-500 ${
          isDark ? 'opacity-88 drop-shadow-[0_8px_24px_rgba(0,0,0,0.6)]' : 'opacity-98 mix-blend-multiply'
        }`}
      />

      {/* Bottom-Right Antique Brass Saffron Bowl, Crocus, Cinnamon & Ruby Bauble (Nano Banana) */}
      <img
        src="/assets/christmas/christmas-saffron-bottom-right.webp"
        alt=""
        decoding="async"
        className={`hidden md:block absolute bottom-0 right-0 w-[245px] lg:w-[300px] xl:w-[340px] h-auto object-contain object-right-bottom transition-opacity duration-500 ${
          isDark ? 'opacity-90 drop-shadow-[0_8px_26px_rgba(0,0,0,0.65)]' : 'opacity-98 mix-blend-multiply'
        }`}
      />

      {/* Mobile Subtle Corner Accents (keeps mobile text 100% unobstructed) */}
      <img
        src="/assets/christmas/christmas-gift-bottom-left.webp"
        alt=""
        decoding="async"
        className={`block md:hidden absolute bottom-0 left-0 w-[112px] h-auto object-contain object-left-bottom ${
          isDark ? 'opacity-50' : 'opacity-65 mix-blend-multiply'
        }`}
      />
      <img
        src="/assets/christmas/christmas-saffron-bottom-right.webp"
        alt=""
        decoding="async"
        className={`block md:hidden absolute bottom-0 right-0 w-[124px] h-auto object-contain object-right-bottom ${
          isDark ? 'opacity-50' : 'opacity-65 mix-blend-multiply'
        }`}
      />
    </div>
  );
}

/** Delicate 4-point gold twinkle star SVG matching the reference headline */
function GoldSparkleStar({
  className = '',
  isDark,
}: {
  className?: string;
  isDark: boolean;
}) {
  const fill = isDark ? '#F6D98B' : '#C8A04A';
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      className={`pointer-events-none select-none ${className}`}
    >
      <path
        d="M12 1.5C12.6 7.4 16.6 11.4 22.5 12C16.6 12.6 12.6 16.6 12 22.5C11.4 16.6 7.4 12.6 1.5 12C7.4 11.4 11.4 7.4 12 1.5Z"
        fill={fill}
        opacity="0.92"
      />
      <circle cx="12" cy="12" r="1.4" fill="#FFFDF2" opacity="0.9" />
    </svg>
  );
}

/**
 * Renders the festive Christmas Hero Headline matching the exact reference design:
 * - Santa red velvet hat perched on top-left of "W" in Welcome
 * - Holly sprig & red berries nestled on "o" in to
 * - Hanging ruby-red bauble ornament suspended from "s" in Sons
 * - Satin red ribbon bow tied on the top-left corner of "D" in DryFruits
 * - Subtle gold 4-point shimmer stars & gleaming heritage espresso/emerald lettering
 */
export function HeroChristmasHeadline({
  lead,
  brand,
  accent,
  isDark,
  shouldReduceMotion = false,
}: {
  lead: string;
  brand: string;
  accent: string;
  isDark: boolean;
  shouldReduceMotion?: boolean;
}) {
  const twinkleCls = shouldReduceMotion ? '' : 'rh-xmas-twinkle';
  const twinkleDelayCls = shouldReduceMotion ? '' : 'rh-xmas-twinkle-delay';
  const swayCls = shouldReduceMotion ? '' : 'rh-xmas-bauble-sway';

  const leadFirst = lead ? lead.slice(0, 1) : '';
  const leadMid = lead && lead.length > 2 ? lead.slice(1, -1) : '';
  const leadLast = lead && lead.length > 1 ? lead.slice(-1) : '';

  const brandMain = brand ? brand.slice(0, -1) : '';
  const brandLast = brand ? brand.slice(-1) : '';

  const accentFirst = accent ? accent.slice(0, 1) : '';
  const accentRest = accent ? accent.slice(1) : '';

  return (
    <h1 className="font-serif font-medium tracking-[-0.02em] leading-[1.09] text-4xl sm:text-5xl xl:text-[3.55rem] select-none pt-3 sm:pt-4">
      {/* LINE 1: [Santa Hat]Welcome to[Holly]  ✦ */}
      {lead && (
        <span
          className={`block relative whitespace-nowrap ${
            isDark ? 'rh-xmas-title-dark' : 'rh-xmas-title-light'
          }`}
        >
          <span className="relative inline-block">
            {leadFirst}
            <img
              src="/assets/christmas/headline-santa-hat.webp"
              alt=""
              aria-hidden="true"
              decoding="async"
              className="pointer-events-none select-none absolute -top-[0.42em] -left-[0.33em] w-[0.98em] h-auto max-w-none -rotate-[8deg] drop-shadow-[0_4px_8px_rgba(32,20,10,0.22)] z-10"
            />
          </span>
          {leadMid}
          {leadLast && (
            <span className="relative inline-block">
              {leadLast}
              <img
                src="/assets/christmas/headline-holly-sprig.webp"
                alt=""
                aria-hidden="true"
                decoding="async"
                className="pointer-events-none select-none absolute bottom-[0.02em] -right-[0.42em] w-[0.66em] h-auto max-w-none rotate-[6deg] drop-shadow-[0_2px_4px_rgba(24,40,22,0.18)] z-10"
              />
            </span>
          )}
          <GoldSparkleStar
            isDark={isDark}
            className={`inline-block w-[0.34em] h-[0.34em] ml-[0.65em] -mt-[0.14em] align-middle ${twinkleCls}`}
          />
        </span>
      )}

      {/* LINE 2: Seth And Sons[Hanging Red Bauble] */}
      {brand && (
        <span
          className={`block relative whitespace-nowrap ${
            isDark ? 'rh-xmas-title-dark' : 'rh-xmas-title-light'
          }`}
        >
          {brandMain}
          <span className="relative inline-block">
            {brandLast}
            <img
              src="/assets/christmas/headline-red-bauble.webp"
              alt=""
              aria-hidden="true"
              decoding="async"
              className={`pointer-events-none select-none absolute top-[0.82em] left-[58%] -translate-x-1/2 w-[0.66em] h-auto max-w-none origin-top drop-shadow-[0_4px_8px_rgba(120,18,18,0.22)] z-20 ${swayCls}`}
            />
          </span>
        </span>
      )}

      {/* LINE 3: [Red Ribbon Bow]DryFruits  ✦ */}
      {accent && (
        <span
          className={`block relative whitespace-nowrap ${
            isDark ? 'rh-xmas-accent-dark' : 'rh-xmas-accent-light'
          }`}
        >
          <span className="relative inline-block">
            {accentFirst}
            <img
              src="/assets/christmas/headline-red-bow.webp"
              alt=""
              aria-hidden="true"
              decoding="async"
              className="pointer-events-none select-none absolute -top-[0.04em] -left-[0.20em] w-[0.74em] h-auto max-w-none -rotate-[12deg] drop-shadow-[0_3px_6px_rgba(90,12,12,0.2)] z-10"
            />
          </span>
          {accentRest}
          <GoldSparkleStar
            isDark={isDark}
            className={`inline-block w-[0.38em] h-[0.38em] ml-[0.55em] translate-y-[0.08em] align-middle ${twinkleDelayCls}`}
          />
        </span>
      )}
    </h1>
  );
}

/** Delicate antique-gold filigree snowflake SVG accent shown beside hero headline in Christmas mode */
export function HeroChristmasSnowflakeAccent({ isDark }: { isDark: boolean }) {
  const stroke = isDark ? '#DFC471' : '#B99349';
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 36 36"
      fill="none"
      className="inline-block w-6 h-6 sm:w-8 sm:h-8 ml-2 -mt-1.5 align-middle opacity-85"
    >
      <g stroke={stroke} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M18 3V33M5.01 10.5L30.99 25.5M30.99 10.5L5.01 25.5" />
        <path d="M14.5 6.5L18 10L21.5 6.5M14.5 29.5L18 26L21.5 29.5" />
        <path d="M6.3 15.3L11.1 14L9.8 9.2M26.2 26.8L24.9 22L29.7 20.7" />
        <path d="M29.7 15.3L24.9 14L26.2 9.2M9.8 26.8L11.1 22L6.3 20.7" />
      </g>
      <circle cx="18" cy="18" r="2.2" fill={stroke} opacity="0.8" />
    </svg>
  );
}

export default HeroChristmasDecor;
