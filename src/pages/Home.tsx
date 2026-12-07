import { useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { LifeBuoy, ArrowRight } from 'lucide-react';
import { motion, useScroll, useSpring } from 'motion/react';
import HeroVideo from '../components/HeroVideo';
import ParallaxSection from '../components/ParallaxSection';
import ProductShowcase from '../components/ProductShowcase';
import HarvestVideoShowcase from '../components/HarvestVideoShowcase';
import BrandStory from '../components/BrandStory';
import WhyChooseUs from '../components/WhyChooseUs';
import ClientTestimonials from '../components/ClientTestimonials';
import { useAuth } from '../context/AuthContext';

interface HomeProps {
  onNavigateToRequest: (productId?: string) => void;
  onNavigateToCatalog: () => void;
}

export default function Home({ onNavigateToRequest, onNavigateToCatalog }: HomeProps) {
  const { products, publicSettings, user } = useAuth();
  const featuredIds = publicSettings?.website?.featuredProductIds;

  const guestFeaturedIds = useMemo(
    () => ['kesar', 'anjeer-jammu', 'akhrot-best', 'kishmish-green', 'berry-cranberry', 'dates-ajwa'],
    []
  );

  const orderedProducts = useMemo(() => {
    const activeFeaturedIds = !user
      ? guestFeaturedIds
      : (featuredIds && featuredIds.length > 0 ? featuredIds : []);

    if (activeFeaturedIds.length === 0) return products;
    return [
      ...activeFeaturedIds
        .map(id => products.find(p => p.id === id))
        .filter((p): p is NonNullable<typeof p> => Boolean(p)),
      ...products.filter(p => !activeFeaturedIds.includes(p.id)),
    ];
  }, [products, featuredIds, user, guestFeaturedIds]);

  const activePromos = useMemo(() => {
    return (publicSettings?.website?.promotionalSections || []).filter(
      s => s.active && (s.title || s.subtitle)
    );
  }, [publicSettings?.website?.promotionalSections]);

  const { scrollYProgress } = useScroll();
  const scaleX = useSpring(scrollYProgress, {
    stiffness: 180,
    damping: 32,
    restDelta: 0.001,
  });

  const handleScrollToCollection = useCallback(() => {
    const el = document.getElementById('collection');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  }, []);

  return (
    <div className="w-full bg-[var(--rh-bg-primary)] text-[var(--rh-text-primary)] selection:bg-[var(--rh-accent-primary)] selection:text-[var(--rh-btn-text)]">
      {/* Hairline Reading Progress Bar (Respects prefers-reduced-motion via MotionConfig/CSS) */}
      <motion.div
        aria-hidden="true"
        style={{ scaleX }}
        className="fixed top-0 left-0 right-0 h-[2px] z-50 origin-left bg-[var(--rh-accent-primary)] pointer-events-none"
      />

      {/* 1. Hero Section */}
      <HeroVideo
        onExplore={handleScrollToCollection}
        onRequestOrder={(productId) => onNavigateToRequest(productId)}
      />

      {activePromos.length > 0 && (
        <section className="relative bg-[#150d09] border-y border-[#38281d] py-5 px-4 sm:px-6 lg:px-8">
          <div className="max-w-6xl mx-auto flex flex-col sm:flex-row items-center justify-center gap-5 sm:gap-10 text-center sm:text-left">
            {activePromos.slice(0, 2).map((promo, i) => (
              <div key={i} className="px-4 py-1">
                <div className="font-mono text-[11px] uppercase tracking-[0.22em] text-[#dfc471] font-semibold">
                  {promo.title}
                </div>
                {promo.subtitle && (
                  <p className="text-xs sm:text-sm font-serif text-[#d5c4b4]/90 mt-0.5">{promo.subtitle}</p>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 2. Parallax Depth Feature Showcase with GSAP: Top Selling Product */}
      <ParallaxSection
        onRequestPurchase={(productId) => onNavigateToRequest(productId)}
      />

      {/* 3. Product Collection with authentic photography and ScrollReveal */}
      <ProductShowcase
        products={orderedProducts}
        onRequestPurchase={(productId) => onNavigateToRequest(productId)}
        onViewCatalog={onNavigateToCatalog}
      />

      {/* 4. Artisanal Harvest Motion Reels: High-definition craft & texture cinema */}
      <HarvestVideoShowcase
        onRequestPurchase={(productId) => onNavigateToRequest(productId)}
        onViewCatalog={() => onNavigateToCatalog()}
      />

      {/* 5. Legal Ownership Declaration */}
      <BrandStory />

      {/* 6. Why Choose Us: 6 Core Pillars */}
      <WhyChooseUs />

      {/* 7. Client Testimonials: Authentic patron reviews with minimalist carousel */}
      <ClientTestimonials />

      {/* 8. Customer Service Desk Callout */}
      <section className="py-16 sm:py-20 px-4 sm:px-6 lg:px-8 border-t border-[var(--rh-border)] bg-[var(--rh-bg-secondary)]">
        <div className="rh-bracket-frame rh-luxury-card max-w-5xl mx-auto rounded-2xl bg-[#150d09] border border-[#dfc471]/35 p-8 sm:p-11 flex flex-col md:flex-row items-center justify-between gap-6 shadow-2xl">
          <div className="space-y-2.5 text-center md:text-left">
            <div className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.24em] text-[#dfc471] font-semibold">
              <LifeBuoy className="w-4 h-4" />
              <span>Jammu Patron Concierge</span>
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-semibold text-[#f9f6f2] tracking-wide">
              Need Help With an Order, Delivery, or Batch Quality?
            </h2>
            <p className="text-sm sm:text-base font-serif text-[#d5c4b4]/85 max-w-2xl leading-relaxed">
              Submit complaints, attach PDFs, photos, or supporting documents (up to 5 files, 5 MB each), track live resolution status, and receive direct concierge email updates.
            </p>
          </div>
          <Link
            to="/customer-service"
            className="group shrink-0 inline-flex items-center gap-2.5 px-7 py-4 rounded-full text-xs sm:text-sm font-bold tracking-wider uppercase bg-gradient-to-r from-[#b99225] via-[#dfc471] to-[#b99225] text-[#0d0805] hover:brightness-110 shadow-xl transition-all duration-300"
          >
            <LifeBuoy className="w-4 h-4" />
            <span>Customer Service</span>
            <ArrowRight className="w-4 h-4 transition-transform duration-300 group-hover:translate-x-1" />
          </Link>
        </div>
      </section>
    </div>
  );
}
