import { useRef } from 'react';
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';

export interface PromotionalBannerItem {
  title: string;
  subtitle?: string;
  active: boolean;
}

interface ProvenanceParallaxBannerProps {
  promos: PromotionalBannerItem[];
}

export default function ProvenanceParallaxBanner({ promos }: ProvenanceParallaxBannerProps) {
  const sectionRef = useRef<HTMLElement>(null);
  const shouldReduceMotion = useReducedMotion();

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ['start end', 'end start'],
  });

  // Layered multi-speed parallax depth on overlapping brass saffron bowl vs. centered provenance text
  const artworkY = useTransform(scrollYProgress, [0, 1], shouldReduceMotion ? [0, 0] : [-18, 22]);
  const artworkScale = useTransform(scrollYProgress, [0, 0.5, 1], shouldReduceMotion ? [1, 1, 1] : [1.05, 1.01, 0.98]);
  const textY = useTransform(scrollYProgress, [0, 1], shouldReduceMotion ? [0, 0] : [8, -8]);
  const glowOpacity = useTransform(scrollYProgress, [0, 0.5, 1], [0.65, 1, 0.75]);

  if (!promos || promos.length === 0) {
    return null;
  }

  const primaryPromo = promos[0];
  const secondaryPromo = promos[1];

  return (
    <section
      ref={sectionRef}
      aria-label="Jammu and Kashmir Provenance"
      className="relative z-10 -mt-5 sm:-mt-7 pt-12 sm:pt-14 pb-9 sm:pb-11 px-4 sm:px-6 lg:px-8 bg-gradient-to-r from-[#EEF3EA] via-[#E4ECE0] to-[#ECF2E8] dark:bg-none dark:bg-[#142319] text-[#203B25] dark:text-[#F6EFE2] border-y border-[#CFDCCA] dark:border-[#C6A15B]/30 shadow-[inset_0_12px_28px_-18px_rgba(32,59,37,0.14)] dark:shadow-[inset_0_16px_32px_-16px_rgba(7,16,10,0.65)] transition-colors duration-300"
      style={{ overflowX: 'clip' }}
    >
      {/* Subtle Ambient Light-Sage / Champagne Crest Glow */}
      <motion.div
        aria-hidden="true"
        style={{ opacity: glowOpacity }}
        className="pointer-events-none absolute inset-0 overflow-hidden bg-[radial-gradient(ellipse_at_50%_48%,rgba(255,253,248,0.72)_0%,transparent_64%)] dark:bg-[radial-gradient(ellipse_at_50%_48%,rgba(223,196,113,0.12)_0%,transparent_62%)]"
      />

      {/* Overlapping Transparent Brass Saffron Bowl & Crocus Blooms rising above top edge with parallax depth */}
      <motion.div
        aria-hidden="true"
        style={{ y: artworkY, scale: artworkScale }}
        className="pointer-events-none hidden sm:block absolute right-3 md:right-6 lg:right-10 -top-20 sm:-top-24 lg:-top-28 z-30 w-[165px] sm:w-[205px] lg:w-[245px] will-change-transform drop-shadow-[0_14px_22px_rgba(32,59,37,0.22)] dark:drop-shadow-[0_20px_28px_rgba(6,16,10,0.52)]"
      >
        <img
          src="/assets/saffron-bowl-cutout.png"
          alt="Hammered brass bowl brimming with Kashmiri Mongra saffron threads and crocus blooms"
          decoding="async"
          loading="lazy"
          className="w-full h-auto block select-none"
        />
      </motion.div>

      {/* Subtle Mobile Provenance Artwork Blend */}
      <div
        aria-hidden="true"
        className="pointer-events-none sm:hidden absolute inset-0 overflow-hidden"
      >
        <div
          className="w-full h-full opacity-18 dark:opacity-25 bg-cover bg-right"
          style={{ backgroundImage: "url('/assets/provenance-emerald-saffron.jpg')" }}
        />
        <div
          className="absolute inset-0 bg-gradient-to-r from-[#EEF3EA]/96 via-[#E4ECE0]/88 to-[#ECF2E8]/75 dark:from-[#122619]/95 dark:via-[#122619]/82 dark:to-[#122619]/68"
        />
      </div>

      {/* Centered Parallax Provenance Typography */}
      <motion.div
        style={{ y: textY }}
        className="relative z-20 max-w-4xl mx-auto text-center space-y-2.5 sm:px-28 md:px-36 lg:px-24 will-change-transform"
      >
        <p className="font-mono text-[11px] sm:text-xs font-semibold uppercase tracking-[0.25em] text-[#7D5A1C] dark:text-[#DFC471]">
          {primaryPromo.title}
        </p>

        {/* Fine Gold Rule with Centered Diamond Ornament */}
        <div className="flex items-center justify-center gap-3 max-w-xs sm:max-w-sm mx-auto" aria-hidden="true">
          <span className="h-px flex-1 bg-gradient-to-r from-transparent to-[#9E7B34]/60 dark:to-[#DFC471]/70" />
          <span className="text-[10px] text-[#8C6422] dark:text-[#DFC471] leading-none">&#10022;</span>
          <span className="h-px flex-1 bg-gradient-to-l from-transparent to-[#9E7B34]/60 dark:to-[#DFC471]/70" />
        </div>

        {primaryPromo.subtitle && (
          <p className="font-serif text-lg sm:text-xl md:text-[1.35rem] font-medium tracking-wide text-[#203B25] dark:text-[#F7F1E5] leading-relaxed">
            {primaryPromo.subtitle}
          </p>
        )}

        {secondaryPromo && (secondaryPromo.title || secondaryPromo.subtitle) && (
          <div className="pt-2 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-[#7D5A1C] dark:text-[#DFC471]/90">
            {secondaryPromo.title && (
              <span className="font-mono uppercase tracking-[0.18em] text-[10px] font-semibold">
                {secondaryPromo.title}
              </span>
            )}
            {secondaryPromo.subtitle && (
              <span className="font-serif italic text-[#364F39] dark:text-[#E7DECE]/90">
                {secondaryPromo.subtitle}
              </span>
            )}
          </div>
        )}
      </motion.div>
    </section>
  );
}
