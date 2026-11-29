import { useEffect, useState, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import { formatINR } from '../utils/priceCalculator';
import {
  selectCategoryShowcaseGroups,
  type HeroCategoryGroup,
  type HeroShowcaseProduct,
} from '../utils/heroShowcase';

interface HeroVideoProps {
  onExplore: () => void;
  onRequestOrder: () => void;
}

const FALLBACK_SHOWCASE: HeroShowcaseProduct = {
  productId: 'kesar',
  name: 'Kesar (Saffron)',
  categoryKey: 'saffron',
  categoryLabel: 'Saffron',
  origin: 'Pampore Kashmiri Fields',
  caption: 'Pure A++ Kashmiri Mongra crimson threads graded by hand',
  price: 357,
  unitLabel: 'g',
  comparisonCost: 357000,
  image: '/assets/products/kesar.webp',
  fallbackImage: '/assets/products/kesar.jpg',
};

const FALLBACK_GROUP: HeroCategoryGroup = {
  categoryKey: 'saffron',
  categoryLabel: 'Saffron',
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

function HeroLotusFlourish() {
  return (
    <svg
      viewBox="0 0 420 34"
      fill="none"
      className="w-full max-w-[360px] sm:max-w-[420px] h-auto mx-auto mt-1.5 select-none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="rh-slogan-flourish-grad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="var(--rh-hero-heading-from)" stopOpacity="0" />
          <stop offset="22%" stopColor="var(--rh-hero-heading-mid)" stopOpacity="0.95" />
          <stop offset="50%" stopColor="var(--rh-hero-heading-from)" stopOpacity="1" />
          <stop offset="78%" stopColor="var(--rh-hero-heading-mid)" stopOpacity="0.95" />
          <stop offset="100%" stopColor="var(--rh-hero-heading-to)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* Left & Right Tapered Sweeping Wings */}
      <path
        d="M8 21C78 21 144 19 182 25C152 22 92 22 8 21Z"
        fill="url(#rh-slogan-flourish-grad)"
      />
      <path
        d="M412 21C342 21 276 19 238 25C268 22 328 22 412 21Z"
        fill="url(#rh-slogan-flourish-grad)"
      />
      {/* Central 5-Petal Sculpted Lotus Crest */}
      <path
        d="M210 2C213.5 7.5 214.5 13 210 19.5C205.5 13 206.5 7.5 210 2Z"
        fill="url(#rh-slogan-flourish-grad)"
      />
      <path
        d="M198 7.5C203.5 9.5 206.8 14 207.8 20C202.2 18.2 198.2 13.8 198 7.5Z"
        fill="url(#rh-slogan-flourish-grad)"
      />
      <path
        d="M222 7.5C216.5 9.5 213.2 14 212.2 20C217.8 18.2 221.8 13.8 222 7.5Z"
        fill="url(#rh-slogan-flourish-grad)"
      />
      <path
        d="M189 15C195.2 14.5 200.8 17.5 204.5 22C198.2 22.5 192.2 19.8 189 15Z"
        fill="url(#rh-slogan-flourish-grad)"
      />
      <path
        d="M231 15C224.8 14.5 219.2 17.5 215.5 22C221.8 22.5 227.8 19.8 231 15Z"
        fill="url(#rh-slogan-flourish-grad)"
      />
      {/* Bottom Diamond & Accent Dots */}
      <path d="M210 23.5L213.5 27.5L210 31.5L206.5 27.5Z" fill="url(#rh-slogan-flourish-grad)" />
      <circle cx="201" cy="25.5" r="1.4" fill="url(#rh-slogan-flourish-grad)" />
      <circle cx="219" cy="25.5" r="1.4" fill="url(#rh-slogan-flourish-grad)" />
    </svg>
  );
}

export default function HeroVideo({ onExplore, onRequestOrder }: HeroVideoProps) {
  const { products, categories } = useAuth();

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

  // Keep category & active product selection synced whenever live products resolve from API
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
      className="relative w-full overflow-hidden bg-[var(--rh-bg-primary)] text-[var(--rh-text-primary)] pt-24 pb-16 sm:pt-32 sm:pb-24 rh-theme-surface"
    >
      {/* Subtle architectural dot matrix & warm radial ambiance */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rh-hero-texture opacity-40"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 right-0 w-[520px] h-[520px] rounded-full opacity-25"
        style={{
          background:
            'radial-gradient(circle, var(--rh-accent-secondary) 0%, transparent 70%)',
        }}
      />

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Left Column: Editorial Headline, Copy, Highest-Cost Category Pills & CTAs */}
          <div className="lg:col-span-6 space-y-6 flex flex-col items-center text-center lg:items-start lg:text-left">
            <div
              className="rh-hero-enter inline-flex items-center gap-2 rounded-full border border-[var(--rh-border)] bg-[var(--rh-card-bg)] px-3 py-1 rh-theme-surface"
              style={{ animationDelay: '40ms' }}
            >
              <BloomCrestGlyph className="w-4 h-4 text-[var(--rh-accent-ink)] shrink-0" />
              <span className="caption-3 uppercase tracking-widest text-[var(--rh-accent-ink)]">
                Seth And Sons DryFruits
              </span>
            </div>

            <div className="rh-hero-enter w-fit max-w-full mx-auto lg:mx-0 text-center" style={{ animationDelay: '100ms' }}>
              <h1
                lang="hi"
                className="rh-hero-slogan-display rh-hero-heading-gradient tracking-normal leading-[1.32] sm:leading-[1.22] text-[1.85rem] sm:text-[2.65rem] lg:text-[2.95rem]"
              >
                <span className="block">कुदरत का अनमोल उपहार,</span>
                <span className="block mt-0.5 text-[0.9em]">आपके अपनों के नाम।</span>
              </h1>
              <HeroLotusFlourish />
            </div>

            <p
              className="rh-hero-enter body-2 max-w-[680px] text-[var(--rh-text-secondary)]"
              style={{ animationDelay: '160ms' }}
            >
              Discover carefully selected premium dry fruits, authentic saffron, and exceptional ingredients, brought to you with a commitment to quality and tradition.
            </p>

            {/* Interactive Highest-Cost Category Pills */}
            <div
              className="rh-hero-enter flex flex-wrap justify-center lg:justify-start gap-2"
              style={{ animationDelay: '210ms' }}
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
                    className={`caption-3 px-3 py-1 rounded-full border rh-motion-transform rh-theme-surface cursor-pointer active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rh-accent-primary)] ${isSelected
                      ? 'bg-[var(--rh-btn-bg)] text-[var(--rh-btn-text)] border-[var(--rh-btn-bg)]'
                      : 'bg-[var(--rh-card-bg)] text-[var(--rh-text-primary)] border-[var(--rh-border)] hover:border-[var(--rh-accent-primary)]'
                      }`}
                  >
                    {group.categoryLabel}
                  </button>
                );
              })}
            </div>

            {/* Primary & Secondary CTAs */}
            <div
              className="rh-hero-enter flex flex-wrap items-center justify-center lg:justify-start gap-3 pt-2"
              style={{ animationDelay: '260ms' }}
            >
              <button
                type="button"
                onClick={onExplore}
                className="button-md inline-flex items-center justify-center gap-2 rounded-xl px-6 py-3 bg-[var(--rh-btn-bg)] text-[var(--rh-btn-text)] hover:opacity-92 active:scale-[0.98] rh-motion-transform rh-theme-surface cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rh-accent-primary)]"
                style={{ boxShadow: 'var(--rh-shadow-card)' }}
              >
                <span>Explore Collection</span>
                <ArrowRightGlyph className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={handleStoryScroll}
                className="button-md inline-flex items-center justify-center gap-2 rounded-xl px-6 py-3 bg-[var(--rh-card-bg)] text-[var(--rh-text-primary)] border border-[var(--rh-border)] hover:border-[var(--rh-accent-primary)] active:scale-[0.98] rh-motion-transform rh-theme-surface cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rh-accent-primary)]"
              >
                <span>Discover Our Story</span>
              </button>
            </div>

            {/* Trust Indicators Row + Bespoke Link */}
            <div
              className="rh-hero-enter pt-4 w-full max-w-xs sm:max-w-none grid grid-cols-1 sm:grid-cols-3 gap-4 text-left"
              style={{ animationDelay: '320ms' }}
            >
              <div className="flex items-start gap-3">
                <span className="p-2 rounded-lg bg-[var(--rh-bg-secondary)] border border-[var(--rh-border)] text-[var(--rh-accent-ink)] shrink-0">
                  <LeafOriginGlyph className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="title-4 text-[var(--rh-text-primary)] font-semibold">Single Origin</div>
                  <div className="caption-4 text-[var(--rh-text-secondary)]">
                    Selected harvest lots
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <span className="p-2 rounded-lg bg-[var(--rh-bg-secondary)] border border-[var(--rh-border)] text-[var(--rh-accent-ink)] shrink-0">
                  <ShieldSealGlyph className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="title-4 text-[var(--rh-text-primary)] font-semibold">Sealed Fresh</div>
                  <div className="caption-4 text-[var(--rh-text-secondary)]">
                    Graded prior to pack
                  </div>
                </div>
              </div>

              <div className="flex items-start gap-3">
                <span className="p-2 rounded-lg bg-[var(--rh-bg-secondary)] border border-[var(--rh-border)] text-[var(--rh-accent-ink)] shrink-0">
                  <BloomCrestGlyph className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <div className="title-4 text-[var(--rh-text-primary)] font-semibold">Family Legacy</div>
                  <div className="caption-4 text-[var(--rh-text-secondary)]">
                    Jammu Dry Fruit Mandi
                  </div>
                </div>
              </div>
            </div>

            <div className="rh-hero-enter" style={{ animationDelay: '360ms' }}>
              <button
                type="button"
                onClick={onRequestOrder}
                className="caption-1 font-semibold inline-flex items-center gap-2 text-[var(--rh-accent-ink)] hover:text-[var(--rh-text-primary)] rh-theme-surface cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rh-accent-primary)] rounded-lg py-1"
              >
                <span>Arrange bespoke wedding hampers or bulk supply</span>
                <ArrowRightGlyph className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Right Column: Real Product Visual Showcase (Highest-Cost Categories) */}
          <div className="lg:col-span-6">
            <div
              className="rh-hero-enter relative max-w-md lg:max-w-[440px] xl:max-w-[460px] mx-auto lg:ml-auto"
              style={{ animationDelay: '180ms' }}
            >
              {/* Floating Top Category Reserve Indicator */}
              <div
                className="hidden sm:flex rh-float-slow items-center gap-2 rounded-xl border border-[var(--rh-border)] bg-[var(--rh-card-bg)] px-3 py-1.5 mb-2.5 w-fit rh-theme-surface"
                style={{ boxShadow: 'var(--rh-shadow-card)' }}
              >
                <span className="w-2 h-2 rounded-full bg-[var(--rh-accent-ink)]" />
                <span className="caption-3 text-[var(--rh-text-primary)]">
                  {activeItem.categoryLabel} Reserve · {formatINR(activeItem.price)} / {activeItem.unitLabel}
                </span>
              </div>

              {/* Outer Card Frame: rounded-2xl (16px) with p-2 (8px) -> inner media rounded-lg (8px) */}
              <div
                className="rounded-2xl p-2 bg-[var(--rh-card-bg)] border border-[var(--rh-border)] rh-theme-surface"
                style={{ boxShadow: 'var(--rh-shadow-soft)' }}
              >
                <div className="relative aspect-[4/3] sm:aspect-[16/11] w-full overflow-hidden rounded-lg bg-[var(--rh-bg-secondary)]">
                  <img
                    src={activeImageSrc}
                    alt={`${activeItem.name} (${activeItem.categoryLabel})`}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setImgSrcMap(prev =>
                        prev[activeItem.productId] === activeItem.fallbackImage
                          ? prev
                          : { ...prev, [activeItem.productId]: activeItem.fallbackImage }
                      )
                    }
                    className="w-full h-full object-cover rh-motion-transform"
                  />

                  {/* Top left active category badge */}
                  <div className="absolute top-3 left-3 z-10">
                    <span
                      className="caption-3 inline-flex items-center rounded-full px-3 py-1 backdrop-blur-md"
                      style={{
                        backgroundColor: 'rgba(16, 16, 15, 0.80)',
                        color: '#F5F0E7',
                        border: '1px solid rgba(198, 161, 91, 0.45)',
                      }}
                    >
                      {activeItem.categoryLabel}
                    </span>
                  </div>
                </div>

                {/* Inner Real Variant Switcher for the Selected Dry-Fruit Category */}
                <div className="mt-2 rounded-xl p-1.5 bg-[var(--rh-bg-secondary)] border border-[var(--rh-border)] rh-theme-surface">
                  <div className="flex items-center justify-between gap-2 px-1 pb-1.5 text-[11px]">
                    <span className="font-semibold uppercase tracking-wider text-[var(--rh-accent-ink)]">
                      {activeGroup.categoryLabel} Varieties ({activeGroup.variants.length})
                    </span>
                    <span className="truncate text-[var(--rh-text-secondary)]">
                      {activeItem.name}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-1.5 max-h-[184px] overflow-y-auto pr-0.5">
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
                          className={`group rounded-lg p-1 text-left rh-motion-transform rh-theme-surface cursor-pointer active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rh-accent-primary)] ${isActive
                            ? 'bg-[var(--rh-card-bg)] border border-[var(--rh-accent-ink)] shadow-sm'
                            : 'border border-transparent hover:bg-[var(--rh-card-bg)]'
                            }`}
                        >
                          <div className="aspect-[4/3] w-full overflow-hidden rounded bg-[var(--rh-bg-primary)] mb-1">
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
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <span className="caption-3 block truncate text-[var(--rh-text-primary)]">
                            {variant.name}
                          </span>
                          <span className="caption-5 block truncate text-[var(--rh-text-secondary)]">
                            {formatINR(variant.price)}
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
