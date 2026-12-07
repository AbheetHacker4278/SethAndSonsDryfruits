import { Link } from 'react-router-dom';
import { ArrowRight, Sparkles } from 'lucide-react';
import { Product } from '../types/product';
import ProductCard from './ProductCard';
import ScrollReveal from './ScrollReveal';
import HollowGlowHeading from './HollowGlowHeading';

interface ProductShowcaseProps {
  products: Product[];
  onRequestPurchase: (productId: string) => void;
  onViewCatalog?: () => void;
}

export default function ProductShowcase({
  products,
  onRequestPurchase,
  onViewCatalog,
}: ProductShowcaseProps) {
  // Display only the first 6 signature products on the Home page
  const displayProducts = products.slice(0, 6);
  const remainingCount = Math.max(0, products.length - 6);

  return (
    <section id="collection" className="relative py-24 sm:py-32 bg-[#0d0805] text-[#ede4dc] overflow-hidden">
      {/* Decorative ambient backdrop */}
      <div
        aria-hidden="true"
        className="absolute top-1/4 left-1/2 -translate-x-1/2 w-[700px] h-[700px] rounded-full opacity-25 pointer-events-none"
        style={{
          background:
            'radial-gradient(circle, var(--rh-accent-secondary) 0%, transparent 68%)',
        }}
      />

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section Header with ScrollReveal */}
        <ScrollReveal>
          <div className="text-center max-w-3xl mx-auto mb-14 sm:mb-20 pb-8 border-b border-[#38281d]">
            <div className="inline-flex items-center gap-2.5 text-[11px] font-mono font-medium tracking-[0.25em] uppercase text-[#dfc471] mb-4">
              <span>02 • Reserve Harvests</span>
              <span aria-hidden="true">◆</span>
              <span>Seth And Sons DryFruits</span>
            </div>

            <h2 className="font-display text-3xl sm:text-5xl font-bold text-[#f9f6f2] tracking-wide leading-tight">
              <HollowGlowHeading framed text="Curated For The Discerning Palate." />
            </h2>

            <p className="mt-5 sm:mt-6 text-base sm:text-xl font-serif text-[#ede4dc]/90 leading-relaxed">
              Every harvest is sourced directly through our channels in Jammu &amp; Kashmir. Slow-cured in traditional earthen cellars, unadulterated, and packed fresh for true nutritional vitality.
            </p>

            {remainingCount > 0 && (
              <div className="mt-4 inline-flex items-center gap-2 px-3.5 py-1 rounded-full border border-[#38281d] bg-[#150d09]/60 font-mono text-[11px] tracking-[0.14em] text-[#dfc471] uppercase">
                <span>Signature Gallery</span>
                <span aria-hidden="true">•</span>
                <span className="text-[#ede4dc]/80">06 Featured Lots • {products.length}+ Full Catalog</span>
              </div>
            )}
          </div>
        </ScrollReveal>

        {/* 3-Column Luxury Product Grid with ScrollReveal Animations (Max 6 Products) */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8 sm:gap-9">
          {displayProducts.map((product, index) => (
            <ScrollReveal
              key={product.id}
              delay={(index % 3) * 0.12}
              direction="up"
              distance={40}
            >
              <ProductCard
                product={product}
                onRequestPurchase={onRequestPurchase}
                index={index}
              />
            </ScrollReveal>
          ))}
        </div>

        {/* Action Button for Full Catalog */}
        <ScrollReveal delay={0.15} className="mt-14 sm:mt-16 text-center">
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
            {onViewCatalog ? (
              <button
                type="button"
                onClick={onViewCatalog}
                className="group inline-flex items-center gap-3 px-8 sm:px-10 py-4 rounded-full text-xs sm:text-sm font-semibold uppercase tracking-widest bg-gradient-to-r from-[#b99225] via-[#dfc471] to-[#b99225] text-[#0d0805] hover:brightness-110 shadow-xl shadow-[#b99225]/20 active:scale-95 transition-all duration-300 cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-[#0d0805]" />
                <span>View Full Catalog</span>
                <ArrowRight className="w-4 h-4 transition-transform duration-300 group-hover:translate-x-1" />
              </button>
            ) : (
              <Link
                to="/catalog"
                className="group inline-flex items-center gap-3 px-8 sm:px-10 py-4 rounded-full text-xs sm:text-sm font-semibold uppercase tracking-widest bg-gradient-to-r from-[#b99225] via-[#dfc471] to-[#b99225] text-[#0d0805] hover:brightness-110 shadow-xl shadow-[#b99225]/20 active:scale-95 transition-all duration-300 cursor-pointer"
              >
                <Sparkles className="w-4 h-4 text-[#0d0805]" />
                <span>View Full Catalog</span>
                <ArrowRight className="w-4 h-4 transition-transform duration-300 group-hover:translate-x-1" />
              </Link>
            )}
          </div>
          {remainingCount > 0 && (
            <p className="mt-3 text-xs text-[#ede4dc]/80 font-sans tracking-wide">
              Showing 6 signature selections • Explore all {products.length}+ authentic Jammu harvests in the full catalog
            </p>
          )}
        </ScrollReveal>

        {/* Reassurance banner below collection with ScrollReveal */}
        <ScrollReveal delay={0.2} className="mt-16">
          <div className="rh-bracket-frame rh-luxury-card p-7 sm:p-9 rounded-2xl bg-[#150d09]/80 border border-[#dfc471]/35 flex flex-col md:flex-row items-center justify-between gap-6 shadow-xl">
            <div>
              <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-[#dfc471] mb-1.5">
                Bespoke Ceremonial Commission
              </div>
              <h4 className="font-display text-xl sm:text-2xl text-[#f9f6f2] tracking-wide">
                Looking for Bespoke Gifting or Corporate Hampers ?
              </h4>
              <p className="mt-1.5 text-sm sm:text-base font-serif text-[#ede4dc]/85">
                Custom velvet boxes, gold foiling, and customized assorted batches curated by Seth And Sons DryFruits.
              </p>
            </div>
            <button
              onClick={() => onRequestPurchase(displayProducts[0]?.id || 'kesar')}
              className="shrink-0 inline-flex items-center gap-2 px-6 py-3.5 rounded-full text-xs font-semibold uppercase tracking-[0.14em] bg-[#251a13] hover:bg-[#dfc471] text-[#ede4dc] hover:text-[#0d0805] border border-[#dfc471]/50 transition-all duration-300 cursor-pointer"
            >
              <span>Custom Order Inquiries</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
