import { Crown, CheckCircle2, Leaf, Sparkles, PackageCheck, HeartHandshake } from 'lucide-react';
import ScrollReveal from './ScrollReveal';
import HollowGlowHeading from './HollowGlowHeading';

export default function WhyChooseUs() {
  const pillars = [
    {
      icon: Crown,
      title: 'Premium Quality',
      description: 'Only the topmost tier of kernel size, texture, and density is curated for our signature packs.'
    },
    {
      icon: CheckCircle2,
      title: 'Carefully Selected Products',
      description: 'Every batch undergoes multi-stage manual grading to remove broken pieces, dust, and immature kernels.'
    },
    {
      icon: Leaf,
      title: 'Freshness Guaranteed',
      description: 'Harvested in season, nitrogen-flushed, and stored in humidity-controlled artisanal cellars.'
    },
    {
      icon: Sparkles,
      title: 'Authentic Taste',
      description: 'No added artificial glazing, zero sulfur bleaching, and zero chemical preservatives. 100% natural flavor.'
    },
    {
      icon: PackageCheck,
      title: 'Quality Packaging',
      description: 'Food-grade multi-barrier canisters and airtight jars that seal in natural crunch, aroma, and essential oils.'
    },
    {
      icon: HeartHandshake,
      title: 'Customer Satisfaction',
      description: 'Direct concierge support, transparent request processing, and an unwavering commitment to your delight.'
    }
  ];

  return (
    <section id="why-us" className="relative py-24 sm:py-32 bg-[#0d0805] text-[#ede4dc] overflow-hidden">
      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Section Header */}
        <ScrollReveal>
          <div className="text-center max-w-4xl mx-auto mb-16 sm:mb-20">
            <div className="inline-flex items-center gap-2 text-[11px] font-mono font-medium tracking-[0.26em] uppercase text-[#dfc471] mb-4">
              <span>05 • The Gold Standard</span>
            </div>

            <h2 className="font-display text-3xl sm:text-5xl font-bold text-[#f9f6f2] tracking-wide leading-tight">
              <HollowGlowHeading framed text="Why Discerning Patrons Choose Seth And Sons DryFruits" />
            </h2>

            <p className="mt-5 sm:mt-6 text-base sm:text-xl font-serif text-[#ede4dc]/90 leading-relaxed max-w-2xl mx-auto">
              Our uncompromising attention to origin, harvest timing, and protective curing makes every single bite an unforgettable luxury.
            </p>
          </div>
        </ScrollReveal>

        {/* 6 Pillars Architectural Bento Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-7">
          {pillars.map((pillar, index) => {
            const Icon = pillar.icon;
            return (
              <ScrollReveal key={index} delay={(index % 3) * 0.1} distance={28}>
                <div className="rh-luxury-card rh-bracket-frame h-full group p-8 pb-10 rounded-2xl bg-[#150d09]/75 border border-[#38281d] hover:border-[#dfc471]/60 hover:shadow-xl">
                  {/* Hover Background Shift + Right-Bottom Kashmiri Saffron Pot Artwork */}
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-2xl overflow-hidden z-0"
                  >
                    <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-500 ease-out motion-reduce:transition-none bg-gradient-to-br from-[#FBF7EC] via-[#EFE7D4] to-[#DCE8DA] dark:from-[#1B2B20] dark:via-[#161F17] dark:to-[#111510]" />
                    <div className="absolute inset-0 opacity-0 group-hover:opacity-100 transition-opacity duration-500 ease-out motion-reduce:transition-none bg-[radial-gradient(circle_at_88%_88%,rgba(198,161,91,0.22)_0%,transparent_62%)] dark:bg-[radial-gradient(circle_at_88%_88%,rgba(223,196,113,0.16)_0%,transparent_62%)]" />
                    <img
                      src="/assets/saffron-bowl-cutout.png"
                      alt=""
                      loading="lazy"
                      decoding="async"
                      style={{
                        WebkitMaskImage:
                          'linear-gradient(135deg, rgba(0,0,0,0) 6%, rgba(0,0,0,0.45) 46%, rgba(0,0,0,0.92) 100%)',
                        maskImage:
                          'linear-gradient(135deg, rgba(0,0,0,0) 6%, rgba(0,0,0,0.45) 46%, rgba(0,0,0,0.92) 100%)',
                      }}
                      className="absolute -right-4 -bottom-4 w-32 sm:w-36 h-auto object-contain opacity-0 translate-x-2 translate-y-2 scale-95 group-hover:opacity-45 sm:group-hover:opacity-55 dark:group-hover:opacity-35 group-hover:translate-x-0 group-hover:translate-y-0 group-hover:scale-100 transition-all duration-500 ease-out motion-reduce:transition-none motion-reduce:transform-none drop-shadow-[0_10px_18px_rgba(62,40,18,0.18)] select-none"
                    />
                  </div>

                  <div className="relative z-10">
                    <div className="flex items-center justify-between mb-6">
                      <div className="w-12 h-12 rounded-xl bg-[#251a13] border border-[#38281d] flex items-center justify-center text-[#dfc471] group-hover:bg-[#dfc471] group-hover:text-[#0d0805] transition-colors duration-300">
                        <Icon className="w-6 h-6" />
                      </div>
                      <span className="font-mono text-xs tracking-[0.2em] text-[#dfc471]/70 group-hover:text-[#dfc471] transition-colors">
                        0{index + 1}
                      </span>
                    </div>

                    <h3 className="font-display text-lg sm:text-xl font-semibold text-[#f9f6f2] group-hover:text-[#dfc471] transition-colors tracking-wide">
                      {pillar.title}
                    </h3>

                    <p className="mt-3 text-sm sm:text-base font-serif text-[#ede4dc]/90 leading-relaxed">
                      {pillar.description}
                    </p>
                  </div>
                </div>
              </ScrollReveal>
            );
          })}
        </div>
      </div>
    </section>
  );
}
