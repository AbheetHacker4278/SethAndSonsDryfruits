import { useEffect, useRef, useMemo, useState } from 'react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { Sparkles, ArrowRight } from 'lucide-react';
import HollowGlowHeading from './HollowGlowHeading';
import { PRODUCTS, type CatalogProduct } from '../data/products';
import { useAuth } from '../context/AuthContext';
import { fetchTopSellingProductIds } from '../services/api';
import { formatINR } from '../utils/priceCalculator';

// Register GSAP plugins
if (typeof window !== 'undefined') {
  gsap.registerPlugin(ScrollTrigger);
}

interface ParallaxSectionProps {
  onRequestPurchase: (productId: string) => void;
}

export default function ParallaxSection({ onRequestPurchase }: ParallaxSectionProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const headlineRef = useRef<HTMLHeadingElement>(null);
  const bgTextRef = useRef<HTMLDivElement>(null);
  const card1Ref = useRef<HTMLDivElement>(null);
  const card2Ref = useRef<HTMLDivElement>(null);
  const card3Ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const mm = gsap.matchMedia();
    const ctx = gsap.context(() => {
      mm.add('(prefers-reduced-motion: no-preference)', () => {
        // Large subtle background typography drift
        if (bgTextRef.current) {
          gsap.to(bgTextRef.current, {
            xPercent: -15,
            ease: 'none',
            scrollTrigger: {
              trigger: containerRef.current,
              start: 'top bottom',
              end: 'bottom top',
              scrub: 1.2
            }
          });
        }

        // Parallax card depth offsets
        if (card1Ref.current) {
          gsap.to(card1Ref.current, {
            y: -50,
            scale: 1.03,
            ease: 'none',
            scrollTrigger: {
              trigger: containerRef.current,
              start: 'top bottom',
              end: 'bottom top',
              scrub: 1.5
            }
          });
        }

        if (card2Ref.current) {
          gsap.to(card2Ref.current, {
            y: -90,
            scale: 1.05,
            ease: 'none',
            scrollTrigger: {
              trigger: containerRef.current,
              start: 'top bottom',
              end: 'bottom top',
              scrub: 2
            }
          });
        }

        if (card3Ref.current) {
          gsap.to(card3Ref.current, {
            y: -40,
            scale: 1.02,
            ease: 'none',
            scrollTrigger: {
              trigger: containerRef.current,
              start: 'top bottom',
              end: 'bottom top',
              scrub: 1.1
            }
          });
        }
      });
    }, containerRef);

    return () => {
      ctx.revert();
      mm.revert();
    };
  }, []);

  const { products } = useAuth();
  const [topProductIds, setTopProductIds] = useState<string[]>([]);
  const [hasLiveRanking, setHasLiveRanking] = useState(false);

  useEffect(() => {
    let active = true;
    fetchTopSellingProductIds(3)
      .then(res => {
        if (!active) return;
        const ids = Array.isArray(res?.productIds) ? res.productIds.filter(Boolean) : [];
        setTopProductIds(ids);
        setHasLiveRanking(res?.source === 'all_time_orders' && ids.length > 0);
      })
      .catch(() => {
        // Silently retain published catalog fallback if endpoint is temporarily unreachable
      });
    return () => {
      active = false;
    };
  }, [products.length]);

  // Rank order: rankIdx 0 = #1 Highest Performing All-Time, 1 = #2, 2 = #3
  const rankedTopProducts = useMemo<Array<{ product: CatalogProduct; rank: 1 | 2 | 3 }>>(() => {
    const catalog = products && products.length > 0 ? products : PRODUCTS;
    const published = catalog.filter(p => !p.status || p.status === 'published');
    const byId = new Map(published.map(p => [p.id, p]));

    const picked: CatalogProduct[] = [];
    const seen = new Set<string>();

    for (const id of topProductIds) {
      const match = byId.get(id);
      if (match && !seen.has(match.id)) {
        seen.add(match.id);
        picked.push(match);
        if (picked.length >= 3) break;
      }
    }

    // Only fill missing slots if fewer than 3 products have recorded orders yet
    if (picked.length < 3) {
      const fallback = [...published].sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0));
      for (const candidate of fallback) {
        if (!seen.has(candidate.id)) {
          seen.add(candidate.id);
          picked.push(candidate);
          if (picked.length >= 3) break;
        }
      }
    }

    return picked.slice(0, 3).map((product, idx) => ({
      product,
      rank: (idx + 1) as 1 | 2 | 3,
    }));
  }, [products, topProductIds]);

  // Desktop podium order: left = #2, center (elevated) = #1, right = #3
  // Mobile stacks naturally in #1 -> #2 -> #3 order via CSS flex/grid order classes
  const featuredSlots = useMemo(() => {
    if (rankedTopProducts.length < 3) return rankedTopProducts;
    return [rankedTopProducts[1], rankedTopProducts[0], rankedTopProducts[2]];
  }, [rankedTopProducts]);

  return (
    <section
      ref={containerRef}
      className="relative py-14 sm:py-32 bg-[#0d0805] text-[#ede4dc] overflow-hidden border-t border-[#38281d]/50"
    >
      {/* Floating subtle background watermark typography */}
      <div
        ref={bgTextRef}
        aria-hidden="true"
        data-watermark="true"
        className="absolute top-6 left-0 z-0 whitespace-nowrap text-[12vw] font-display font-black text-[var(--rh-text-primary)] opacity-[0.04] select-none pointer-events-none will-change-transform"
      >
        SETH AND SONS DRYFRUITS • TOP SELLING • NATURE’S FINEST
      </div>

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto mb-12 sm:mb-20">
          <div className="inline-flex items-center gap-2.5 text-[11px] font-mono font-medium tracking-[0.26em] uppercase text-[#dfc471] mb-3.5">
            <Sparkles className="w-3.5 h-3.5" />
            <span>01 • Customer Favorites &amp; Flagship Cellar</span>
          </div>

          <h2
            ref={headlineRef}
            className="font-display text-2xl sm:text-4xl lg:text-5xl font-bold text-[#f9f6f2] tracking-[0.03em] leading-tight"
          >
            <HollowGlowHeading framed text="Top Selling Products" />
          </h2>

          <p className="mt-5 sm:mt-6 text-sm sm:text-xl font-serif italic text-[#d5c4b4]/90 leading-relaxed">
            Experience our most celebrated selections, where extraordinary terroir meets artisanal curing.
          </p>
        </div>

        {/* 3 Floating Parallax Cards with staggered architectural museum depth (Podium: #2 • #1 • #3) */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 sm:gap-10 pt-4 pb-8 sm:pt-8 sm:pb-12">
          {featuredSlots.map(({ product: prod, rank }, cardIdx) => {
            const cardRef = cardIdx === 0 ? card1Ref : cardIdx === 1 ? card2Ref : card3Ref;
            const isCenter = rank === 1;
            const orderClass =
              rank === 1 ? 'order-1 md:order-2' : rank === 2 ? 'order-2 md:order-1' : 'order-3 md:order-3';
            const badgeText =
              rank === 1
                ? hasLiveRanking
                  ? '#1 Best Seller'
                  : 'Rare Reserve'
                : hasLiveRanking
                ? `#${rank} Top Seller`
                : `Top 0${rank}`;
            const imgUrl =
              prod.image.startsWith('/assets/') && prod.image.endsWith('.jpg')
                ? prod.image.replace('.jpg', '.webp')
                : prod.image;

            return (
              <div
                key={prod.id}
                ref={cardRef}
                className={`${orderClass} rh-luxury-card rh-bracket-frame relative rounded-xl overflow-hidden shadow-2xl group will-change-transform ${
                  isCenter
                    ? 'bg-[#1c120c] border border-[#dfc471]/60 md:-translate-y-6'
                    : 'bg-[#150d09]/90 border border-[#38281d] hover:border-[#dfc471]/45'
                }`}
              >
                <div className="absolute top-3.5 left-3.5 z-10 px-2.5 py-0.5 bg-[#0d0805]/80 border border-[#dfc471]/35 text-[10px] font-mono tracking-[0.18em] text-[#dfc471] uppercase backdrop-blur-xs">
                  {hasLiveRanking ? `Rank #${rank}` : `Lot 0${rank}`}
                </div>

                <div
                  className={`absolute top-3.5 right-3.5 z-10 px-3 py-1 rounded-full text-[10px] font-mono font-bold uppercase tracking-wider shadow-md ${
                    isCenter
                      ? 'bg-[#dfc471] text-[#0d0805]'
                      : 'bg-[#0d0805]/80 border border-[#dfc471]/40 text-[#dfc471] backdrop-blur-xs'
                  }`}
                >
                  {badgeText}
                </div>

                <div className={`aspect-[4/3] w-full overflow-hidden relative ${isCenter ? 'bg-[#251a13]' : 'bg-[#1c120c]'}`}>
                  <img
                    src={imgUrl}
                    alt={prod.name}
                    width="400"
                    height="300"
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-108 will-change-transform"
                  />
                  <div className="rh-media-scrim pointer-events-none absolute inset-x-0 bottom-0 h-16 opacity-60" />
                </div>

                <div className="p-5 sm:p-6">
                  <span className="font-mono text-[10px] tracking-[0.2em] uppercase text-[#dfc471] block mb-1.5">
                    {prod.origin}
                  </span>
                  <h3 className="font-display text-lg sm:text-xl font-semibold text-[#f9f6f2] tracking-wide group-hover:text-[#dfc471] transition-colors">
                    {prod.name}
                  </h3>
                  <p className="text-xs sm:text-sm font-serif text-[#d5c4b4]/85 mt-2 line-clamp-2 leading-relaxed">
                    {prod.description}
                  </p>
                  <div className="mt-5 flex items-center justify-between pt-4 border-t border-[#38281d]">
                    <span className="font-mono text-sm sm:text-base font-bold text-[#dfc471] tabular-nums">
                      {formatINR(prod.price)} / {prod.unit}
                    </span>
                    <button
                      onClick={() => onRequestPurchase(prod.id)}
                      className={`text-xs uppercase tracking-[0.14em] font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-all duration-300 ${
                        isCenter
                          ? 'text-[#0d0805] bg-[#dfc471] hover:bg-[#ecdda7] px-4 py-2 rounded-full shadow-md'
                          : 'text-[#ede4dc] hover:text-[#dfc471]'
                      }`}
                    >
                      <span>Request</span>
                      <ArrowRight className="w-3.5 h-3.5 transition-transform duration-300 group-hover:translate-x-1" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
