import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, ChevronLeft, ChevronRight } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import type { CatalogProduct } from '../data/products';
import { formatINR } from '../utils/priceCalculator';

interface NewlyAddedProductsStripProps {
  products: CatalogProduct[];
  selectedIds?: string[];
  fallbackSelectedIds?: string[];
  title?: string;
  enabled?: boolean;
  isDark: boolean;
}

const DEFAULT_FALLBACK_COUNT = 8;

function GoldFlourish({ flip = false, isDark }: { flip?: boolean; isDark: boolean }) {
  const stroke = isDark ? '#DFC471' : '#B58B3B';
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 42 16"
      className={`w-7 sm:w-9 h-3.5 sm:h-4 shrink-0 ${flip ? '-scale-x-100' : ''}`}
      fill="none"
    >
      <path
        d="M2 8.5C9.5 8.5 14 8.2 21 8C27 7.8 31 5 35.5 2.5"
        stroke={stroke}
        strokeWidth="1.2"
        strokeLinecap="round"
      />
      <path
        d="M22.5 8C27.5 8.6 31.5 11.4 35 13.5"
        stroke={stroke}
        strokeWidth="1.1"
        strokeLinecap="round"
      />
      <path
        d="M36 8C37.8 6.4 39.2 6.8 40 8C39.2 9.2 37.8 9.6 36 8Z"
        fill={stroke}
        fillOpacity="0.85"
      />
      <circle cx="29.5" cy="4.2" r="1.35" fill={stroke} fillOpacity="0.7" />
      <circle cx="28.5" cy="11.5" r="1.2" fill={stroke} fillOpacity="0.6" />
    </svg>
  );
}

function getCardDisplayPrice(product: CatalogProduct): { amount: number; unitTag: string } {
  const unit = String(product.unit || 'kg').toLowerCase();
  const wl = (product.weightLabel || '').trim();
  const cleanUnit = wl
    ? /^1\s*kg$/i.test(wl)
      ? 'kg'
      : /^1\s*(?:g|gm|gram)$/i.test(wl)
        ? 'g'
        : /^1\s*piece$/i.test(wl)
          ? 'pc'
          : wl
    : unit === 'gram'
      ? 'g'
      : unit === 'piece'
        ? 'pc'
        : unit;

  return {
    amount: Number(product.price || 0),
    unitTag: cleanUnit,
  };
}

export function NewlyAddedProductsStrip({
  products,
  selectedIds = [],
  fallbackSelectedIds = [],
  title = 'Newly Added Products',
  enabled = true,
  isDark,
}: NewlyAddedProductsStripProps) {
  const navigate = useNavigate();
  const shouldReduceMotion = useReducedMotion();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const displayProducts = useMemo<CatalogProduct[]>(() => {
    if (!enabled) return [];
    const published = products.filter(
      p => p.status !== 'draft' && Boolean(p.image || p.fallbackImage)
    );
    const byId = new Map(published.map(p => [p.id, p]));
    const picked: CatalogProduct[] = [];
    const seen = new Set<string>();

    const pushUnique = (prod: CatalogProduct | undefined) => {
      if (!prod || seen.has(prod.id)) return;
      seen.add(prod.id);
      picked.push(prod);
    };

    const primaryIds = selectedIds.filter(Boolean);
    if (primaryIds.length > 0) {
      for (const id of primaryIds) {
        pushUnique(byId.get(id));
      }
      if (picked.length > 0) return picked.slice(0, 12);
    }

    const secondaryIds = fallbackSelectedIds.filter(Boolean);
    if (secondaryIds.length > 0) {
      for (const id of secondaryIds) {
        pushUnique(byId.get(id));
      }
    }

    if (picked.length < 6) {
      const sortedNewest = [...published].sort((a, b) => {
        const aDate = (a as CatalogProduct & { createdAt?: string }).createdAt;
        const bDate = (b as CatalogProduct & { createdAt?: string }).createdAt;
        const ta = aDate ? new Date(aDate).getTime() : 0;
        const tb = bDate ? new Date(bDate).getTime() : 0;
        return tb - ta;
      });
      for (const candidate of sortedNewest) {
        pushUnique(candidate);
        if (picked.length >= DEFAULT_FALLBACK_COUNT) break;
      }
    }

    return picked.slice(0, 12);
  }, [enabled, products, selectedIds, fallbackSelectedIds]);

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    if (!el) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4);
  }, []);

  useEffect(() => {
    updateScrollState();
    const el = scrollRef.current;
    if (!el) return;
    el.addEventListener('scroll', updateScrollState, { passive: true });
    window.addEventListener('resize', updateScrollState);
    return () => {
      el.removeEventListener('scroll', updateScrollState);
      window.removeEventListener('resize', updateScrollState);
    };
  }, [displayProducts.length, updateScrollState]);

  const scrollByCards = (direction: -1 | 1) => {
    const el = scrollRef.current;
    if (!el) return;
    const step = Math.max(220, Math.round(el.clientWidth * 0.55));
    el.scrollBy({
      left: direction * step,
      behavior: shouldReduceMotion ? 'auto' : 'smooth',
    });
  };

  if (!enabled || displayProducts.length === 0) {
    return null;
  }

  const resolvedTitle = title.trim() || 'Newly Added Products';

  return (
    <motion.div
      initial={shouldReduceMotion ? false : { opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: 0.14, ease: [0.22, 1, 0.36, 1] }}
      className="relative z-20 mt-7 sm:mt-8 max-w-6xl mx-auto"
      aria-label={resolvedTitle}
    >
      {/* Centered Ornamental Heading + Right "View All Products →" */}
      <div className="relative flex flex-col sm:flex-row sm:items-center sm:justify-center gap-1.5 mb-3.5 sm:mb-4 px-1">
        <div className="inline-flex items-center justify-center gap-2 sm:gap-3">
          <GoldFlourish isDark={isDark} />
          <h2
            className={`font-serif font-medium text-lg sm:text-[1.45rem] tracking-[-0.01em] text-center whitespace-nowrap ${
              isDark ? 'text-[#F5F0E7]' : 'text-[#21201C]'
            }`}
          >
            {resolvedTitle}
          </h2>
          <GoldFlourish flip isDark={isDark} />
        </div>

        <button
          type="button"
          onClick={() => navigate('/catalog')}
          className={`self-center sm:self-auto sm:absolute sm:right-1 inline-flex items-center gap-1 text-[11px] sm:text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
            isDark
              ? 'text-[#DFC471] hover:text-[#FCE59A]'
              : 'text-[#3F4A3C] hover:text-[#183321]'
          }`}
        >
          <span>View All Products</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Horizontal Carousel Wrapper with Floating Circular Arrows on Desktop */}
      <div className="relative flex items-center">
        {/* Left Arrow Button (Desktop/Tablet) */}
        <button
          type="button"
          onClick={() => scrollByCards(-1)}
          disabled={!canScrollLeft}
          aria-label="Scroll newly added products left"
          className={`hidden md:flex absolute -left-4 lg:-left-5 z-20 w-9 h-9 rounded-full items-center justify-center border transition-all cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed shadow-md ${
            isDark
              ? 'bg-[#C6A15B] text-[#14130F] border-[#DFC471]/60 hover:bg-[#D5B26E]'
              : 'bg-[#183321] text-white border-[#183321] hover:bg-[#122619]'
          }`}
        >
          <ChevronLeft className="w-4.5 h-4.5" />
        </button>

        {/* Scrollable Snap Track */}
        <div
          ref={scrollRef}
          className="flex gap-3 sm:gap-3.5 overflow-x-auto snap-x snap-mandatory scroll-smooth pb-2 pt-1 px-1 w-full [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
        >
          {displayProducts.map(prod => {
            const { amount, unitTag } = getCardDisplayPrice(prod);
            const shortMeta = (prod.grade || prod.subtitle || prod.origin || 'Premium Handpicked Grade')
              .trim();

            return (
              <button
                key={prod.id}
                type="button"
                onClick={() => navigate(`/catalog?product=${encodeURIComponent(prod.id)}`)}
                className={`group snap-start shrink-0 text-left flex flex-col rounded-2xl border p-2 sm:p-2.5 transition-all duration-200 cursor-pointer
                  w-[44%] min-w-[148px] max-w-[180px]
                  sm:w-[calc((100%-2.625rem)/4)] sm:min-w-0 sm:max-w-none
                  lg:w-[calc((100%-4.375rem)/6)]
                  ${
                    isDark
                      ? 'bg-[#1B1A16]/95 border-[#332E24] hover:border-[#C6A15B]/80 shadow-[0_8px_22px_-12px_rgba(0,0,0,0.75)]'
                      : 'bg-[#FCF8EF]/95 border-[#E6DBC4] hover:border-[#C49A45] shadow-[0_8px_22px_-14px_rgba(32,59,37,0.22)] hover:shadow-[0_14px_26px_-14px_rgba(32,59,37,0.3)]'
                  }`}
              >
                {/* Image Frame + NEW Badge */}
                <div
                  className={`relative aspect-square w-full rounded-xl overflow-hidden mb-2 ${
                    isDark ? 'bg-[#24221D]' : 'bg-white'
                  }`}
                >
                  <img
                    src={prod.image || prod.fallbackImage || '/assets/hero-kashmir-mountain.jpg'}
                    alt={prod.name}
                    loading="lazy"
                    decoding="async"
                    onError={e => {
                      const target = e.currentTarget;
                      if (prod.fallbackImage && target.src !== prod.fallbackImage) {
                        target.src = prod.fallbackImage;
                      } else {
                        target.src = '/assets/hero-kashmir-mountain.jpg';
                      }
                    }}
                    className="w-full h-full object-cover object-center transition-transform duration-300 group-hover:scale-105"
                  />
                  <span
                    className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md text-[8.5px] sm:text-[9px] font-bold uppercase tracking-[0.08em] leading-none shadow-xs ${
                      isDark
                        ? 'bg-[#C6A15B] text-[#14130F]'
                        : 'bg-[#1F2420] text-white'
                    }`}
                  >
                    NEW
                  </span>
                </div>

                {/* Product Name, Short Grade & Price */}
                <div className="flex flex-col flex-1 justify-between text-center px-0.5">
                  <div className="space-y-0.5">
                    <div
                      className={`text-[12px] sm:text-[12.5px] font-semibold leading-tight line-clamp-1 ${
                        isDark ? 'text-[#F5F0E7] group-hover:text-[#DFC471]' : 'text-[#183321]'
                      }`}
                      title={prod.name}
                    >
                      {prod.name}
                    </div>
                    <div
                      className={`text-[10px] leading-tight line-clamp-1 ${
                        isDark ? 'text-[#AEA696]' : 'text-[#6A6356]'
                      }`}
                      title={shortMeta}
                    >
                      {shortMeta}
                    </div>
                  </div>

                  <div className="mt-1.5 flex items-baseline justify-center gap-0.5 tabular-nums">
                    <span
                      className={`text-[12px] sm:text-[12.5px] font-bold ${
                        isDark ? 'text-[#DFC471]' : 'text-[#9A6E20]'
                      }`}
                    >
                      {formatINR(amount)}
                    </span>
                    <span
                      className={`text-[9.5px] font-medium ${
                        isDark ? 'text-[#9B9384]' : 'text-[#7C7466]'
                      }`}
                    >
                      /{unitTag}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Right Arrow Button (Desktop/Tablet) */}
        <button
          type="button"
          onClick={() => scrollByCards(1)}
          disabled={!canScrollRight}
          aria-label="Scroll newly added products right"
          className={`hidden md:flex absolute -right-4 lg:-right-5 z-20 w-9 h-9 rounded-full items-center justify-center border transition-all cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed shadow-md ${
            isDark
              ? 'bg-[#C6A15B] text-[#14130F] border-[#DFC471]/60 hover:bg-[#D5B26E]'
              : 'bg-[#183321] text-white border-[#183321] hover:bg-[#122619]'
          }`}
        >
          <ChevronRight className="w-4.5 h-4.5" />
        </button>
      </div>
    </motion.div>
  );
}

export default NewlyAddedProductsStrip;
