import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { ArrowRight, Gift, Headphones, Leaf, MapPin, PackageCheck, ShieldCheck, Sparkles, Star, Truck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import type { CatalogProduct } from '../data/products';
import { HeroChristmasDecor, HeroChristmasHeadline } from './HeroChristmasDecor';
import { HeroNewYearAccent, HeroNewYearBadge } from './HeroNewYearAccent';
import { NewlyAddedProductsStrip } from './NewlyAddedProductsStrip';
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

  const website = publicSettings?.website;
  const isChristmasTheme = website?.seasonalTheme === 'christmas';
  const isNewYear2027Theme = website?.seasonalTheme === 'new_year_2027';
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
          className={`w-[840px] max-w-none h-auto -ml-4 -mt-2 select-none transition-opacity duration-500 ${isDark ? 'opacity-[0.16] invert mix-blend-screen' : 'opacity-[0.35] mix-blend-multiply'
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
          className={`h-full w-auto max-w-none object-contain object-left select-none transition-opacity duration-500 ${isDark ? 'opacity-20 invert mix-blend-screen' : 'opacity-78 mix-blend-multiply'
            }`}
        />
      </div>

      {/* Mirrored Opposite-Direction Kashmir Mountain Layer balancing the Right Hero Canvas */}
      <div
        aria-hidden="true"
        className="pointer-events-none hidden sm:block absolute inset-0 overflow-hidden"
        style={{
          WebkitMaskImage:
            'linear-gradient(270deg, rgba(0,0,0,0.90) 0%, rgba(0,0,0,0.72) 15%, rgba(0,0,0,0.22) 28%, rgba(0,0,0,0) 44%)',
          maskImage:
            'linear-gradient(270deg, rgba(0,0,0,0.90) 0%, rgba(0,0,0,0.72) 15%, rgba(0,0,0,0.22) 28%, rgba(0,0,0,0) 44%)',
        }}
      >
        <img
          src="/assets/hero-kashmir-mountain.jpg"
          alt=""
          decoding="async"
          className={`absolute top-0 right-0 h-full w-auto max-w-none object-contain object-left -scale-x-100 select-none transition-opacity duration-500 ${isDark ? 'opacity-20 invert mix-blend-screen' : 'opacity-76 mix-blend-multiply'
            }`}
        />
      </div>

      {/* Main Content Container */}
      {isChristmasTheme && (
        <HeroChristmasDecor isDark={isDark} shouldReduceMotion={Boolean(shouldReduceMotion)} />
      )}
      {isNewYear2027Theme && (
        <HeroNewYearAccent isDark={isDark} shouldReduceMotion={Boolean(shouldReduceMotion)} />
      )}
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
            <div className="flex flex-wrap items-center gap-2">
              <div
                className={`inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full border text-[10px] sm:text-[11px] font-semibold tracking-[0.14em] uppercase shadow-xs ${isDark
                  ? 'bg-[#1D1B17]/90 border-[#C6A15B]/40 text-[#DFC471]'
                  : 'bg-[#FFFDF8]/95 border-[#D8C59B] text-[#8E6A29]'
                  }`}
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>{eyebrowText}</span>
              </div>
              {isNewYear2027Theme && <HeroNewYearBadge isDark={isDark} />}
            </div>

            {/* Editorial Serif Headline */}
            {isChristmasTheme ? (
              <HeroChristmasHeadline
                lead={titleParts.lead}
                brand={titleParts.brand}
                accent={titleParts.accent}
                isDark={isDark}
                shouldReduceMotion={Boolean(shouldReduceMotion)}
              />
            ) : (
              <h1
                className={`font-serif tracking-[-0.025em] leading-[1.04] text-4xl sm:text-5xl xl:text-[3.65rem] ${
                  isDark
                    ? '[text-shadow:0_2px_18px_rgba(0,0,0,0.45)]'
                    : '[text-shadow:0_1px_14px_rgba(250,247,240,0.92)]'
                }`}
              >
                <span
                  className={`block italic font-normal text-[0.62em] tracking-[0.015em] leading-[1.2] mb-0.5 ${
                    isDark ? 'text-[#DFC471]' : 'text-[#7A591D]'
                  }`}
                >
                  {titleParts.lead}
                </span>
                {titleParts.brand && (
                  <span
                    className={`block font-semibold ${
                      isDark ? 'text-[#FAF6EE]' : 'text-[#151513]'
                    }`}
                  >
                    {titleParts.brand}
                  </span>
                )}
                {titleParts.accent && (
                  <span
                    className={`inline-block font-semibold bg-clip-text text-transparent ${
                      isDark
                        ? 'bg-gradient-to-r from-[#DFC471] via-[#FCE59A] to-[#C6A15B] drop-shadow-[0_2px_14px_rgba(223,196,113,0.22)]'
                        : 'bg-gradient-to-r from-[#8A6117] via-[#C89B3C] to-[#744F11] drop-shadow-[0_1px_10px_rgba(200,155,60,0.16)]'
                    }`}
                  >
                    {titleParts.accent}
                  </span>
                )}
              </h1>
            )}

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
                className="group inline-flex items-center justify-center gap-2.5 px-6 py-3 rounded-full text-xs sm:text-[13px] font-semibold uppercase tracking-[0.09em] whitespace-nowrap transition-all duration-200 cursor-pointer bg-white text-[#151513] border-[1.5px] border-[#C8A24A] shadow-[0_6px_18px_-6px_rgba(184,142,48,0.3)] hover:bg-[#FFFBF0] hover:border-[#A87F24] hover:shadow-[0_10px_24px_-6px_rgba(184,142,48,0.42)] focus:outline-none focus:ring-2 focus:ring-[#C8A24A]/40"
              >
                <span>View Launch in Catalog</span>
                <ArrowRight className="w-4 h-4 shrink-0 text-[#9A7120] transition-transform duration-200 group-hover:translate-x-0.5" />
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
            {/* Auto-Rotating 5-Product Spotlight Card (4s transitions, full image, transparent without border) */}
            {activeProduct && (
              <div
                onMouseEnter={() => setIsSpotlightPaused(true)}
                onMouseLeave={() => setIsSpotlightPaused(false)}
                className="relative rounded-2xl border-0 bg-transparent p-2 sm:p-3 transition-all [text-shadow:0_1px_10px_rgba(250,247,240,0.92)] dark:[text-shadow:0_1px_10px_rgba(16,16,15,0.9)]"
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
                      className={`relative aspect-square w-full rounded-2xl overflow-hidden border-0 shadow-[0_14px_32px_-12px_rgba(32,59,37,0.18)] ${isDark ? 'bg-[#22201B]' : 'bg-white'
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
                        className="group w-full inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-full text-xs font-semibold uppercase tracking-[0.09em] whitespace-nowrap transition-all duration-200 cursor-pointer bg-white text-[#151513] border-[1.5px] border-[#C8A24A] shadow-[0_6px_18px_-6px_rgba(184,142,48,0.28)] hover:bg-[#FFFBF0] hover:border-[#A87F24] hover:shadow-[0_10px_24px_-6px_rgba(184,142,48,0.4)] focus:outline-none focus:ring-2 focus:ring-[#C8A24A]/40"
                      >
                        <span>Open in Catalog</span>
                        <ArrowRight className="w-3.5 h-3.5 shrink-0 text-[#9A7120] transition-transform duration-200 group-hover:translate-x-0.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Verified Customer Social Proof & 4.8/5 Rating Strip (transparent without border) */}
            <div className="rounded-2xl border-0 bg-transparent px-2 sm:px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 [text-shadow:0_1px_10px_rgba(250,247,240,0.92)] dark:[text-shadow:0_1px_10px_rgba(16,16,15,0.9)]">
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

        {/* Admin-Controlled Newly Added Products Horizontal Carousel */}
        <NewlyAddedProductsStrip
          products={products}
          selectedIds={website?.newlyAddedProductIds}
          fallbackSelectedIds={website?.newlyLaunchedProductIds}
          title={website?.newlyAddedSectionTitle}
          enabled={website?.newlyAddedSectionEnabled !== false}
          isDark={isDark}
        />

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
