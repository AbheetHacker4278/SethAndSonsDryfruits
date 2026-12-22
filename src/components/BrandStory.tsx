import { ShieldCheck, Scale, FileText, CheckCircle2, Lock } from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import ScrollReveal from './ScrollReveal';
import HollowGlowHeading from './HollowGlowHeading';

export default function BrandStory() {
  const prefersReducedMotion = useReducedMotion();

  const owners = [
    { id: 1, name: 'Asulesh Prasad Seth', role: 'Owner & Managing Partner' },
    { id: 2, name: 'ANJANA ASULESH SETH', role: 'Owner & Managing Partner' },
    { id: 3, name: 'Arihant Seth', role: 'Owner & Managing Partner' },
    { id: 4, name: 'Abheet Seth', role: 'Owner & Managing Partner' },
  ];

  return (
    <section
      id="story"
      className="relative py-20 sm:py-28 bg-[#150d09] text-[#ede4dc] overflow-hidden border-y border-[#38281d]/70"
    >
      {/* Subtle radial spotlight behind the governance header */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(223,196,113,0.06)_0%,transparent_65%)] pointer-events-none"
      />

      <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Full-Width Section Header Row so both cards below align edge-to-edge */}
        <ScrollReveal distance={18} duration={0.55}>
          <div className="text-center max-w-3xl mx-auto pb-8 mb-10 border-b border-[#38281d]">
            <div className="inline-flex items-center gap-2 text-[11px] font-mono font-medium tracking-[0.26em] uppercase text-[#dfc471] mb-3.5">
              <Scale className="w-3.5 h-3.5 text-[#dfc471]" />
              <span>04 • Official Business &amp; Governance Notice</span>
            </div>

            <h2 className="font-display text-3xl sm:text-4xl lg:text-[44px] font-bold text-[#f9f6f2] tracking-wide leading-[1.15]">
              <HollowGlowHeading framed text="Legal Ownership Declaration" />
            </h2>

            <div className="mt-4 inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.18em] text-[#dfc471]/85">
              <Lock className="w-3.5 h-3.5" />
              <span>Exclusive Charter • Est. Jammu Mandi</span>
            </div>
          </div>
        </ScrollReveal>

        {/* Balanced Equal-Height Architectural Two-Card Charter */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-8 items-stretch">
          {/* Left Charter Card (8 cols) */}
          <ScrollReveal delay={0.05} distance={20} duration={0.55} className="lg:col-span-8 flex">
            <div className="rh-bracket-frame rh-luxury-card relative w-full rounded-xl bg-[#1c120c] border border-[#38281d] p-6 sm:p-9 flex flex-col justify-between shadow-xl">
              {/* Crown Gold Shimmer Line */}
              <div aria-hidden="true" className="rh-gold-rule-shimmer absolute top-0 inset-x-0 h-[2px] opacity-80" />

              <div className="space-y-6">
                <p className="text-base sm:text-xl font-serif text-[#ede4dc] leading-relaxed">
                  This website and the business operated under the name{' '}
                  <strong className="font-semibold text-[#f9f6f2]">Seth And Sons DryFruits</strong> are
                  exclusively owned and managed by the following individuals:
                </p>

                {/* Minimal Staggered Architectural Ledger for the 4 Owners */}
                <ul className="divide-y divide-[#38281d] border-y border-[#38281d]">
                  {owners.map((owner, idx) => (
                    <motion.li
                      key={owner.id}
                      initial={prefersReducedMotion ? false : { opacity: 0, x: -8 }}
                      whileInView={{ opacity: 1, x: 0 }}
                      viewport={{ once: true, margin: '-30px' }}
                      transition={{
                        duration: 0.42,
                        delay: prefersReducedMotion ? 0 : idx * 0.06,
                        ease: [0.22, 1, 0.36, 1],
                      }}
                      className="group py-3.5 px-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 hover:bg-[#150d09]/45 transition-colors duration-250"
                    >
                      <div className="flex items-center gap-4">
                        <span className="font-mono text-xs text-[#dfc471] tabular-nums transition-transform duration-300 group-hover:translate-x-0.5">
                          0{owner.id}
                        </span>
                        <span className="font-display text-base sm:text-lg text-[#f9f6f2] font-semibold tracking-wide group-hover:text-[#dfc471] transition-colors">
                          {owner.name}
                        </span>
                      </div>
                      <span className="font-mono text-[11px] text-[#dfc471]/85 uppercase tracking-wider sm:text-right pl-8 sm:pl-0">
                        {owner.role}
                      </span>
                    </motion.li>
                  ))}
                </ul>

                {/* Exclusion & Authorization Clause */}
                <div className="text-sm sm:text-[15px] text-[#d5c4b4] leading-relaxed font-sans space-y-3">
                  <p>
                    No other individual, whether belonging to the Seth family or otherwise, is an owner, partner, stakeholder, or authorized participant in this business unless formally authorized in writing by the above-mentioned owners.
                  </p>
                  <p>
                    All business rights, operations, branding, website content, and associated assets are reserved exclusively to the above-mentioned owners.
                  </p>
                </div>
              </div>

              {/* Copyright Seal */}
              <div className="mt-6 pt-4 border-t border-[#38281d] flex items-center justify-between flex-wrap gap-2 text-xs sm:text-sm font-semibold text-[#dfc471]">
                <span>&copy; 2026 Seth And Sons DryFruits. All Rights Reserved.</span>
                <span className="inline-flex items-center gap-1.5 text-[11px] text-[#d5c4b4]/80 font-normal">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Legally Binding Declaration</span>
                </span>
              </div>
            </div>
          </ScrollReveal>

          {/* Right Governance Seal & Entity Registry Plaque (4 cols, aligned equal height) */}
          <ScrollReveal delay={0.14} distance={20} duration={0.55} className="lg:col-span-4 flex">
            <div className="rh-bracket-frame rh-luxury-card relative w-full rounded-xl border border-[#dfc471]/40 bg-[#1c120c] shadow-xl p-6 sm:p-8 flex flex-col justify-between">
              {/* Crown Gold Shimmer Line */}
              <div aria-hidden="true" className="rh-gold-rule-shimmer absolute top-0 inset-x-0 h-[2px] opacity-80" />

              <div className="space-y-5">
                <div className="flex items-center justify-between border-b border-[#38281d] pb-4">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="w-5 h-5 text-[#dfc471]" />
                    <span className="font-mono text-[11px] tracking-[0.2em] uppercase text-[#dfc471] font-semibold">
                      Proprietary Notice
                    </span>
                  </div>
                  <Lock className="w-4 h-4 text-[#dfc471]/70" />
                </div>

                {/* Minimal Heritage Crest Seal Accent */}
                <div className="flex items-center gap-3.5">
                  <div className="relative w-11 h-11 rounded-full border border-[#dfc471]/45 flex items-center justify-center shrink-0">
                    <ShieldCheck className="w-5 h-5 text-[#dfc471]" />
                    <span
                      aria-hidden="true"
                      className="absolute inset-1 rounded-full border border-dashed border-[#dfc471]/35 rh-vault-ring-spin"
                    />
                  </div>
                  <h3 className="font-display text-base sm:text-lg text-[#f9f6f2] font-semibold leading-snug">
                    Official Entity &amp; Trade Registration
                  </h3>
                </div>

                <p className="font-serif text-sm sm:text-base text-[#d5c4b4]/90 leading-relaxed">
                  Operating under the historic Seth enterprise lineage with exclusive direct governance by the four declared partners.
                </p>

                <div className="p-4 rounded-lg bg-[#150d09] border border-[#38281d] space-y-3 text-xs">
                  <div className="flex justify-between items-center gap-2">
                    <span className="text-[#d5c4b4]/75">Business Domain</span>
                    <span className="text-[#f9f6f2] font-mono font-medium text-right">
                      Seth And Sons DryFruits
                    </span>
                  </div>
                  <div className="flex justify-between items-center gap-2 pt-2.5 border-t border-[#38281d]/70">
                    <span className="text-[#d5c4b4]/75">Governance</span>
                    <span className="text-[#dfc471] font-semibold text-right">
                      Exclusively 4 Declared Owners
                    </span>
                  </div>
                  <div className="flex justify-between items-center gap-2 pt-2.5 border-t border-[#38281d]/70">
                    <span className="text-[#d5c4b4]/75">Effective Year</span>
                    <span className="text-[#f9f6f2] font-mono text-right">2026</span>
                  </div>
                </div>
              </div>

              <div className="mt-6 pt-4 border-t border-[#38281d] flex items-center justify-center gap-2 text-[11px] font-mono font-medium text-[#d5c4b4]/80">
                <FileText className="w-3.5 h-3.5 text-[#dfc471]" />
                <span>Public Record &bull; Legal Compliance</span>
              </div>
            </div>
          </ScrollReveal>
        </div>
      </div>
    </section>
  );
}
