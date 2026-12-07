import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { formatINR } from '../utils/priceCalculator';
import {
  selectCategoryShowcaseGroups,
  type HeroCategoryGroup,
  type HeroShowcaseProduct,
} from '../utils/heroShowcase';
import './HeroVideo.css';

interface HeroVideoProps {
  onExplore: () => void;
  onRequestOrder: (productId?: string) => void;
}

const FALLBACK_SHOWCASE: HeroShowcaseProduct = {
  productId: 'kesar',
  name: 'Kesar (Saffron)',
  categoryKey: 'kesar',
  categoryLabel: 'Kesar',
  origin: 'Pampore Kashmiri Fields',
  caption: 'Pure A++ Kashmiri Mongra crimson threads graded by hand',
  price: 357,
  unitLabel: 'g',
  comparisonCost: 357000,
  image: '/assets/products/kesar.webp',
  fallbackImage: '/assets/products/kesar.jpg',
};

const FALLBACK_GROUP: HeroCategoryGroup = {
  categoryKey: 'kesar',
  categoryLabel: 'Kesar',
  topProduct: FALLBACK_SHOWCASE,
  variants: [FALLBACK_SHOWCASE],
};

function ArrowRightGlyph({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  );
}

function LeafOriginGlyph({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M19 5c-7 0-12 4.5-12 11.5 0 .8.1 1.7.3 2.5C14.5 19 19 14 19 5Z" />
      <path d="M5 19c2.5-3 6-6 10-8" />
    </svg>
  );
}

function ShieldSealGlyph({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 3 4.5 6.2v5.4c0 4.6 3.1 8.6 7.5 9.9 4.4-1.3 7.5-5.3 7.5-9.9V6.2L12 3Z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

function BloomCrestGlyph({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M12 3c1.8 2.4 2.7 5 2.7 7.5 0 2.5-1.2 4.5-2.7 4.5s-2.7-2-2.7-4.5C9.3 8 10.2 5.4 12 3Z" />
      <path d="M5 9.5c2.6.5 4.9 1.9 6.2 4.2-.8 2.2-2.8 3.6-4.7 3.2-1.8-.4-2.5-3.4-1.5-7.4Z" />
      <path d="M19 9.5c-2.6.5-4.9 1.9-6.2 4.2.8 2.2 2.8 3.6 4.7 3.2 1.8-.4 2.5-3.4 1.5-7.4Z" />
      <path d="M7 20.5h10" />
    </svg>
  );
}

/** Light-mode-only floating sage & forest green botanical leaves */
function FloatingBotanicalLeaf({
  className = '',
  idSuffix = '1',
}: {
  className?: string;
  idSuffix?: string;
}) {
  const gradId = `rh-leaf-grad-${idSuffix}`;
  return (
    <svg viewBox="0 0 56 36" fill="none" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={gradId} x1="0%" y1="100%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="var(--hero-sage-light)" stopOpacity="0.48" />
          <stop offset="55%" stopColor="var(--hero-sage)" stopOpacity="0.58" />
          <stop offset="100%" stopColor="var(--hero-forest)" stopOpacity="0.65" />
        </linearGradient>
      </defs>
      <path
        d="M5 26C15 10 34 4 50 7C43 23 25 32 5 26Z"
        fill={`url(#${gradId})`}
      />
      <path
        d="M8 25C21 19 34 13 47 8"
        stroke="var(--hero-forest)"
        strokeOpacity="0.34"
        strokeWidth="1.15"
        strokeLinecap="round"
      />
      <path
        d="M21 19L18 14M31 15L28 10.5M26 17L30 20.5M36 13L39 16"
        stroke="var(--hero-forest)"
        strokeOpacity="0.22"
        strokeWidth="0.9"
        strokeLinecap="round"
      />
    </svg>
  );
}

function BotanicalSprigAccent({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 84 64" fill="none" className={className} aria-hidden="true">
      <path
        d="M10 54C24 41 42 26 70 12"
        stroke="var(--hero-sage)"
        strokeOpacity="0.38"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      <path
        d="M28 40C25 30 30 22 39 19C41 28 36 37 28 40Z"
        fill="var(--hero-sage-light)"
        fillOpacity="0.35"
      />
      <path
        d="M36 35C44 37 51 42 54 49C45 50 38 44 36 35Z"
        fill="var(--hero-sage)"
        fillOpacity="0.28"
      />
      <path
        d="M52 21C50 13 55 7 63 5C65 13 60 19 52 21Z"
        fill="var(--hero-forest)"
        fillOpacity="0.24"
      />
    </svg>
  );
}

function HeroBotanicalDivider({ withGreenery }: { withGreenery: boolean }) {
  return (
    <svg
      viewBox="0 0 380 28"
      fill="none"
      className="w-full max-w-[300px] sm:max-w-[360px] h-auto mx-auto mt-2.5 select-none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="rh-hero-divider-gold" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={withGreenery ? 'var(--hero-sage)' : 'var(--hero-gold)'} stopOpacity="0" />
          <stop offset="22%" stopColor={withGreenery ? 'var(--hero-sage)' : 'var(--hero-gold)'} stopOpacity={withGreenery ? '0.45' : '0.65'} />
          <stop offset="38%" stopColor="var(--hero-gold)" stopOpacity="0.85" />
          <stop offset="50%" stopColor="var(--hero-gold-deep)" stopOpacity="0.95" />
          <stop offset="62%" stopColor="var(--hero-gold)" stopOpacity="0.85" />
          <stop offset="78%" stopColor={withGreenery ? 'var(--hero-sage)' : 'var(--hero-gold)'} stopOpacity={withGreenery ? '0.45' : '0.65'} />
          <stop offset="100%" stopColor={withGreenery ? 'var(--hero-sage)' : 'var(--hero-gold)'} stopOpacity="0" />
        </linearGradient>
      </defs>
      <line x1="12" y1="16" x2="152" y2="16" stroke="url(#rh-hero-divider-gold)" strokeWidth="1" />
      <line x1="228" y1="16" x2="368" y2="16" stroke="url(#rh-hero-divider-gold)" strokeWidth="1" />

      {withGreenery && (
        <>
          <path d="M161 15C165 11.5 169 11.5 172 15C168.5 17.5 164.5 17.5 161 15Z" fill="var(--hero-sage)" fillOpacity="0.72" />
          <path d="M219 15C215 11.5 211 11.5 208 15C211.5 17.5 215.5 17.5 219 15Z" fill="var(--hero-sage)" fillOpacity="0.72" />
        </>
      )}

      <path d="M190 3C192.6 7.4 193 11.4 190 16.5C187 11.4 187.4 7.4 190 3Z" fill="var(--hero-gold)" />
      <path d="M180.5 7.5C184.5 9 187 12.2 187.8 16.8C183.4 15.6 180.6 12.2 180.5 7.5Z" fill="var(--hero-gold)" fillOpacity="0.88" />
      <path d="M199.5 7.5C195.5 9 193 12.2 192.2 16.8C196.6 15.6 199.4 12.2 199.5 7.5Z" fill="var(--hero-gold)" fillOpacity="0.88" />
      <path
        d="M173.5 13.5C178.2 13 182.2 15.2 185 18.8C180 19.2 175.8 17.2 173.5 13.5Z"
        fill={withGreenery ? 'var(--hero-sage)' : 'var(--hero-gold)'}
        fillOpacity="0.7"
      />
      <path
        d="M206.5 13.5C201.8 13 197.8 15.2 195 18.8C200 19.2 204.2 17.2 206.5 13.5Z"
        fill={withGreenery ? 'var(--hero-sage)' : 'var(--hero-gold)'}
        fillOpacity="0.7"
      />
      <circle
        cx="190"
        cy="22.5"
        r="1.6"
        fill={withGreenery ? 'var(--hero-forest)' : 'var(--hero-gold-deep)'}
        fillOpacity={withGreenery ? '0.75' : '0.95'}
      />
    </svg>
  );
}

export default function HeroVideo({ onExplore, onRequestOrder }: HeroVideoProps) {
  const { products, categories } = useAuth();
  const { isDark } = useTheme();

  const categoryGroups = useMemo(() => {
    const groups = selectCategoryShowcaseGroups(products, categories, 7);
    return groups.length > 0 ? groups : [FALLBACK_GROUP];
  }, [products, categories]);

  const [selectedCategoryKey, setSelectedCategoryKey] = useState<string>(
    categoryGroups[0].categoryKey
  );
  const [selectedProductId, setSelectedProductId] = useState<string>(
    categoryGroups[0].topProduct.productId
  );
  const [imgSrcMap, setImgSrcMap] = useState<Record<string, string>>({});

  // Sync active category & product whenever API products resolve
  useEffect(() => {
    const matchedGroup =
      categoryGroups.find(g => g.categoryKey === selectedCategoryKey) ?? categoryGroups[0];
    if (matchedGroup.categoryKey !== selectedCategoryKey) {
      setSelectedCategoryKey(matchedGroup.categoryKey);
    }
    if (!matchedGroup.variants.some(v => v.productId === selectedProductId)) {
      setSelectedProductId(matchedGroup.topProduct.productId);
    }
  }, [categoryGroups, selectedCategoryKey, selectedProductId]);

  const activeGroup =
    categoryGroups.find(g => g.categoryKey === selectedCategoryKey) ?? categoryGroups[0];

  const activeItem =
    activeGroup.variants.find(item => item.productId === selectedProductId) ??
    activeGroup.topProduct;

  const activeImageSrc = imgSrcMap[activeItem.productId] || activeItem.image;

  const handleStoryScroll = () => {
    const storyEl = document.getElementById('story');
    if (storyEl) {
      storyEl.scrollIntoView({ behavior: 'smooth' });
      return;
    }
    onExplore();
  };

  return (
    <section
      id="hero"
      aria-label="Seth And Sons DryFruits Featured Showcase"
      className={`${
        isDark ? 'rh-hero-dark' : 'rh-hero-light'
      } relative w-full overflow-x-clip overflow-y-hidden pt-24 pb-14 sm:pt-28 sm:pb-20 lg:pt-32 lg:pb-24`}
    >
      {/* Background atmospheric glow: Sage/Forest greenery strictly in Light Mode, warm gold/obsidian in Dark Mode */}
      {!isDark ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-28 -left-24 w-[520px] h-[520px] rounded-full opacity-80"
            style={{
              background:
                'radial-gradient(circle, var(--hero-sage-soft) 0%, var(--hero-surface-soft) 38%, transparent 72%)',
            }}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none hidden sm:block absolute top-16 right-[6%] w-[420px] h-[420px] rounded-full opacity-55"
            style={{
              background:
                'radial-gradient(circle, rgba(110, 143, 116, 0.20) 0%, rgba(32, 59, 37, 0.06) 45%, transparent 72%)',
            }}
          />
          <svg
            aria-hidden="true"
            viewBox="0 0 640 520"
            fill="none"
            className="pointer-events-none absolute bottom-0 right-0 w-[340px] sm:w-[480px] lg:w-[620px] h-auto opacity-85"
          >
            <defs>
              <linearGradient id="rh-hero-sage-wave" x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="var(--hero-sage-soft)" stopOpacity="0.7" />
                <stop offset="55%" stopColor="var(--hero-surface-soft)" stopOpacity="0.6" />
                <stop offset="100%" stopColor="var(--hero-sage)" stopOpacity="0.18" />
              </linearGradient>
            </defs>
            <path
              d="M640 72C488 90 388 188 362 318C338 438 228 498 85 520H640V72Z"
              fill="url(#rh-hero-sage-wave)"
            />
            <path
              d="M640 165C520 185 450 265 430 370C412 465 340 505 235 520H640V165Z"
              fill="var(--hero-forest)"
              fillOpacity="0.065"
            />
            <path
              d="M640 245C548 265 495 330 478 415C466 475 415 505 340 520H640V245Z"
              fill="var(--hero-gold)"
              fillOpacity="0.08"
            />
          </svg>

          {/* Delicate floating sage & forest green botanical leaves (Light Mode Only) */}
          <FloatingBotanicalLeaf
            idSuffix="tl"
            className="hidden md:block pointer-events-none absolute top-28 left-4 lg:left-7 w-11 rh-hero-leaf-float opacity-85"
          />
          <BotanicalSprigAccent className="hidden lg:block pointer-events-none absolute bottom-10 left-4 w-20 rh-hero-leaf-sway opacity-75" />
          <FloatingBotanicalLeaf
            idSuffix="mid"
            className="hidden lg:block pointer-events-none absolute bottom-24 left-[44%] w-9 rh-hero-leaf-float-delay -rotate-18 opacity-75"
          />
          <FloatingBotanicalLeaf
            idSuffix="tr"
            className="hidden md:block pointer-events-none absolute top-32 right-4 lg:right-8 w-12 rh-hero-leaf-sway rotate-12 opacity-80"
          />
          <FloatingBotanicalLeaf
            idSuffix="br"
            className="hidden xl:block pointer-events-none absolute bottom-16 right-8 w-10 rh-hero-leaf-float -rotate-12 opacity-70"
          />
        </>
      ) : (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-24 right-0 w-[560px] h-[560px] rounded-full opacity-30"
          style={{
            background:
              'radial-gradient(circle, rgba(223, 196, 113, 0.24) 0%, rgba(56, 40, 29, 0.16) 45%, transparent 72%)',
          }}
        />
      )}

      {/* Concentric Sovereign Vault Ring Orbit behind the Hero Showcase */}
      <svg
        aria-hidden="true"
        viewBox="0 0 600 600"
        className={`rh-vault-ring-spin pointer-events-none hidden lg:block absolute top-1/2 right-[2%] -translate-y-1/2 w-[540px] h-[540px] ${
          isDark ? 'opacity-[0.12]' : 'opacity-[0.07]'
        }`}
      >
        <circle cx="300" cy="300" r="275" fill="none" stroke="var(--hero-gold)" strokeWidth="0.8" strokeDasharray="6 10" />
        <circle cx="300" cy="300" r="215" fill="none" stroke="var(--hero-gold)" strokeWidth="0.6" />
        <circle cx="300" cy="300" r="152" fill="none" stroke="var(--hero-gold)" strokeWidth="0.6" strokeDasharray="2 8" />
      </svg>

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Left Side — Brand Introduction, Categories, CTAs & Trust Indicators */}
          <div className="lg:col-span-6 flex flex-col items-center text-center lg:items-start lg:text-left space-y-5 sm:space-y-6">
            {/* Brand Identity Pill */}
            <div
              className="rh-hero-pill-badge rh-hero-stagger inline-flex items-center gap-2.5 rounded-full border px-4 py-1.5 shadow-2xs"
              style={{ animationDelay: '40ms' }}
            >
              <BloomCrestGlyph className="w-4 h-4 text-[var(--hero-pill-icon)] shrink-0" />
              <span className="text-[11px] font-semibold uppercase tracking-[0.18em] text-[var(--hero-charcoal)]">
                Seth And Sons Dryfruits
              </span>
              <span className="hidden sm:inline font-mono text-[10px] tracking-[0.14em] text-[var(--hero-gold-deep)] border-l border-[var(--hero-border)] pl-2.5">
                JAMMU MANDI
              </span>
            </div>

            {/* Hindi Slogan, Crown Overline & Minimal Botanical Divider */}
            <div
              className="rh-hero-stagger w-fit max-w-full mx-auto lg:mx-0 text-center lg:text-left"
              style={{ animationDelay: '100ms' }}
            >
              <div className="font-mono text-[10px] sm:text-[11px] uppercase tracking-[0.26em] text-[var(--hero-link)] mb-2 font-semibold">
                Crown Grade Kashmiri &amp; Himalayan Harvests
              </div>
              <h1
                lang="hi"
                className="rh-hero-hindi-title tracking-normal leading-[1.35] sm:leading-[1.26] text-[1.95rem] sm:text-[2.75rem] lg:text-[3.1rem]"
              >
                <span className="block">कुदरत का अनमोल उपहार,</span>
                <span className="block mt-1 text-[0.92em]">आपके अपनों के नाम।</span>
              </h1>
              <div className="flex justify-center lg:justify-start">
                <HeroBotanicalDivider withGreenery={!isDark} />
              </div>
            </div>

            {/* English Editorial Description with Brass Left Accent */}
            <p
              className="rh-hero-stagger font-serif text-base sm:text-[19px] leading-[1.6] max-w-[540px] text-[var(--hero-muted)] lg:border-l-2 lg:border-[var(--hero-gold)]/55 lg:pl-4"
              style={{ animationDelay: '160ms' }}
            >
              Discover carefully selected premium dry fruits, authentic saffron, and exceptional
              ingredients, brought to you with a commitment to quality and tradition.
            </p>

            {/* Interactive 7 Product Categories with Spring Gliding Indicator */}
            <div
              className="rh-hero-stagger w-full max-w-full"
              style={{ animationDelay: '210ms' }}
            >
              <div
                className="rh-hero-pills-scroll flex items-center justify-start gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:justify-center lg:justify-start sm:overflow-visible sm:pb-0"
                role="group"
                aria-label="Top value product categories"
              >
                {categoryGroups.map(group => {
                  const isSelected = activeGroup.categoryKey === group.categoryKey;
                  return (
                    <button
                      key={group.categoryKey}
                      type="button"
                      onClick={() => {
                        setSelectedCategoryKey(group.categoryKey);
                        setSelectedProductId(group.topProduct.productId);
                      }}
                      aria-pressed={isSelected}
                      className={`relative shrink-0 px-3.5 py-1.5 rounded-full text-xs font-medium border transition-colors duration-200 cursor-pointer active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hero-accent-fill)] ${
                        isSelected
                          ? 'text-[var(--hero-accent-fill-text)] border-[var(--hero-accent-fill)] shadow-xs'
                          : 'bg-[var(--hero-surface)]/90 text-[var(--hero-charcoal)] border-[var(--hero-border)] hover:border-[var(--hero-gold)] hover:-translate-y-0.5'
                      }`}
                    >
                      {isSelected && (
                        <motion.span
                          layoutId="hero-cat-pill"
                          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                          className="absolute inset-0 rounded-full bg-[var(--hero-accent-fill)] -z-0"
                        />
                      )}
                      <span className="relative z-10 inline-flex items-center gap-1.5">
                        {isSelected && (
                          <span className="w-1.5 h-1.5 rounded-full bg-[var(--hero-gold)]" aria-hidden="true" />
                        )}
                        <span>{group.categoryLabel}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Primary & Secondary Action Buttons */}
            <div
              className="rh-hero-stagger flex flex-wrap items-center justify-center lg:justify-start gap-3.5 pt-1 w-full"
              style={{ animationDelay: '260ms' }}
            >
              <button
                type="button"
                onClick={onExplore}
                className="rh-hero-cta-sheen group inline-flex items-center justify-center gap-2.5 rounded-full px-7 sm:px-8 py-3.5 text-xs sm:text-sm font-semibold tracking-wide bg-[var(--hero-accent-fill)] text-[var(--hero-accent-fill-text)] hover:bg-[var(--hero-accent-fill-hover)] shadow-md transition-all duration-300 hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hero-accent-fill)]"
              >
                <span>Explore Collection</span>
                <ArrowRightGlyph className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-1" />
              </button>

              <button
                type="button"
                onClick={handleStoryScroll}
                className="inline-flex items-center justify-center gap-2 rounded-full px-6 sm:px-7 py-3.5 text-xs sm:text-sm font-semibold tracking-wide bg-[var(--hero-surface)]/90 text-[var(--hero-charcoal)] border border-[var(--hero-gold)] hover:bg-[var(--hero-surface-soft)] transition-all duration-300 hover:-translate-y-0.5 active:scale-[0.98] cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hero-gold)]"
              >
                <span>Discover Our Story</span>
              </button>
            </div>

            {/* Engraved Brand Trust Indicators */}
            <div
              className="rh-hero-stagger pt-4 w-full grid grid-cols-1 sm:grid-cols-3 gap-4 border-t text-left"
              style={{ animationDelay: '320ms', borderColor: 'var(--hero-trust-divider)' }}
            >
              <div className="flex items-center gap-3 pt-1">
                <span className="rh-hero-medallion w-9 h-9 rounded-full border flex items-center justify-center shrink-0">
                  <LeafOriginGlyph className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="font-mono text-[10px] tracking-[0.16em] text-[var(--hero-link)] uppercase">
                    01 Provenance
                  </div>
                  <div className="text-xs font-semibold text-[var(--hero-charcoal)]">
                    Single Origin
                  </div>
                  <div className="text-[11px] text-[var(--hero-muted)]">
                    Selected harvest lots
                  </div>
                </div>
              </div>

              <div
                className="flex items-center gap-3 pt-1 sm:border-l sm:pl-3"
                style={{ borderColor: 'var(--hero-trust-divider)' }}
              >
                <span className="rh-hero-medallion w-9 h-9 rounded-full border flex items-center justify-center shrink-0">
                  <ShieldSealGlyph className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="font-mono text-[10px] tracking-[0.16em] text-[var(--hero-link)] uppercase">
                    02 Purity
                  </div>
                  <div className="text-xs font-semibold text-[var(--hero-charcoal)]">
                    Sealed Fresh
                  </div>
                  <div className="text-[11px] text-[var(--hero-muted)]">
                    Graded prior to pack
                  </div>
                </div>
              </div>

              <div
                className="flex items-center gap-3 pt-1 sm:border-l sm:pl-3"
                style={{ borderColor: 'var(--hero-trust-divider)' }}
              >
                <span className="rh-hero-medallion w-9 h-9 rounded-full border flex items-center justify-center shrink-0">
                  <BloomCrestGlyph className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="font-mono text-[10px] tracking-[0.16em] text-[var(--hero-link)] uppercase">
                    03 Heritage
                  </div>
                  <div className="text-xs font-semibold text-[var(--hero-charcoal)]">
                    Family Legacy
                  </div>
                  <div className="text-[11px] text-[var(--hero-muted)]">
                    Jammu Dry Fruit Mandi
                  </div>
                </div>
              </div>
            </div>

            {/* Bespoke Wedding Hampers / Bulk Supply Link */}
            <div className="rh-hero-stagger pt-0.5" style={{ animationDelay: '360ms' }}>
              <button
                type="button"
                onClick={() => onRequestOrder()}
                className="group inline-flex items-center gap-2 text-xs sm:text-sm font-medium text-[var(--hero-link)] hover:text-[var(--hero-link-hover)] transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hero-gold)] rounded-lg py-1"
              >
                <span className="italic font-serif">
                  Arrange bespoke wedding hampers or bulk supply
                </span>
                <ArrowRightGlyph className="w-4 h-4 transition-transform duration-200 group-hover:translate-x-1" />
              </button>
            </div>
          </div>

          {/* Right Side — Sculpted Museum Stage Product Showcase Card */}
          <div className="lg:col-span-6">
            <div
              className="rh-hero-stagger relative max-w-md sm:max-w-lg lg:max-w-[515px] mx-auto lg:ml-auto"
              style={{ animationDelay: '180ms' }}
            >
              {/* Soft halo & botanical sprig strictly in Light Mode */}
              {!isDark && (
                <>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute -inset-5 rounded-[32px] opacity-65 blur-2xl"
                    style={{
                      background:
                        'linear-gradient(135deg, rgba(220, 231, 221, 0.78) 0%, rgba(240, 233, 220, 0.45) 55%, rgba(196, 154, 69, 0.16) 100%)',
                    }}
                  />
                  <BotanicalSprigAccent className="hidden sm:block pointer-events-none absolute -top-7 -right-6 w-20 rh-hero-leaf-float opacity-75" />
                </>
              )}

              <div className="rh-hero-card-elevate relative overflow-hidden rounded-2xl border p-4 sm:p-5">
                {/* Crown Gold Shimmer Hairline */}
                <div aria-hidden="true" className="rh-gold-rule-shimmer absolute top-0 inset-x-0 h-[2px] opacity-85" />

                {/* Top Museum Plate Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 px-0.5 border-b border-[var(--hero-border)]/70">
                  <div className="inline-flex items-center gap-2 text-xs sm:text-[13px]">
                    <span className="w-2.5 h-2.5 rounded-full bg-[var(--hero-dot)] shrink-0" />
                    <span className="font-mono uppercase tracking-[0.14em] text-[11px] font-semibold text-[var(--hero-charcoal)]">
                      {activeItem.categoryLabel}
                    </span>
                    <span className="text-[var(--hero-border)]" aria-hidden="true">
                      |
                    </span>
                    <span className="font-mono font-bold text-[var(--hero-accent-text)] tabular-nums">
                      {formatINR(activeItem.price)} / {activeItem.unitLabel}
                    </span>
                  </div>
                  <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-[var(--hero-link)]">
                    Signature Harvest
                  </span>
                </div>

                {/* Unobstructed High-Quality Main Product Stage (Zero Overlays on Photo) */}
                <div className="rh-hero-stage-vignette relative mt-3.5 aspect-[4/3] w-full overflow-hidden rounded-xl bg-[var(--hero-surface)] border border-[var(--hero-border)]">
                  <AnimatePresence mode="wait">
                    <motion.img
                      key={activeItem.productId}
                      src={activeImageSrc}
                      alt={`${activeItem.name} (${activeItem.categoryLabel})`}
                      referrerPolicy="no-referrer"
                      initial={{ opacity: 0.3, scale: 1.035 }}
                      animate={{ opacity: 1, scale: 1 }}
                      exit={{ opacity: 0.25 }}
                      transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
                      onError={() =>
                        setImgSrcMap(prev =>
                          prev[activeItem.productId] === activeItem.fallbackImage
                            ? prev
                            : { ...prev, [activeItem.productId]: activeItem.fallbackImage }
                        )
                      }
                      className="w-full h-full object-cover"
                    />
                  </AnimatePresence>

                  {/* Top-Left Category Badge Pill */}
                  <div className="absolute top-3 left-3 z-10">
                    <span
                      className="inline-flex items-center rounded-full px-3 py-1 text-[11px] font-semibold tracking-wide bg-[var(--hero-badge-bg)] text-[var(--hero-badge-text)] shadow-sm"
                      style={isDark ? { border: '1px solid rgba(198, 161, 91, 0.45)' } : undefined}
                    >
                      {activeItem.categoryLabel}
                    </span>
                  </div>
                </div>

                {/* Architectural Metadata & Quick Reserve Bar Below Photo */}
                <div className="mt-3 px-1 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-display text-sm sm:text-base font-semibold text-[var(--hero-charcoal)] truncate">
                      {activeItem.name}
                    </h2>
                    <div className="font-mono text-[10px] tracking-[0.12em] text-[var(--hero-muted)] uppercase truncate">
                      {activeItem.origin || 'Jammu Provenance'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRequestOrder(activeItem.productId)}
                    className="shrink-0 inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider bg-[var(--hero-surface-soft)] text-[var(--hero-charcoal)] border border-[var(--hero-gold)]/60 hover:bg-[var(--hero-accent-fill)] hover:text-[var(--hero-accent-fill-text)] transition-all duration-200 cursor-pointer"
                  >
                    <span>Reserve</span>
                    <ArrowRightGlyph className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Real Category Varieties & Pricing Grid */}
                <div className="mt-3 pt-3 border-t border-[var(--hero-border)]/70">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 pb-2.5 text-[11px]">
                    <span className="font-semibold text-[var(--hero-charcoal)]">
                      {activeGroup.categoryLabel} Varieties ({activeGroup.variants.length})
                    </span>
                    <span className="text-[var(--hero-muted)] font-serif italic text-xs">
                      Select a variety to preview
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-[250px] overflow-y-auto pr-0.5">
                    {activeGroup.variants.map(variant => {
                      const isActive = activeItem.productId === variant.productId;
                      return (
                        <button
                          key={variant.productId}
                          type="button"
                          onClick={() => {
                            setSelectedProductId(variant.productId);
                          }}
                          aria-pressed={isActive}
                          title={`${variant.name} — ${formatINR(variant.price)} / ${variant.unitLabel}`}
                          className={`group flex flex-col justify-between rounded-xl p-2 text-left transition-all duration-200 cursor-pointer active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--hero-accent-fill)] ${
                            isActive
                              ? 'bg-[var(--hero-active-card-bg)] border border-[var(--hero-accent-fill)] ring-1 ring-[var(--hero-gold)]/55 shadow-xs'
                              : 'bg-[var(--hero-surface)] border border-[var(--hero-border)] hover:border-[var(--hero-gold)] hover:bg-[var(--hero-active-card-bg)]/60'
                          }`}
                        >
                          <div>
                            <div className="aspect-[4/3] w-full overflow-hidden rounded-lg bg-[var(--hero-surface)] border border-[var(--hero-border)]/50 mb-1.5">
                              <img
                                src={imgSrcMap[variant.productId] || variant.image}
                                alt={variant.name}
                                referrerPolicy="no-referrer"
                                loading="eager"
                                onError={() =>
                                  setImgSrcMap(prev =>
                                    prev[variant.productId] === variant.fallbackImage
                                      ? prev
                                      : { ...prev, [variant.productId]: variant.fallbackImage }
                                  )
                                }
                                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                              />
                            </div>
                            <span className="block text-[11px] font-semibold leading-snug text-[var(--hero-charcoal)] break-words">
                              {variant.name}
                            </span>
                          </div>
                          <span className="block mt-1 font-mono text-[10px] sm:text-[11px] font-bold text-[var(--hero-accent-text)] tabular-nums">
                            {formatINR(variant.price)} / {variant.unitLabel}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
