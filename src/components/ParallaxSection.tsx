import { useEffect, useRef, useMemo } from 'react';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { Sparkles, ArrowRight } from 'lucide-react';
import HollowGlowHeading from './HollowGlowHeading';
import { PRODUCTS, GUEST_HIDDEN_PRODUCT_IDS } from '../data/products';
import { useAuth } from '../context/AuthContext';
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

  const { products, user } = useAuth();

  const featured = useMemo(() => {
    const catalog = products && products.length > 0 ? products : PRODUCTS;
    const published = catalog.filter(p => !p.status || p.status === 'published');
    const sorted = [...published].sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0));

    // 1st Product: Walnut with highest selling price
    const highestWalnut =
      [...published]
        .filter(p => {
          const n = (p.name || '').toLowerCase();
          const c = (p.category || '').toLowerCase();
          const id = (p.id || '').toLowerCase();
          return (
            (n.includes('walnut') || n.includes('akhrot') || c.includes('walnut') || id.includes('akhrot') || id.includes('walnut')) &&
            !n.includes('cracker') &&
            !n.includes('oil')
          );
        })
        .sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0))[0] ||
      catalog.find(p => p.id === 'akhrot-7star-kernels') ||
      sorted[1] ||
      sorted[0];

    // 3rd Product: Cashew with highest selling price
    const highestCashew =
      [...published]
        .filter(p => {
          const n = (p.name || '').toLowerCase();
          const c = (p.category || '').toLowerCase();
          const id = (p.id || '').toLowerCase();
          return (
            n.includes('cashew') || n.includes('kaju') || c.includes('cashew') || id.includes('kaju') || id.includes('cashew')
          );
        })
        .sort((a, b) => (Number(b.price) || 0) - (Number(a.price) || 0))[0] ||
      catalog.find(p => p.id === 'kaju-super-jumbo') ||
      sorted[2] ||
      sorted[0];

    // Center Product: Overall highest selling price product from catalog (distinct from walnut and cashew)
    const centerProduct = sorted.find(p => p.id !== highestWalnut?.id && p.id !== highestCashew?.id) || sorted[0];

    // Order: 1st = Walnut, 2nd (Center) = Top Selling Product, 3rd = Cashew
    const list = [highestWalnut, centerProduct, highestCashew].filter(Boolean);
    if (list.length >= 3) return list;
    return sorted.slice(0, 3);
  }, [products]);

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

        {/* 3 Floating Parallax Cards with staggered architectural museum depth */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 sm:gap-10 pt-4 pb-8 sm:pt-8 sm:pb-12">
          {featured.map((prod, cardIdx) => {
            const cardRef = cardIdx === 0 ? card1Ref : cardIdx === 1 ? card2Ref : card3Ref;
            const isCenter = cardIdx === 1;
            const lotNumber = `0${cardIdx + 1}`;
            const imgUrl =
              prod.image.startsWith('/assets/') && prod.image.endsWith('.jpg')
                ? prod.image.replace('.jpg', '.webp')
                : prod.image;

            return (
              <div
                key={prod.id}
                ref={cardRef}
                className={`rh-luxury-card rh-bracket-frame relative rounded-xl overflow-hidden shadow-2xl group will-change-transform ${
                  isCenter
                    ? 'bg-[#1c120c] border border-[#dfc471]/60 md:-translate-y-6'
                    : 'bg-[#150d09]/90 border border-[#38281d] hover:border-[#dfc471]/45'
                }`}
              >
                <div className="absolute top-3.5 left-3.5 z-10 px-2.5 py-0.5 bg-[#0d0805]/80 border border-[#dfc471]/35 text-[10px] font-mono tracking-[0.18em] text-[#dfc471] uppercase backdrop-blur-xs">
                  Lot {lotNumber}
                </div>

                {isCenter && (
                  <div className="absolute top-3.5 right-3.5 z-10 px-3 py-1 rounded-full bg-[#dfc471] text-[#0d0805] text-[10px] font-mono font-bold uppercase tracking-wider shadow-md">
                    Rare Reserve
                  </div>
                )}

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
