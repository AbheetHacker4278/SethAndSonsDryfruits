import { Link, useNavigate } from 'react-router-dom';
import { MessageCircle, Mail, Phone, MapPin, Instagram, Facebook, ShieldCheck } from 'lucide-react';
import { BRAND_CONFIG } from '../data/products';
import { useAuth } from '../context/AuthContext';
import AnimatedLogo from './AnimatedLogo';
import { OPEN_ANALYTICS_PREFS_EVENT } from '../services/analytics/clarity';

export default function Footer() {
  const currentYear = new Date().getFullYear();
  const navigate = useNavigate();
  const { products, publicSettings } = useAuth();
  const web = publicSettings?.website;
  const brandName = web?.brandName || BRAND_CONFIG.name;
  const footerAbout =
    web?.footerAbout ||
    'Dedicated to sourcing authentic mountain dry fruits and rare Kashmiri Mongra saffron directly from Jammu & Kashmir orchards. Cured in traditional cellars for royal nutritional purity.';
  const whatsappNumber = web?.socialLinks?.whatsapp || BRAND_CONFIG.whatsappBusinessNumber;
  const dispatchLocation = web?.dispatchLocation || BRAND_CONFIG.dispatchLocation;
  const contactPhone = web?.contactPhone || BRAND_CONFIG.displayPhone;
  const contactEmail = web?.contactEmail || BRAND_CONFIG.supportEmail;
  const instagramUrl = (web?.socialLinks?.instagram || '').trim();
  const facebookUrl = (web?.socialLinks?.facebook || '').trim();

  const smoothScrollTop = () => {
    if (typeof window === 'undefined') return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.requestAnimationFrame(() => {
      if (window.scrollY > 0) {
        window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
      }
    });
  };

  return (
    <footer className="relative bg-[#FAF6EE] dark:bg-[#0B0604] text-[#d5c4b4] border-t border-[#38281d] pt-14 sm:pt-16 pb-10 overflow-hidden">
      {/* Full-Width Kashmiri Himalayan Mountain Landscape Backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-0 overflow-hidden select-none"
      >
        <img
          src="/assets/auth-kashmir-mountains.jpg"
          alt=""
          loading="lazy"
          decoding="async"
          className="w-full h-full object-cover object-[center_36%] opacity-95 dark:opacity-50 contrast-[1.03] saturate-[1.04] dark:brightness-[0.7] transition-opacity duration-500"
        />
        {/* Top seam feather + gentle Light Mode contrast veil preserving full mountain clarity */}
        <div
          className="absolute inset-0 dark:hidden"
          style={{
            background:
              'linear-gradient(180deg, rgba(250, 248, 243, 0.84) 0%, rgba(250, 248, 243, 0.28) 26%, rgba(250, 248, 243, 0.20) 74%, rgba(250, 248, 243, 0.46) 100%)',
          }}
        />
        <div
          className="hidden dark:block absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(13, 8, 5, 0.86) 0%, rgba(13, 8, 5, 0.36) 34%, rgba(13, 8, 5, 0.62) 100%)',
          }}
        />
      </div>

      <div className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 z-10 w-48 h-px bg-gradient-to-r from-transparent via-[#dfc471] to-transparent" />

      <div className="relative z-10 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 [text-shadow:0_1px_10px_rgba(255,253,248,0.95)] dark:[text-shadow:0_1px_10px_rgba(8,4,2,0.92)]">
        {/* Transparent Pavilion Container letting the crisp mountains shine right behind the columns */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-8 lg:gap-10 rounded-3xl bg-[#FFFDF8]/15 dark:bg-[#140C08]/24 border border-[#C6A15B]/30 dark:border-[#dfc471]/25 px-6 py-8 sm:px-9 sm:py-10">
          <div className="lg:col-span-4">
            <Link to="/" onClick={smoothScrollTop}>
              <AnimatedLogo size="lg" showSubtitle={true} />
            </Link>

            <p className="mt-5 text-sm font-medium text-[#2A1D12] dark:text-[#ede4dc]/92 leading-relaxed font-sans pr-4">
              {footerAbout}
            </p>

            <div className="mt-6">
              <a
                href={`https://wa.me/${whatsappNumber.replace(/[^0-9]/g, '')}?text=${encodeURIComponent(`Hello ${brandName}, I have an inquiry regarding your dry fruits sourced from Jammu.`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full text-xs font-semibold bg-[#251a13] hover:bg-[#dfc471] text-[#ede4dc] hover:text-[#0d0805] border border-[#dfc471]/30 transition-colors"
              >
                <MessageCircle className="w-4 h-4 text-emerald-400" />
                <span>Chat on WhatsApp</span>
              </a>
            </div>
          </div>

          <div className="lg:col-span-2">
            <h4 className="font-serif text-base text-[#f9f6f2] font-semibold tracking-wide uppercase mb-4 text-[13px]">
              Explore
            </h4>
            <ul className="space-y-2.5 text-sm font-medium text-[#2A1D12] dark:text-[#ede4dc]/90">
              <li><Link to="/" onClick={smoothScrollTop} className="hover:text-[#dfc471] transition-colors">Home</Link></li>
              <li>
                <Link
                  to="/catalog"
                  onClick={smoothScrollTop}
                  className="hover:text-[#dfc471] transition-colors"
                >
                  Catalog
                </Link>
              </li>
              <li><Link to="/orders" onClick={smoothScrollTop} className="hover:text-[#dfc471] transition-colors">Orders &amp; Tracking</Link></li>
              <li>
                <Link
                  to="/account"
                  onClick={smoothScrollTop}
                  className="hover:text-[#dfc471] transition-colors"
                >
                  My Account
                </Link>
              </li>
              <li><Link to="/login" onClick={smoothScrollTop} className="hover:text-[#dfc471] transition-colors">Patron Sign In</Link></li>
              <li><Link to="/register" onClick={smoothScrollTop} className="hover:text-[#dfc471] transition-colors">Create Account</Link></li>
              <li>
                <Link to="/custom-order" onClick={smoothScrollTop} className="text-[#dfc471] font-medium hover:underline">
                  Custom Demand &amp; Gifting
                </Link>
              </li>
              <li>
                <Link
                  to="/legal-ownership"
                  onClick={smoothScrollTop}
                  className="hover:text-[#dfc471] transition-colors"
                >
                  Ownership &amp; Legal Declaration
                </Link>
              </li>
              <li>
                <Link to="/customer-service" onClick={smoothScrollTop} className="hover:text-[#dfc471] transition-colors">
                  Customer Service
                </Link>
              </li>
            </ul>
          </div>

          <div className="lg:col-span-3">
            <h4 className="font-serif text-base text-[#f9f6f2] font-semibold tracking-wide uppercase mb-4 text-[13px]">
              Signature Harvests
            </h4>
            <ul className="space-y-2.5 text-sm font-medium text-[#2A1D12] dark:text-[#ede4dc]/90">
              {products.slice(0, 6).map(product => (
                <li key={product.id}>
                  <button
                    type="button"
                    onClick={() => {
                      navigate(`/catalog?product=${encodeURIComponent(product.id)}`);
                      smoothScrollTop();
                    }}
                    className="hover:text-[#dfc471] transition-colors cursor-pointer text-left flex items-center justify-between w-full pr-4"
                  >
                    <span>{product.name}</span>
                    <span className="text-xs text-[#745218] dark:text-[#dfc471] font-bold font-sans tabular-nums">
                      ₹{product.price}/{product.weightLabel || (product.unit === 'gram' ? 'g' : product.unit === 'ml' ? '100ml' : product.unit === 'piece' ? 'piece' : 'kg')}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="lg:col-span-3">
            <h4 className="font-serif text-base text-[#f9f6f2] font-semibold tracking-wide uppercase mb-4 text-[13px]">
              Concierge
            </h4>
            <div className="space-y-3 text-sm font-medium text-[#2A1D12] dark:text-[#ede4dc]/92">
              <div className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-[#dfc471] shrink-0 mt-0.5" />
                <span>{dispatchLocation}</span>
              </div>
              <div className="flex items-center gap-2.5">
                <Phone className="w-4 h-4 text-[#dfc471] shrink-0" />
                <span>{contactPhone}</span>
              </div>
              <div className="flex items-center gap-2.5">
                <Mail className="w-4 h-4 text-[#dfc471] shrink-0" />
                <span>{contactEmail}</span>
              </div>
              <div className="flex items-center gap-2.5 text-xs text-[#d5c4b4]/60 pt-2">
                <ShieldCheck className="w-4 h-4 text-[#dfc471] shrink-0" />
                {/* <span>100% Genuine Jammu &amp; Kashmir Origin</span> */}
              </div>
            </div>

            {(instagramUrl || facebookUrl) && (
              <div className="mt-5 flex items-center gap-3">
                {instagramUrl && (
                  <a
                    href={instagramUrl}
                    target={instagramUrl.startsWith('http') ? '_blank' : undefined}
                    rel={instagramUrl.startsWith('http') ? 'noopener noreferrer' : undefined}
                    aria-label="Visit Seth And Sons on Instagram"
                    className="w-11 h-11 rounded-full bg-[#1c120c] border border-[#38281d] flex items-center justify-center text-[#d5c4b4] hover:text-[#dfc471] hover:border-[#dfc471] transition-colors"
                  >
                    <Instagram className="w-4 h-4" />
                  </a>
                )}
                {facebookUrl && (
                  <a
                    href={facebookUrl}
                    target={facebookUrl.startsWith('http') ? '_blank' : undefined}
                    rel={facebookUrl.startsWith('http') ? 'noopener noreferrer' : undefined}
                    aria-label="Visit Seth And Sons on Facebook"
                    className="w-11 h-11 rounded-full bg-[#1c120c] border border-[#38281d] flex items-center justify-center text-[#d5c4b4] hover:text-[#dfc471] hover:border-[#dfc471] transition-colors"
                  >
                    <Facebook className="w-4 h-4" />
                  </a>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="mt-6 rounded-2xl bg-[#FFFDF8]/22 dark:bg-[#140C08]/28 border border-[#C6A15B]/28 dark:border-[#38281d]/75 px-5 py-3.5 flex flex-col sm:flex-row items-center justify-between gap-3 sm:gap-4 text-xs font-semibold text-[#1E140B] dark:text-[#ede4dc]/90">
          <p>© {currentYear} {brandName}. All rights reserved.</p>
          <div className="flex flex-wrap items-center justify-center gap-4 sm:gap-6">
            <span>Pure Mountain Harvest</span>
            <span>·</span>
            <span>Earthen Shade Cured</span>
            <span>·</span>
            <Link
              to="/legal-ownership"
              onClick={smoothScrollTop}
              className="hover:text-[#dfc471] transition-colors underline-offset-4 hover:underline"
            >
              Legal Ownership
            </Link>
            <span>·</span>
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent(OPEN_ANALYTICS_PREFS_EVENT))}
              className="hover:text-[#dfc471] transition-colors cursor-pointer underline-offset-4 hover:underline"
            >
              Analytics Preferences
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
}
