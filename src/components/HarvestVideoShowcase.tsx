import { useState, useRef, useEffect, useMemo } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Sparkles, ArrowRight, CheckCircle2, Eye } from 'lucide-react';
import ScrollReveal from './ScrollReveal';
import HollowGlowHeading from './HollowGlowHeading';
import { PRODUCTS, CatalogProduct } from '../data/products';
import { useAuth } from '../context/AuthContext';

interface HarvestVideoShowcaseProps {
  onRequestPurchase: (productId: string) => void;
  onViewCatalog?: (productId?: string) => void;
}

export default function HarvestVideoShowcase({
  onRequestPurchase,
  onViewCatalog
}: HarvestVideoShowcaseProps) {
  const { products } = useAuth();
  const catalog = products && products.length > 0 ? products : PRODUCTS;
  // All products with active video show in this carousel for both guests and authenticated users
  const videoProducts = useMemo(() => {
    return catalog.filter(p => !!p.videoUrl && !!p.videoDetails);
  }, [catalog]);

  const [selectedIndex, setSelectedIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [isInView, setIsInView] = useState(false);

  const sectionRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const safeIndex = selectedIndex < videoProducts.length ? selectedIndex : 0;
  const currentProduct: CatalogProduct | undefined = videoProducts[safeIndex] || videoProducts[0];
  const videoDetails = currentProduct?.videoDetails;

  // IntersectionObserver to prevent downloading ~5MB video until user scrolls near
  useEffect(() => {
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setIsInView(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const [entry] = entries;
        if (entry.isIntersecting) {
          setIsInView(true);
          videoRef.current?.play().catch(() => { });
        } else {
          // Pause when offscreen to save battery and main-thread work
          if (videoRef.current && !videoRef.current.paused) {
            videoRef.current.pause();
          }
        }
      },
      { rootMargin: '250px' }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Handle video playback synchronization on product change or when scrolled into view
  useEffect(() => {
    if (!isInView) return;
    const video = videoRef.current;
    if (!video) return;

    video.muted = true;
    video.defaultMuted = true;
    video.currentTime = 0;
    video.playbackRate = 1.0;
    video.play().catch(() => { });
  }, [selectedIndex, isInView]);

  if (!currentProduct || !videoDetails) {
    return null;
  }

  // Track video progress bar
  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video || !video.duration) return;
    setProgress((video.currentTime / video.duration) * 100);
  };

  const posterImage = (currentProduct.image.startsWith('/assets/') && currentProduct.image.endsWith('.jpg'))
    ? currentProduct.image.replace('.jpg', '.webp')
    : currentProduct.image;

  return (
    <section
      id="harvest-reels"
      ref={sectionRef}
      className="relative w-full py-24 sm:py-32 bg-[#0d0805] text-[#ede4dc] overflow-hidden border-t border-[#38281d]/60"
    >
      {/* Subtle ambient golden gradient background highlights */}
      <div className="absolute top-1/4 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[400px] bg-[radial-gradient(ellipse_at_center,rgba(223,196,113,0.06)_0%,transparent_70%)] pointer-events-none" />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 relative z-10">
        {/* Section Header */}
        <ScrollReveal>
          <div className="text-center max-w-3xl mx-auto mb-12 sm:mb-16">
            <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#dfc471]/15 border border-[#dfc471]/40 backdrop-blur-sm mb-4 shadow-lg">
              <Sparkles className="w-3.5 h-3.5 text-[#dfc471] animate-pulse" />
              <span className="font-mono text-[10px] sm:text-xs font-semibold tracking-[0.24em] text-[#fae8b2] uppercase">
                03 • Artisanal Harvest in Motion • 1080p Cinema
              </span>
            </div>

            <h2 className="font-display text-3xl sm:text-5xl font-bold text-[#f9f6f2] tracking-wide leading-tight">
              <HollowGlowHeading
                framed
                text="Terroir & Craft:"
                subtitleLine="Witness The Purity."
                subtitleClassName="italic font-serif font-bold"
              />
            </h2>

            <p className="mt-5 sm:mt-6 text-base sm:text-xl font-serif text-[#d5c4b4]/90 leading-relaxed text-balance">
              Inspect the authentic hand-cracking, cold virgin oil extraction, and morning dew harvesting of our signature Jammu dry fruits. Zero chemicals, zero bleaching, pure mountain vitality.
            </p>
          </div>
        </ScrollReveal>

        {/* Master Cinema Viewport + Craft Detail Panel */}
        <ScrollReveal delay={0.18}>
          <div className="rh-bracket-frame grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch bg-[#140e0a]/90 border border-[#38281d] rounded-2xl p-5 sm:p-8 lg:p-10 shadow-[0_20px_50px_rgba(0,0,0,0.9)] backdrop-blur-md">
            {/* Left Column: 1080p Cinema Player */}
            <div className="lg:col-span-7 flex flex-col justify-between">
              <div className="relative aspect-video w-full rounded-xl overflow-hidden bg-[#0d0805] border border-[#dfc471]/35 shadow-2xl">
                <video
                  ref={videoRef}
                  key={currentProduct.videoUrl}
                  src={isInView ? currentProduct.videoUrl : undefined}
                  poster={posterImage}
                  preload="auto"
                  autoPlay={isInView}
                  muted
                  loop={videoProducts.length <= 1}
                  playsInline
                  onTimeUpdate={handleTimeUpdate}
                  onEnded={() => {
                    if (videoProducts.length > 1) {
                      setSelectedIndex(prev => (prev + 1) % videoProducts.length);
                    } else if (videoRef.current) {
                      videoRef.current.currentTime = 0;
                      videoRef.current.play().catch(() => { });
                    }
                  }}
                  className="w-full h-full object-cover transform brightness-[0.92] contrast-[1.04]"
                />

                {/* Subtle Cinematic Vignette */}
                <div className="absolute inset-0 rh-media-scrim pointer-events-none" />

                {/* Hairline Progress Scrubber Line */}
                <div className="absolute bottom-0 left-0 right-0 h-1 bg-[#251a13]/80">
                  <div
                    className="h-full bg-gradient-to-r from-[#b99225] via-[#dfc471] to-[#faeaad] transition-all duration-100"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>

              {/* Reel navigation & interactive selector pills below video */}
              <div className="mt-4 space-y-3">
                <div className="flex items-center justify-between text-xs text-[#d5c4b4]/75">
                  <span className="font-mono text-[11px]">Natural 1.0x Speed • Authentic Harvest Footage</span>
                  <span className="font-mono text-[#dfc471] font-medium tabular-nums">
                    0{safeIndex + 1} / 0{videoProducts.length} Signature Batches
                  </span>
                </div>

                {videoProducts.length > 1 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1" role="group" aria-label="Select harvest craft reel">
                    {videoProducts.map((vp, idx) => {
                      const active = idx === safeIndex;
                      return (
                        <button
                          key={vp.id}
                          type="button"
                          onClick={() => {
                            setProgress(0);
                            setSelectedIndex(idx);
                          }}
                          aria-pressed={active}
                          className={`px-3 py-1.5 rounded-full text-[11px] font-mono tracking-wider uppercase border transition-all duration-250 cursor-pointer ${
                            active
                              ? 'bg-[#dfc471] text-[#0d0805] border-[#dfc471] font-semibold shadow-sm'
                              : 'bg-[#1c120c] text-[#ede4dc]/80 border-[#38281d] hover:border-[#dfc471]/60'
                          }`}
                        >
                          0{idx + 1} {vp.name.split(' ')[0]}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Artisan Craft & Sensory Details with Animated Switch */}
            <div className="lg:col-span-5 flex flex-col justify-between space-y-6">
              <AnimatePresence mode="wait">
                <motion.div
                  key={currentProduct.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                >
                  {/* Product Eyebrow & Badges */}
                  <div className="flex flex-wrap items-center gap-2 mb-3">
                    <span className="font-mono text-[11px] tracking-[0.22em] text-[#dfc471] uppercase font-semibold">
                      {currentProduct.grade}
                    </span>
                    <span className="text-[#38281d]">·</span>
                    <span className="text-[11px] text-[#faebd0]/75 font-sans">
                      {currentProduct.origin}
                    </span>
                  </div>

                  {/* Product Title */}
                  <h3 className="font-display text-2xl sm:text-3xl font-semibold text-[#f9f6f2] tracking-wide leading-tight">
                    {currentProduct.name}{' '}
                    {currentProduct.hindiName && (
                      <span className="italic font-serif text-[#dfc471] text-xl sm:text-2xl font-normal">
                        ({currentProduct.hindiName})
                      </span>
                    )}
                  </h3>

                  {/* Action Title */}
                  <div className="mt-3 p-3 rounded-xl bg-[#1c120c]/85 border border-[#dfc471]/35">
                    <span className="text-xs sm:text-sm font-semibold text-[#fcedb3] block font-sans">
                      {videoDetails.actionTitle}
                    </span>
                  </div>

                  {/* Craft Process */}
                  <div className="mt-5 space-y-2">
                    <h4 className="font-mono text-[11px] tracking-[0.16em] uppercase text-[#d5c4b4]/65 font-semibold">
                      The Artisanal Craft
                    </h4>
                    <p className="text-sm font-serif text-[#ede4dc]/90 leading-relaxed">
                      {videoDetails.craftProcess}
                    </p>
                  </div>

                  {/* Sensory & Texture Notes */}
                  <div className="mt-5 space-y-2">
                    <h4 className="font-mono text-[11px] tracking-[0.16em] uppercase text-[#d5c4b4]/65 font-semibold">
                      Sensory &amp; Texture Notes
                    </h4>
                    <p className="text-sm sm:text-base text-[#faebd0]/85 font-serif leading-relaxed italic bg-[#0d0805]/45 p-3.5 rounded-xl border border-[#38281d]">
                      "{videoDetails.sensoryQuality}"
                    </p>
                  </div>

                  {/* Provenance Pillar Highlight */}
                  <div className="mt-4 flex items-start gap-2 text-xs text-[#dfc471]">
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-[#dfc471] mt-0.5" />
                    <span>{videoDetails.harvestPillar}</span>
                  </div>
                </motion.div>
              </AnimatePresence>

              {/* Action Buttons */}
              <div className="pt-6 border-t border-[#38281d] flex flex-col sm:flex-row items-center gap-3">
                <button
                  onClick={() => onRequestPurchase(currentProduct.id)}
                  className="w-full sm:flex-1 py-3.5 px-6 rounded-full text-xs font-bold tracking-wider uppercase bg-gradient-to-r from-[#dfc471] via-[#faeaad] to-[#c79d2b] text-[#1c120c] hover:brightness-110 shadow-xl shadow-[#dfc471]/25 hover:scale-[1.02] active:scale-[0.98] transition-all cursor-pointer flex items-center justify-center gap-2"
                >
                  <span>Request {currentProduct.name.split(' ')[0]} Order</span>
                  <ArrowRight className="w-4 h-4 text-[#1c120c]" />
                </button>

                {onViewCatalog && (
                  <button
                    onClick={() => onViewCatalog(currentProduct.id)}
                    className="w-full sm:w-auto py-3.5 px-5 rounded-full text-xs font-medium tracking-wider uppercase text-[#faebd0] bg-[#1c120c]/80 hover:bg-[#dfc471]/20 border border-[#dfc471]/50 hover:border-[#dfc471] transition-all cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap"
                  >
                    <Eye className="w-3.5 h-3.5 text-[#dfc471]" />
                    <span>View In Catalog</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </ScrollReveal>
      </div>
    </section>
  );
}
