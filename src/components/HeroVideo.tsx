import { useEffect, useMemo, useState, type MouseEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useMotionValue, useReducedMotion, useSpring, useTransform } from 'motion/react';
import { ArrowRight, Gift, Headphones, Leaf, MapPin, PackageCheck, ShieldCheck, Sparkles, Star, Truck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import type { CatalogProduct } from '../data/products';
import './HeroVideo.css';

const HERO_SPOTLIGHT_COUNT = 5;
const HERO_ROTATE_INTERVAL_MS = 4000;
const PREFERRED_SPOTLIGHT_IDS = [
  'kesar',
  'badam',
  'kaju',
  'pista',
  'akhrot',
  'anjeer-jammu',
  'kishmish-green',
];

interface HeroVideoProps {
  onExplore: () => void;
  onRequestOrder: (productId?: string) => void;
}

const HERITAGE_PILLARS = [
  {
    key: 'graded',
    title: 'Hand-Graded',
    subtitle: 'in Jammu',
    icon: 'leaf',
  },
  {
    key: 'fresh',
    title: 'Vacuum-Sealed',
    subtitle: 'Freshness',
    icon: 'seal',
  },
  {
    key: 'farms',
    title: 'From Trusted',
    subtitle: 'Kashmir Farms',
    icon: 'mountain',
  },
  {
    key: 'authentic',
    title: '100% Authentic',
    subtitle: 'Premium Quality',
    icon: 'shield',
  },
] as const;

function splitHeroTitle(rawTitle: string): { lead: string; brand: string; accent: string } {
  const cleaned = rawTitle.trim() || 'Welcome to Seth And Sons DryFruits';
  const match = cleaned.match(/^(Welcome\s+to)\s+(.+?)\s+(Dry\s*Fruits?)$/i);
  if (match) {
    return {
      lead: match[1],
      brand: match[2],
      accent: match[3],
    };
  }
  const words = cleaned.split(/\s+/);
  if (words.length >= 4) {
    return {
      lead: words.slice(0, 2).join(' '),
      brand: words.slice(2, -1).join(' '),
      accent: words[words.length - 1],
    };
  }
  if (words.length >= 2) {
    return {
      lead: words.slice(0, -1).join(' '),
      brand: '',
      accent: words[words.length - 1],
    };
  }
  return { lead: cleaned, brand: '', accent: '' };
}

function PillarIcon({ icon, isDark }: { icon: (typeof HERITAGE_PILLARS)[number]['icon']; isDark: boolean }) {
  const stroke = isDark ? '#DFC471' : '#8D6928';
  switch (icon) {
    case 'leaf':
      return <Leaf className="w-4 h-4" strokeWidth={1.7} style={{ color: stroke }} />;
    case 'seal':
      return (
        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="7" />
          <circle cx="12" cy="12" r="2.5" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
        </svg>
      );
    case 'mountain':
      return (
        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke={stroke} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 19l6-11 4.5 7 3-4.5L21 19H3z" />
          <path d="M8.5 11.5L10.5 13l2-2" />
        </svg>
      );
    case 'shield':
      return <ShieldCheck className="w-4 h-4" strokeWidth={1.7} style={{ color: stroke }} />;
  }
}

export function HeroVideo({ onExplore: _onExplore, onRequestOrder }: HeroVideoProps) {
  const navigate = useNavigate();
  const { products, publicSettings } = useAuth();
  const { isDark } = useTheme();
  const shouldReduceMotion = useReducedMotion();

  const rawMouseX = useMotionValue(0);
  const rawMouseY = useMotionValue(0);
  const smoothMouseX = useSpring(rawMouseX, { stiffness: 85, damping: 20, mass: 0.6 });
  const smoothMouseY = useSpring(rawMouseY, { stiffness: 85, damping: 20, mass: 0.6 });

  const farBirdsX = useTransform(smoothMouseX, [-0.5, 0.5], shouldReduceMotion ? [0, 0] : [-14, 14]);
  const farBirdsY = useTransform(smoothMouseY, [-0.5, 0.5], shouldReduceMotion ? [0, 0] : [-9, 9]);
  const midBirdsX = useTransform(smoothMouseX, [-0.5, 0.5], shouldReduceMotion ? [0, 0] : [-28, 28]);
  const midBirdsY = useTransform(smoothMouseY, [-0.5, 0.5], shouldReduceMotion ? [0, 0] : [-16, 16]);
  const midBirdsRotate = useTransform(smoothMouseX, [-0.5, 0.5], shouldReduceMotion ? [0, 0] : [-2.2, 2.2]);
  const nearBirdsX = useTransform(smoothMouseX, [-0.5, 0.5], shouldReduceMotion ? [0, 0] : [-42, 42]);
  const nearBirdsY = useTransform(smoothMouseY, [-0.5, 0.5], shouldReduceMotion ? [0, 0] : [-24, 24]);
  const nearBirdsRotate = useTransform(smoothMouseX, [-0.5, 0.5], shouldReduceMotion ? [0, 0] : [-3.5, 3.5]);

  const handleHeroMouseMove = (e: MouseEvent<HTMLElement>) => {
    if (shouldReduceMotion) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    rawMouseX.set((e.clientX - rect.left) / rect.width - 0.5);
    rawMouseY.set((e.clientY - rect.top) / rect.height - 0.5);
  };

  const handleHeroMouseLeave = () => {
    rawMouseX.set(0);
    rawMouseY.set(0);
  };

  const website = publicSettings?.website;
  const eyebrowText = (website?.welcomeEyebrow || '').trim() || 'NEW LAUNCH • ROYAL HARVEST RESERVE';
  const headlineText = (website?.welcomeTitle || '').trim() || 'Welcome to Seth And Sons DryFruits';
  const subtitleText =
    (website?.welcomeSubtitle || '').trim() ||
    "Handpicked with care. Graded with precision. Bringing you nature's most treasured gifts.";

  const titleParts = useMemo(() => splitHeroTitle(headlineText), [headlineText]);

  const spotlightProducts = useMemo<CatalogProduct[]>(() => {
    const selectedIds = Array.isArray(website?.newlyLaunchedProductIds)
      ? website.newlyLaunchedProductIds.filter(Boolean)
      : [];

    const picked: CatalogProduct[] = [];
    const seen = new Set<string>();
    const pushUnique = (prod: CatalogProduct | undefined) => {
      if (!prod || seen.has(prod.id)) return;
      seen.add(prod.id);
      picked.push(prod);
    };

    for (const id of selectedIds) {
      pushUnique(products.find((p) => p.id === id));
      if (picked.length >= HERO_SPOTLIGHT_COUNT) return picked;
    }

    const eligiblePool = products.filter(
      (p) =>
        p.status !== 'draft' &&
        !/shilajit|soap|oil|rogan|attar|cream/i.test(p.name) &&
        Boolean(p.image || p.fallbackImage)
    );

    for (const prefId of PREFERRED_SPOTLIGHT_IDS) {
      pushUnique(
        eligiblePool.find((p) => p.id === prefId) ||
          eligiblePool.find((p) => p.id.startsWith(prefId))
      );
      if (picked.length >= HERO_SPOTLIGHT_COUNT) return picked;
    }

    for (const candidate of eligiblePool) {
      pushUnique(candidate);
      if (picked.length >= HERO_SPOTLIGHT_COUNT) return picked;
    }

    return picked;
  }, [products, website?.newlyLaunchedProductIds]);

  const [activeLaunchIdx, setActiveLaunchIdx] = useState(0);
  const [isSpotlightPaused, setIsSpotlightPaused] = useState(false);

  useEffect(() => {
    if (activeLaunchIdx >= spotlightProducts.length) {
      setActiveLaunchIdx(0);
    }
  }, [activeLaunchIdx, spotlightProducts.length]);

  // Smooth 4-second auto-rotation across the 5 spotlight products
  useEffect(() => {
    if (spotlightProducts.length <= 1 || isSpotlightPaused) return;
    const timer = window.setInterval(() => {
      setActiveLaunchIdx((prev) => (prev + 1) % spotlightProducts.length);
    }, HERO_ROTATE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [spotlightProducts.length, isSpotlightPaused, activeLaunchIdx]);

  const activeProduct = spotlightProducts[activeLaunchIdx] || spotlightProducts[0] || null;

  const handleOpenInCatalog = () => {
    if (activeProduct) {
      navigate(`/catalog?product=${encodeURIComponent(activeProduct.id)}`);
    } else {
      navigate('/catalog');
    }
  };

  return (
    <section
      id="hero"
      onMouseMove={handleHeroMouseMove}
      onMouseLeave={handleHeroMouseLeave}
      className={`relative overflow-hidden transition-colors duration-300 ${isDark ? 'rh-hero-dark bg-[#10100F] text-[#F5F0E7]' : 'rh-hero-light bg-[#FAF7F0] text-[#21201C]'
        }`}
    >
      {/* Phone-View Crisp Kashmir Alpine Peak Sky Layer (Visible cleanly behind upper hero with full text legibility) */}
      <div
        aria-hidden="true"
        className="pointer-events-none block sm:hidden absolute top-14 inset-x-0 h-[440px] overflow-hidden"
        style={{
          WebkitMaskImage:
            'linear-gradient(180deg, rgba(0,0,0,0.92) 0%, rgba(0,0,0,0.82) 55%, rgba(0,0,0,0.22) 85%, rgba(0,0,0,0) 100%)',
          maskImage:
            'linear-gradient(180deg, rgba(0,0,0,0.92) 0%, rgba(0,0,0,0.82) 55%, rgba(0,0,0,0.22) 85%, rgba(0,0,0,0) 100%)',
        }}
      >
        <img
          src="/assets/hero-kashmir-mountain.jpg"
          alt=""
          decoding="async"
          className={`w-[840px] max-w-none h-auto -ml-4 -mt-2 select-none transition-opacity duration-500 ${
            isDark ? 'opacity-[0.16] invert mix-blend-screen' : 'opacity-[0.35] mix-blend-multiply'
          }`}
        />
      </div>

      {/* Seamless Mountain-Only Alpine Layer infused smoothly across the unified desktop/tablet Hero canvas */}
      <div
        aria-hidden="true"
        className="pointer-events-none hidden sm:block absolute inset-0 overflow-hidden"
        style={{
          WebkitMaskImage:
            'linear-gradient(90deg, rgba(0,0,0,0.92) 0%, rgba(0,0,0,0.75) 16%, rgba(0,0,0,0.24) 30%, rgba(0,0,0,0) 46%)',
          maskImage:
            'linear-gradient(90deg, rgba(0,0,0,0.92) 0%, rgba(0,0,0,0.75) 16%, rgba(0,0,0,0.24) 30%, rgba(0,0,0,0) 46%)',
        }}
      >
        <img
          src="/assets/hero-kashmir-mountain.jpg"
          alt=""
          decoding="async"
          className={`h-full w-auto max-w-none object-contain object-left select-none transition-opacity duration-500 ${
            isDark ? 'opacity-20 invert mix-blend-screen' : 'opacity-78 mix-blend-multiply'
          }`}
        />
      </div>

      {/* Mouse-Reactive Background Birds on the Right Sky Canvas */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden z-[5]">
        {/* Distant Upper-Right Sky Flock (Clear below fixed navbar on phone & desktop) */}
        <motion.div
          style={{ x: farBirdsX, y: farBirdsY }}
          className="absolute right-3 sm:right-[5%] lg:right-[8%] top-[76px] sm:top-14 w-36 sm:w-72 will-change-transform"
        >
          <svg
            viewBox="0 0 320 140"
            fill="none"
            className={`w-full h-auto ${isDark ? 'opacity-35 text-[#DFC471]' : 'opacity-55 text-[#465448]'}`}
          >
            <path d="M24 38 C32 30, 42 30, 50 38 C58 30, 68 30, 76 38 C67 34, 58 35, 50 41 C42 35, 33 34, 24 38 Z" fill="currentColor" />
            <path d="M108 22 C114 16, 121 16, 127 22 C133 16, 140 16, 146 22 C139 19, 133 20, 127 25 C121 20, 115 19, 108 22 Z" fill="currentColor" opacity="0.82" />
            <path d="M188 46 C193 41, 199 41, 204 46 C209 41, 215 41, 220 46 C214 43.5, 209 44, 204 48 C199 44, 194 43.5, 188 46 Z" fill="currentColor" opacity="0.8" />
            <path d="M248 26 C252 22, 257 22, 261 26 C265 22, 270 22, 274 26 C269 24, 265 24.5, 261 27.5 C257 24.5, 253 24, 248 26 Z" fill="currentColor" opacity="0.65" />
          </svg>
        </motion.div>

        {/* Mid-Plane Outer-Right Sky Soaring Flock */}
        <motion.div
          style={{ x: midBirdsX, y: midBirdsY, rotate: midBirdsRotate }}
          className="hidden md:block absolute right-0 xl:right-2 top-32 sm:top-36 w-20 lg:w-24 xl:w-32 will-change-transform"
        >
          <svg
            viewBox="0 0 120 220"
            fill="none"
            className={`w-full h-auto ${isDark ? 'opacity-45 text-[#C6A15B]' : 'opacity-65 text-[#2E4233]'}`}
          >
            <path d="M26 40 C36 29, 48 29, 57 38 C66 29, 78 29, 88 40 C76 34, 66 36, 57 44 C48 36, 38 34, 26 40 Z" fill="currentColor" />
            <path d="M44 106 C52 98, 62 98, 69 105 C76 98, 86 98, 94 106 C84 101, 76 103, 69 109 C62 103, 54 101, 44 106 Z" fill="currentColor" opacity="0.88" />
            <path d="M32 164 C38 158, 46 158, 52 163 C58 158, 66 158, 72 164 C65 160, 58 161, 52 166 C46 161, 39 160, 32 164 Z" fill="currentColor" opacity="0.72" />
          </svg>
        </motion.div>

        {/* Near Lower-Right Open Horizon Glide Pair */}
        <motion.div
          style={{ x: nearBirdsX, y: nearBirdsY, rotate: nearBirdsRotate }}
          className="hidden sm:block absolute right-4 lg:right-8 bottom-24 sm:bottom-28 w-28 sm:w-36 will-change-transform"
        >
          <svg
            viewBox="0 0 180 120"
            fill="none"
            className={`w-full h-auto ${isDark ? 'opacity-55 text-[#DFC471]' : 'opacity-75 text-[#203B25]'}`}
          >
            <path d="M44 48 C59 31, 78 32, 91 45 C104 32, 123 31, 138 48 C121 40, 105 42, 91 53 C77 42, 61 40, 44 48 Z" fill="currentColor" />
            <path d="M110 78 C119 68, 130 68, 138 76 C146 68, 157 68, 166 78 C156 73, 146 74, 138 81 C130 74, 120 73, 110 78 Z" fill="#8C6422" opacity="0.82" />
          </svg>
        </motion.div>
      </div>

      {/* Main Content Container */}
      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-24 sm:pt-28 pb-7 sm:pb-9">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-8 items-center">
          {/* LEFT EDITORIAL COLUMN (Infused smoothly beside serene mountain slopes) */}
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, ease: [0.22, 1, 0.36, 1] }}
            className="lg:col-span-6 lg:pl-16 xl:pl-24 space-y-5"
          >
            {/* Eyebrow Reserve Pill */}
            <div
              className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border text-[10px] sm:text-[11px] font-semibold tracking-[0.14em] uppercase shadow-xs ${isDark
                  ? 'bg-[#1D1B17]/90 border-[#C6A15B]/40 text-[#DFC471]'
                  : 'bg-[#FFFDF8]/95 border-[#D8C59B] text-[#8E6A29]'
                }`}
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span>{eyebrowText}</span>
            </div>

            {/* Editorial Serif Headline */}
            <h1 className="font-serif font-medium tracking-[-0.02em] leading-[1.06] text-4xl sm:text-5xl xl:text-[3.5rem]">
              <span className="block">{titleParts.lead}</span>
              {titleParts.brand && <span className="block">{titleParts.brand}</span>}
              {titleParts.accent && (
                <span className={isDark ? 'block text-[#DFC471]' : 'block text-[#203B25]'}>
                  {titleParts.accent}
                </span>
              )}
            </h1>

            {/* Heritage Sub-line with Rule & Botanical Motif */}
            <div className="flex items-center gap-3 max-w-md pt-0.5">
              <span className={`h-px w-10 shrink-0 ${isDark ? 'bg-[#C6A15B]/60' : 'bg-[#B9944F]'}`} />
              <p
                className={`font-serif italic text-base sm:text-lg leading-snug ${isDark ? 'text-[#DFC471]' : 'text-[#8C6422]'
                  }`}
              >
                Bringing you the finest harvests of Jammu &amp; Kashmir
              </p>
            </div>

            {/* Concise Editorial Subtitle */}
            <p
              className={`text-sm sm:text-[15px] leading-relaxed max-w-lg ${isDark ? 'text-[#C9C1B2]' : 'text-[#4D473C]'
                }`}
            >
              {subtitleText}
            </p>

            {/* 4 Heritage Trust Pillars */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
              {HERITAGE_PILLARS.map((pillar) => (
                <div
                  key={pillar.key}
                  className={`flex flex-col items-center text-center px-2.5 py-3 rounded-xl border transition-colors ${isDark
                      ? 'bg-[#191815]/90 border-[#2F2B23]'
                      : 'bg-[#FFFDF8]/90 border-[#E9DFC9] shadow-[0_2px_10px_-4px_rgba(32,59,37,0.08)]'
                    }`}
                >
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center mb-2 border ${isDark ? 'bg-[#24211B] border-[#383226]' : 'bg-[#FAF5E9] border-[#E7DAC0]'
                      }`}
                  >
                    <PillarIcon icon={pillar.icon} isDark={isDark} />
                  </div>
                  <p className="text-[11px] font-semibold leading-tight">{pillar.title}</p>
                  <p className={`text-[10px] leading-tight mt-0.5 ${isDark ? 'text-[#AEA696]' : 'text-[#6A6356]'}`}>
                    {pillar.subtitle}
                  </p>
                </div>
              ))}
            </div>

            {/* Primary Catalog Action Button (Single-line, zero wrap) */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleOpenInCatalog}
                className={`inline-flex items-center justify-center gap-2.5 px-6 py-3 rounded-full text-xs sm:text-[13px] font-semibold uppercase tracking-[0.09em] whitespace-nowrap transition-all cursor-pointer shadow-sm ${isDark
                    ? 'bg-[#C6A15B] text-[#14130F] hover:bg-[#D5B26E]'
                    : 'bg-[#203B25] text-white hover:bg-[#172B1B]'
                  }`}
              >
                <span>View Launch in Catalog</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>
            </div>

            {/* Bespoke Gifting & Wholesale Link */}
            <div>
              <button
                type="button"
                onClick={() => onRequestOrder(activeProduct?.id)}
                className={`inline-flex items-center gap-2 text-xs font-medium underline-offset-4 hover:underline transition-colors cursor-pointer ${isDark ? 'text-[#D8D0C2] hover:text-[#DFC471]' : 'text-[#5A5143] hover:text-[#203B25]'
                  }`}
              >
                <Gift className={`w-3.5 h-3.5 shrink-0 ${isDark ? 'text-[#DFC471]' : 'text-[#8C6422]'}`} />
                <span>Bespoke gifting &amp; wholesale harvests available</span>
              </button>
            </div>
          </motion.div>

          {/* RIGHT SPOTLIGHT & REVIEW COLUMN */}
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.6, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
            className="lg:col-span-6 space-y-4"
          >
            {/* Auto-Rotating 5-Product Spotlight Card (4s transitions, full image, no price shown) */}
            {activeProduct && (
              <div
                onMouseEnter={() => setIsSpotlightPaused(true)}
                onMouseLeave={() => setIsSpotlightPaused(false)}
                className={`relative rounded-2xl border p-4 sm:p-5 transition-all ${isDark
                    ? 'bg-[#191815]/95 border-[#342F25] shadow-[0_24px_48px_-20px_rgba(0,0,0,0.65)]'
                    : 'bg-white/95 border-[#E6DDC9] shadow-[0_24px_48px_-20px_rgba(32,59,37,0.16)]'
                  }`}
              >
                {/* Top Row: Slide Counter + Origin (Fixed single-line height, zero Newly Launched badge) */}
                <div className="h-7 flex items-center justify-between gap-2 mb-4">
                  <div className="flex items-center gap-2 shrink-0">
                    {spotlightProducts.length > 1 && (
                      <span
                        className={`px-2.5 py-1 rounded-full border text-[10px] font-semibold tabular-nums tracking-[0.12em] ${isDark
                            ? 'bg-[#22201B] border-[#383226] text-[#DFC471]'
                            : 'bg-[#FAF6EC] border-[#E5DABF] text-[#7B5D23]'
                          }`}
                      >
                        {`${String(activeLaunchIdx + 1).padStart(2, '0')} / ${String(spotlightProducts.length).padStart(2, '0')}`}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 text-[10px] sm:text-[11px] font-medium uppercase tracking-[0.09em] min-w-0">
                    <MapPin className={`w-3 h-3 shrink-0 ${isDark ? 'text-[#DFC471]' : 'text-[#8C6422]'}`} />
                    <span className={`truncate max-w-[240px] sm:max-w-[300px] ${isDark ? 'text-[#C9C1B2]' : 'text-[#5C5549]'}`}>
                      {activeProduct.origin || 'Jammu & Kashmir Harvest'}
                    </span>
                  </div>
                </div>

                {/* Product Showcase Grid: Fixed height across all 5 products */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 sm:gap-5 items-stretch">
                  {/* Left: Full-Bleed Square Product Image with Smooth Transition */}
                  <div className="sm:col-span-6">
                    <div
                      className={`relative aspect-square w-full rounded-2xl overflow-hidden border ${isDark ? 'border-[#332E24] bg-[#22201B]' : 'border-[#EAE1CF] bg-white'
                        }`}
                    >
                      <AnimatePresence mode="wait">
                        <motion.img
                          key={activeProduct.id}
                          src={activeProduct.image || activeProduct.fallbackImage || '/assets/hero-kashmir-mountain.jpg'}
                          alt={activeProduct.name}
                          initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, scale: 0.96 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, scale: 1.03 }}
                          transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                          onError={(e) => {
                            const target = e.currentTarget;
                            if (activeProduct.fallbackImage && target.src !== activeProduct.fallbackImage) {
                              target.src = activeProduct.fallbackImage;
                            } else {
                              target.src = '/assets/hero-kashmir-mountain.jpg';
                            }
                          }}
                          className="w-full h-full object-cover object-center select-none"
                        />
                      </AnimatePresence>
                    </div>
                  </div>

                  {/* Right: Fixed-Height Identity + 5-Slide Thumbnail Switcher + Direct Catalog Button */}
                  <div className="sm:col-span-6 flex flex-col justify-between gap-3">
                    <div className="h-[154px] sm:h-[160px] overflow-hidden">
                      <AnimatePresence mode="wait">
                        <motion.div
                          key={activeProduct.id}
                          initial={shouldReduceMotion ? { opacity: 1 } : { opacity: 0, y: 6 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: -6 }}
                          transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                        >
                          <div className="h-6 flex items-center justify-between gap-2 overflow-hidden">
                            <p
                              className={`text-xs font-medium truncate ${isDark ? 'text-[#DFC471]' : 'text-[#A27423]'}`}
                            >
                              {activeProduct.hindiName || '\u00A0'}
                            </p>
                            {activeProduct.grade && (
                              <span
                                className={`shrink-0 max-w-[195px] truncate px-2 py-0.5 rounded-md border text-[9.5px] font-semibold uppercase tracking-[0.08em] ${isDark
                                    ? 'bg-[#25221C] border-[#3A3428] text-[#DFC471]'
                                    : 'bg-[#F6EFE0] border-[#E5D7B8] text-[#755823]'
                                  }`}
                              >
                                {activeProduct.grade}
                              </span>
                            )}
                          </div>
                          <h2 className="font-serif text-xl sm:text-[1.42rem] font-medium leading-[1.2] h-[3.05rem] line-clamp-2 overflow-hidden mt-1">
                            {activeProduct.name}
                          </h2>
                          <p
                            className={`text-xs sm:text-[13px] leading-[1.42] h-[3.55rem] line-clamp-3 overflow-hidden mt-1.5 ${isDark ? 'text-[#C2B9A8]' : 'text-[#5A5448]'
                              }`}
                          >
                            {activeProduct.description || activeProduct.subtitle}
                          </p>
                        </motion.div>
                      </AnimatePresence>
                    </div>

                    {/* 5 Auto-Rotating Product Mini-Thumbnails + 4-Second Dwell Progress Bar */}
                    {spotlightProducts.length > 1 && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-[0.09em]">
                          <span className={isDark ? 'text-[#AEA696]' : 'text-[#736C5E]'}>
                            {spotlightProducts.length} Reserve Highlights
                          </span>
                          <span className={isDark ? 'text-[#DFC471]' : 'text-[#8C6422]'}>
                            {isSpotlightPaused ? 'Paused' : 'Auto 4s'}
                          </span>
                        </div>

                        {/* Smooth 4s Progress Track */}
                        <div
                          className={`h-1 w-full rounded-full overflow-hidden ${isDark ? 'bg-[#2B271F]' : 'bg-[#EAE0CA]'}`}
                        >
                          <motion.div
                            key={`${activeLaunchIdx}-${isSpotlightPaused ? 'paused' : 'run'}`}
                            initial={{ width: '0%' }}
                            animate={{ width: isSpotlightPaused || shouldReduceMotion ? '100%' : '100%' }}
                            transition={
                              isSpotlightPaused || shouldReduceMotion
                                ? { duration: 0.2 }
                                : { duration: HERO_ROTATE_INTERVAL_MS / 1000, ease: 'linear' }
                            }
                            className={`h-full rounded-full ${isDark ? 'bg-[#C6A15B]' : 'bg-[#183321]'}`}
                          />
                        </div>

                        <div className="grid grid-cols-5 gap-1.5 sm:gap-2 pt-0.5">
                          {spotlightProducts.map((item, idx) => {
                            const active = idx === activeLaunchIdx;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                aria-label={`Show ${item.name}`}
                                aria-pressed={active}
                                onClick={() => setActiveLaunchIdx(idx)}
                                className={`aspect-square rounded-lg overflow-hidden transition-all cursor-pointer border ${active
                                    ? isDark
                                      ? 'border-2 border-[#C6A15B] bg-[#24211A] shadow-xs opacity-100'
                                      : 'border-2 border-[#183321] bg-white shadow-xs opacity-100'
                                    : isDark
                                      ? 'border-[#332E24] bg-[#201E19] opacity-65 hover:opacity-100'
                                      : 'border-[#E5DAC2] bg-white opacity-75 hover:opacity-100'
                                  }`}
                              >
                                <img
                                  src={item.image || item.fallbackImage || '/assets/hero-kashmir-mountain.jpg'}
                                  alt={item.name}
                                  loading="lazy"
                                  decoding="async"
                                  className="w-full h-full object-cover object-center"
                                />
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {/* Direct Catalog Action Button */}
                    <div
                      className={`pt-3 border-t flex items-center gap-2.5 ${isDark ? 'border-[#2E2A21]' : 'border-[#EDE5D4]'
                        }`}
                    >
                      <button
                        type="button"
                        onClick={handleOpenInCatalog}
                        className={`w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full text-xs font-semibold uppercase tracking-[0.09em] whitespace-nowrap transition-colors cursor-pointer shadow-xs ${isDark
                            ? 'bg-[#C6A15B] text-[#14130F] hover:bg-[#D5B26E]'
                            : 'bg-[#183321] text-white hover:bg-[#122619]'
                          }`}
                      >
                        <span>Open in Catalog</span>
                        <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Verified Customer Social Proof & 4.8/5 Rating Strip */}
            <div
              className={`rounded-2xl border px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${isDark
                  ? 'bg-[#191815]/92 border-[#312C22]'
                  : 'bg-[#FFFDF8]/95 border-[#E6DDC9] shadow-[0_8px_24px_-12px_rgba(32,59,37,0.12)]'
                }`}
            >
              <div className="flex items-start gap-2.5 max-w-xs">
                <span
                  aria-hidden="true"
                  className={`font-serif text-2xl leading-none pt-0.5 ${isDark ? 'text-[#DFC471]' : 'text-[#C49A45]'}`}
                >
                  “
                </span>
                <div>
                  <p className={`font-serif italic text-xs sm:text-[13px] leading-snug ${isDark ? 'text-[#E5DDD0]' : 'text-[#3B362D]'}`}>
                    Exceptional quality and aroma. Truly the finest saffron we&apos;ve ever used.
                  </p>
                  <p className={`text-[10px] font-medium mt-1 ${isDark ? 'text-[#AFA798]' : 'text-[#6D6659]'}`}>
                    — Verified Customer
                  </p>
                </div>
              </div>

              <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1.5 shrink-0">
                <div className="flex -space-x-2">
                  {['RS', 'AK', 'PM', 'VG'].map((initials) => (
                    <span
                      key={initials}
                      aria-hidden="true"
                      className={`w-7 h-7 rounded-full border-2 flex items-center justify-center text-[10px] font-semibold ${isDark
                          ? 'bg-[#2A261E] border-[#191815] text-[#DFC471]'
                          : 'bg-[#203B25] border-white text-white'
                        }`}
                    >
                      {initials}
                    </span>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="flex items-center gap-0.5 text-[#D19B26]" aria-label="4.8 out of 5 stars">
                    {Array.from({ length: 5 }).map((_, i) => (
                      <Star key={i} className="w-3 h-3 fill-current" />
                    ))}
                  </div>
                  <span className="text-xs font-bold tabular-nums">4.8/5</span>
                  <span className={`text-[10px] ${isDark ? 'text-[#AFA798]' : 'text-[#6A6356]'}`}>
                    from 2500+ reviews
                  </span>
                </div>
              </div>
            </div>
          </motion.div>
        </div>

        {/* Centered Elevated Cream Assurance Pill Card bridging smoothly over the Provenance Band */}
        <div
          className={`relative z-20 mt-8 sm:mt-9 max-w-5xl mx-auto rounded-2xl border px-4 sm:px-6 py-3.5 sm:py-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 lg:gap-0 lg:divide-x transition-colors ${isDark
              ? 'bg-[#191815]/95 border-[#332E24] divide-[#2E2A21] shadow-[0_18px_40px_-14px_rgba(0,0,0,0.65)]'
              : 'bg-[#FCF8EF]/98 border-[#E6DBC4] divide-[#EAE0CA] shadow-[0_18px_40px_-14px_rgba(18,38,26,0.16)]'
            }`}
        >
          <div className="flex items-center lg:justify-center gap-3 lg:px-3">
            <span
              className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${isDark ? 'bg-[#24211A] border-[#3B3529]' : 'bg-[#F4EAD2] border-[#E5D4AD]'
                }`}
            >
              <PackageCheck className={`w-4 h-4 ${isDark ? 'text-[#DFC471]' : 'text-[#8C6422]'}`} />
            </span>
            <div>
              <p className="text-xs font-semibold leading-snug">Secure &amp; Hygienic</p>
              <p className={`text-[11px] leading-tight ${isDark ? 'text-[#B6AE9F]' : 'text-[#665E4F]'}`}>
                Packaging
              </p>
            </div>
          </div>

          <div className="flex items-center lg:justify-center gap-3 lg:px-3">
            <span
              className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${isDark ? 'bg-[#24211A] border-[#3B3529]' : 'bg-[#F4EAD2] border-[#E5D4AD]'
                }`}
            >
              <Truck className={`w-4 h-4 ${isDark ? 'text-[#DFC471]' : 'text-[#8C6422]'}`} />
            </span>
            <div>
              <p className="text-xs font-semibold leading-snug">Fast &amp; Reliable</p>
              <p className={`text-[11px] leading-tight ${isDark ? 'text-[#B6AE9F]' : 'text-[#665E4F]'}`}>
                Delivery
              </p>
            </div>
          </div>

          <div className="flex items-center lg:justify-center gap-3 lg:px-3">
            <span
              className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${isDark ? 'bg-[#24211A] border-[#3B3529]' : 'bg-[#F4EAD2] border-[#E5D4AD]'
                }`}
            >
              <Headphones className={`w-4 h-4 ${isDark ? 'text-[#DFC471]' : 'text-[#8C6422]'}`} />
            </span>
            <div>
              <p className="text-xs font-semibold leading-snug">Dedicated</p>
              <p className={`text-[11px] leading-tight ${isDark ? 'text-[#B6AE9F]' : 'text-[#665E4F]'}`}>
                Customer Support
              </p>
            </div>
          </div>

          <div className="flex items-center lg:justify-center gap-3 lg:px-3">
            <span
              className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${isDark ? 'bg-[#24211A] border-[#3B3529]' : 'bg-[#F4EAD2] border-[#E5D4AD]'
                }`}
            >
              <Gift className={`w-4 h-4 ${isDark ? 'text-[#DFC471]' : 'text-[#8C6422]'}`} />
            </span>
            <div>
              <p className="text-xs font-semibold leading-snug">Complimentary Surat Shipping</p>
              <p className={`text-[11px] font-medium leading-tight ${isDark ? 'text-[#DFC471]' : 'text-[#7B571A]'}`}>
                Express India Dispatch
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export default HeroVideo;
