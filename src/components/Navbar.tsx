import { useState, useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ShoppingBag,
  User,
  Clock,
  LogOut,
  ChevronDown,
  Home,
  LayoutGrid,
  Gift,
  ShieldCheck,
  Package,
  Headphones,
  ExternalLink,
} from 'lucide-react';
import { DEFAULT_NAVBAR_ITEMS, type NavbarIconKey, type NavbarItemConfig } from '../../shared/navbarDefaults';
import { useAuth } from '../context/AuthContext';
import ThemeToggle from './ThemeToggle';

export type NavPage = 'home' | 'catalog' | 'custom-order' | 'orders' | 'login' | 'account';

interface NavbarProps {
  selectedCount: number;
  onOpenCart?: () => void;
}

function renderMobileNavIcon(icon?: NavbarIconKey) {
  switch (icon) {
    case 'home':
      return <Home className="w-5 h-5 text-[#dfc471] shrink-0" strokeWidth={1.6} />;
    case 'catalog':
      return <LayoutGrid className="w-5 h-5 text-[#dfc471] shrink-0" strokeWidth={1.6} />;
    case 'gift':
      return <Gift className="w-5 h-5 text-[#dfc471] shrink-0" strokeWidth={1.6} />;
    case 'shield':
      return <ShieldCheck className="w-5 h-5 text-[#dfc471] shrink-0" strokeWidth={1.6} />;
    case 'clock':
      return <Package className="w-5 h-5 text-[#dfc471] shrink-0" strokeWidth={1.6} />;
    case 'headphones':
      return <Headphones className="w-5 h-5 text-[#dfc471] shrink-0" strokeWidth={1.6} />;
    default:
      return <ExternalLink className="w-5 h-5 text-[#dfc471] shrink-0" strokeWidth={1.6} />;
  }
}

export default function Navbar({ selectedCount, onOpenCart }: NavbarProps) {
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout, publicSettings } = useAuth();
  const rawNavItems: NavbarItemConfig[] =
    publicSettings?.website?.navbarItems !== undefined
      ? publicSettings.website.navbarItems
      : DEFAULT_NAVBAR_ITEMS;
  const visibleNavItems = rawNavItems.filter(item => item.visible !== false);

  useEffect(() => {
    const handleScroll = () => setIsScrolled(window.scrollY > 40);
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Close profile dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setIsProfileMenuOpen(false);
      }
    };
    if (isProfileMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isProfileMenuOpen]);

  // Close menus on route change
  useEffect(() => {
    setIsProfileMenuOpen(false);
    setIsMobileMenuOpen(false);
  }, [location.pathname]);

  const handleLogout = async () => {
    setIsProfileMenuOpen(false);
    setIsMobileMenuOpen(false);
    try {
      await logout();
    } finally {
      navigate('/login');
    }
  };

  const isHome = location.pathname === '/';

  const handleStoryClick = () => {
    setIsMobileMenuOpen(false);
    if (!isHome) {
      navigate('/');
      setTimeout(() => {
        document.getElementById('story')?.scrollIntoView({ behavior: 'smooth' });
      }, 120);
    } else {
      document.getElementById('story')?.scrollIntoView({ behavior: 'smooth' });
    }
  };

  return (
    <header
      className={`fixed top-0 left-0 right-0 z-50 transition-all duration-300 ${isScrolled || !isHome
          ? 'bg-[var(--rh-bg-primary)]/96 backdrop-blur-md border-b border-[var(--rh-border)] py-2.5 sm:py-3 shadow-lg'
          : 'bg-[var(--rh-bg-primary)]/90 backdrop-blur-md border-b border-[var(--rh-border)] py-3 sm:py-3.5 shadow-sm'
        }`}
    >
      <div className="absolute bottom-0 left-0 right-0 h-[1px] bg-gradient-to-r from-transparent via-[#dfc471]/35 to-transparent pointer-events-none" />

      <div className="max-w-7xl mx-auto px-2.5 sm:px-6 lg:px-8 flex items-center justify-between gap-1.5 sm:gap-2 lg:gap-4 xl:gap-6">
        {/* Brand / Logo with Botanical Lotus Crest */}
        <Link
          to="/"
          onClick={() => {
            setIsMobileMenuOpen(false);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          aria-label="Seth And Sons Dryfruits Homepage"
          className="flex items-center gap-2 group min-w-0 shrink"
        >
          <div className="flex flex-col items-center justify-center text-center min-w-0">
            {/* Royal Lotus Emblem */}
            <svg
              className="w-6 h-4 sm:w-7 sm:h-5 text-[#dfc471] drop-shadow-[0_1px_4px_rgba(223,196,113,0.35)]"
              viewBox="0 0 32 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M16 2C16 2 13 8 13 14C13 17 14.5 19 16 19C17.5 19 19 17 19 14C19 8 16 2 16 2Z" />
              <path d="M13 7C10 9 8 13 8 16C8 19 10 20 13 19.5" />
              <path d="M19 7C22 9 24 13 24 16C24 19 22 20 19 19.5" />
              <path d="M9 13C6 14.5 4 17 4 19.5C4 21.5 6.5 22 10.5 21" />
              <path d="M23 13C26 14.5 28 17 28 19.5C28 21.5 25.5 22 21.5 21" />
              <path d="M11 22.5C14 23.5 18 23.5 21 22.5" />
            </svg>
            <span className="font-serif font-bold text-[15px] sm:text-xl tracking-wide leading-none whitespace-nowrap text-transparent bg-clip-text bg-gradient-to-r from-[#fffcf5] via-[#faeaad] to-[#dfc471] group-hover:brightness-110 transition-all">
              Seth And Sons
            </span>
            <span className="font-serif text-[9px] sm:text-[10px] tracking-[0.2em] sm:tracking-[0.22em] text-[#dfc471] mt-0.5 leading-none whitespace-nowrap">
              — Dryfruits —
            </span>
          </div>
        </Link>

        {/* Desktop Navigation Links */}
        <nav className="hidden lg:flex items-center gap-3 xl:gap-5 2xl:gap-7 text-xs xl:text-sm font-medium tracking-wide">
          {visibleNavItems.map(item => {
            const isStory = item.path === '/#story' || item.path === '#story';
            const isExternal =
              Boolean(item.openInNewTab) ||
              item.path.startsWith('https://') ||
              item.path.startsWith('http://');

            if (isStory) {
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={handleStoryClick}
                  className="cursor-pointer whitespace-nowrap text-[#d5c4b4]/90 hover:text-[#dfc471] transition-colors"
                >
                  {item.label}
                </button>
              );
            }

            if (isExternal) {
              return (
                <a
                  key={item.id}
                  href={item.path}
                  target={item.openInNewTab ? '_blank' : undefined}
                  rel={item.openInNewTab ? 'noopener noreferrer' : undefined}
                  className="whitespace-nowrap transition-colors text-[#d5c4b4]/90 hover:text-[#dfc471]"
                >
                  {item.label}
                </a>
              );
            }

            const isActive = location.pathname === item.path;
            return (
              <Link
                key={item.id}
                to={item.path}
                onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                className={`whitespace-nowrap transition-colors hover:text-[#dfc471] flex items-center gap-1.5 ${
                  isActive
                    ? 'text-[#dfc471] font-semibold'
                    : item.path === '/'
                    ? 'text-[#ede4dc]'
                    : 'text-[#d5c4b4]/90'
                }`}
              >
                {item.icon === 'clock' && <Clock className="w-3.5 h-3.5" />}
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        {/* Right Controls: Desktop + Mobile */}
        <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
          {/* User Profile or Login Pill */}
          {user ? (
            <div className="relative shrink-0" ref={profileMenuRef}>
              <button
                type="button"
                onClick={() => setIsProfileMenuOpen(prev => !prev)}
                className={`inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-3 py-1 sm:py-1.5 rounded-full text-xs font-medium border transition-colors cursor-pointer shrink-0 ${isProfileMenuOpen || location.pathname === '/account'
                    ? 'bg-[#251a13] text-[#dfc471] border-[#dfc471]'
                    : 'bg-[#1c120c] text-[#dfc471] border-[#dfc471]/50 hover:border-[#dfc471]'
                  }`}
                aria-expanded={isProfileMenuOpen}
                aria-haspopup="true"
                aria-label="User profile menu"
              >
                {user.profilePicture ? (
                  <img
                    src={user.profilePicture}
                    alt={user.name}
                    className="w-5 h-5 rounded-full object-cover border border-[#dfc471]/60 shrink-0"
                  />
                ) : (
                  <div className="w-5 h-5 rounded-full bg-[#dfc471]/25 border border-[#dfc471]/60 flex items-center justify-center text-[10px] font-serif font-bold text-[#dfc471] shrink-0">
                    {user.name.charAt(0).toUpperCase()}
                  </div>
                )}
                <span data-clarity-mask="true" className="hidden min-[380px]:inline whitespace-nowrap max-w-[46px] min-[420px]:max-w-[75px] sm:max-w-[110px] truncate text-xs text-[#ede4dc] font-medium">
                  {user.name.split(' ')[0]}
                </span>
                <ChevronDown
                  className={`w-3 h-3 text-[#dfc471]/80 transition-transform duration-200 shrink-0 ${isProfileMenuOpen ? 'rotate-180' : ''
                    }`}
                />
              </button>

              {isProfileMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 top-full mt-2 w-48 sm:w-56 rounded-2xl bg-[#150d09] border border-[#dfc471]/40 shadow-[0_12px_40px_rgba(0,0,0,0.95)] backdrop-blur-2xl p-1.5 z-50 animate-in fade-in zoom-in-95 duration-150"
                >
                  <div className="px-3 py-2 border-b border-[#251a13] flex items-center gap-2.5">
                    {user.profilePicture ? (
                      <img
                        src={user.profilePicture}
                        alt={user.name}
                        className="w-8 h-8 rounded-full object-cover border border-[#dfc471]/50 shrink-0"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-[#dfc471]/20 border border-[#dfc471]/50 flex items-center justify-center text-xs font-serif font-bold text-[#dfc471] shrink-0">
                        {user.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div data-clarity-mask="true" className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-[#f9f6f2] truncate">{user.name}</p>
                      <p className="text-[11px] text-[#d5c4b4]/70 truncate">{user.email}</p>
                    </div>
                  </div>

                  <div className="pt-1 space-y-0.5">
                    <Link
                      to="/account"
                      role="menuitem"
                      onClick={() => {
                        setIsProfileMenuOpen(false);
                        if (location.pathname === '/account') {
                          const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
                          window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
                        }
                      }}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-[#ede4dc] hover:text-[#dfc471] hover:bg-[#251a13] transition-colors"
                    >
                      <User className="w-4 h-4 text-[#dfc471]" />
                      <span>Profile</span>
                    </Link>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleLogout}
                      className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-medium text-red-400 hover:text-red-300 hover:bg-red-950/40 transition-colors cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Logout</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <Link
              to="/login"
              onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors shrink-0 ${location.pathname === '/login'
                  ? 'bg-[#251a13] text-[#dfc471] border-[#dfc471]'
                  : 'bg-[#1c120c]/90 text-[#ede4dc] border-[#dfc471]/60 hover:border-[#dfc471] hover:text-[#dfc471]'
                }`}
            >
              <User className="w-3.5 h-3.5 text-[#dfc471]" />
              <span className="whitespace-nowrap text-xs font-medium">Login</span>
            </Link>
          )}

          {/* Animated Light / Dark Theme Switch */}
          <ThemeToggle compact />

          {/* Thin Vertical Separator */}
          <div className="hidden sm:block h-5 w-[1px] bg-[var(--rh-border)] mx-0.5" />

          {/* Cart Button: Square-Rounded Luxury Style */}
          <button
            type="button"
            onClick={() => {
              if (onOpenCart) onOpenCart();
              else navigate('/catalog?cart=open');
            }}
            className="rounded-xl border border-[var(--rh-accent-secondary)] p-1.5 sm:p-2 text-[var(--rh-accent-ink)] bg-[var(--rh-card-bg)] hover:bg-[var(--rh-btn-bg)] hover:text-[var(--rh-btn-text)] hover:border-[var(--rh-btn-bg)] transition-colors duration-200 active:scale-95 shadow-sm cursor-pointer relative flex items-center justify-center shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rh-accent-primary)]"
            aria-label={`View Cart with ${selectedCount} items`}
          >
            <ShoppingBag className="w-4 h-4 stroke-[2]" />
            {selectedCount > 0 && (
              <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-[var(--rh-btn-bg)] text-[var(--rh-btn-text)] text-[10px] font-bold flex items-center justify-center shadow">
                {selectedCount}
              </span>
            )}
          </button>

          {/* Mobile Menu Toggle Button */}
          <button
            type="button"
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            className="lg:hidden rounded-xl border border-[var(--rh-accent-secondary)] bg-[var(--rh-card-bg)] p-1.5 sm:p-2 text-[var(--rh-text-primary)] hover:text-[var(--rh-accent-primary)] hover:border-[var(--rh-accent-primary)] transition-colors duration-200 active:scale-95 shadow-sm cursor-pointer flex items-center justify-center shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--rh-accent-primary)]"
            aria-label="Toggle navigation menu"
            aria-expanded={isMobileMenuOpen}
          >
            <span className="relative w-4 h-4 block" aria-hidden="true">
              <span
                className={`absolute left-0 top-1/2 -mt-[1px] block h-[2px] w-4 rounded-full bg-current rh-motion-transform ${isMobileMenuOpen ? 'translate-y-0 rotate-45' : '-translate-y-[4.5px]'
                  }`}
              />
              <span
                className={`absolute left-0 top-1/2 -mt-[1px] block h-[2px] w-4 rounded-full bg-current rh-motion-transform ${isMobileMenuOpen ? 'opacity-0 scale-x-0' : 'translate-y-0 opacity-100'
                  }`}
              />
              <span
                className={`absolute left-0 top-1/2 -mt-[1px] block h-[2px] w-4 rounded-full bg-current rh-motion-transform ${isMobileMenuOpen ? 'translate-y-0 -rotate-45' : 'translate-y-[4.5px]'
                  }`}
              />
            </span>
          </button>
        </div>
      </div>

      {/* MOBILE DROPDOWN MENU WITH SAFFRON BRASS BOWL BACKGROUND PROP */}
      {isMobileMenuOpen && (
        <div className="lg:hidden relative min-h-[calc(100dvh-60px)] flex flex-col justify-between bg-[var(--rh-bg-primary)]/98 backdrop-blur-md border-b border-[var(--rh-border)] px-4 pt-4 pb-6 shadow-2xl overflow-x-hidden overflow-y-auto rh-motion-transform">
          {/* Subtle Ambient Gold Bottom Glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-14 -right-14 w-64 h-64 bg-[radial-gradient(ellipse_at_center,rgba(223,196,113,0.16)_0%,transparent_70%)] blur-2xl"
          />

          <div className="relative z-10 space-y-2.5">
          {/* 1. View Cart Large Pill Card */}
          <button
            type="button"
            onClick={() => {
              setIsMobileMenuOpen(false);
              if (onOpenCart) onOpenCart();
              else navigate('/catalog?cart=open');
            }}
            style={{ animationDelay: '0ms' }}
            className="rh-nav-enter w-full flex items-center justify-between p-3.5 sm:p-4 rounded-2xl bg-gradient-to-r from-[#20140c] via-[#26170e] to-[#20140c] border border-[#dfc471]/60 shadow-[0_4px_20px_rgba(0,0,0,0.5),0_0_15px_rgba(223,196,113,0.1)] cursor-pointer hover:border-[#dfc471] active:scale-[0.99] transition-all"
          >
            <div className="flex items-center gap-3">
              <ShoppingBag className="w-5 h-5 text-[#dfc471]" strokeWidth={1.6} />
              <span className="text-[var(--rh-text-primary)] font-medium text-base tracking-wide">View Cart</span>
            </div>
            <span className="px-3.5 py-1 rounded-full bg-[#f3dda2] text-[#0d0805] text-xs font-bold shadow-sm">
              {selectedCount} {selectedCount === 1 ? 'Item' : 'Items'}
            </span>
          </button>

          {/* Dynamic Storefront Navbar Pills */}
          {visibleNavItems.map((item, idx) => {
            const delayMs = `${(idx + 1) * 50}ms`;
            const isStory = item.path === '/#story' || item.path === '#story';
            const isExternal =
              Boolean(item.openInNewTab) ||
              item.path.startsWith('https://') ||
              item.path.startsWith('http://');
            const isActive = location.pathname === item.path;

            if (isStory) {
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={handleStoryClick}
                  style={{ animationDelay: delayMs }}
                  className="rh-nav-enter w-full flex items-center gap-3.5 py-3.5 px-4 rounded-2xl bg-[#180f0a]/90 border border-[#38261a] hover:border-[#dfc471]/50 hover:bg-[#221610] text-[#ede4dc] text-sm sm:text-base font-normal text-left tracking-wide transition-all shadow-sm cursor-pointer"
                >
                  {renderMobileNavIcon(item.icon)}
                  <span>{item.label}</span>
                </button>
              );
            }

            if (isExternal) {
              return (
                <a
                  key={item.id}
                  href={item.path}
                  target={item.openInNewTab ? '_blank' : undefined}
                  rel={item.openInNewTab ? 'noopener noreferrer' : undefined}
                  onClick={() => setIsMobileMenuOpen(false)}
                  style={{ animationDelay: delayMs }}
                  className="rh-nav-enter w-full flex items-center gap-3.5 py-3.5 px-4 rounded-2xl border transition-all shadow-sm bg-[#180f0a]/90 border-[#38261a] hover:border-[#dfc471]/50 hover:bg-[#221610] text-[#ede4dc]"
                >
                  {renderMobileNavIcon(item.icon)}
                  <span className="text-sm sm:text-base font-normal tracking-wide">{item.label}</span>
                </a>
              );
            }

            return (
              <Link
                key={item.id}
                to={item.path}
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                style={{ animationDelay: delayMs }}
                className={`rh-nav-enter w-full flex items-center gap-3.5 py-3.5 px-4 rounded-2xl border transition-all shadow-sm ${
                  isActive
                    ? 'bg-[#221610] border-[#dfc471] text-[#dfc471]'
                    : 'bg-[#180f0a]/90 border-[#38261a] hover:border-[#dfc471]/50 hover:bg-[#221610] text-[#ede4dc]'
                }`}
              >
                {renderMobileNavIcon(item.icon)}
                <span className="text-sm sm:text-base font-normal tracking-wide">{item.label}</span>
              </Link>
            );
          })}

          {/* 8. Login / Register Pill OR Profile + Logout */}
          {user ? (
            <div style={{ animationDelay: '360ms' }} className="rh-nav-enter pt-1 space-y-2.5">
              <Link
                to="/account"
                onClick={() => {
                  setIsMobileMenuOpen(false);
                  if (location.pathname === '/account') {
                    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
                    window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
                  }
                }}
                className={`w-full flex items-center gap-3.5 py-3.5 px-4 rounded-2xl border transition-all shadow-sm ${location.pathname === '/account'
                    ? 'bg-[#221610] border-[#dfc471] text-[#dfc471]'
                    : 'bg-[#180f0a]/90 border-[#38261a] hover:border-[#dfc471]/50 hover:bg-[#221610] text-[#ede4dc]'
                  }`}
              >
                <User className="w-5 h-5 text-[#dfc471] shrink-0" strokeWidth={1.6} />
                <span data-clarity-mask="true" className="text-sm sm:text-base font-normal tracking-wide">
                  Profile ({user.name.split(' ')[0]})
                </span>
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full flex items-center gap-3.5 py-3.5 px-4 rounded-2xl bg-[#180f0a]/90 border border-red-500/30 hover:border-red-500/60 hover:bg-red-950/20 text-red-400 text-sm sm:text-base font-normal tracking-wide transition-all shadow-sm cursor-pointer"
              >
                <LogOut className="w-5 h-5 text-red-400 shrink-0" strokeWidth={1.6} />
                <span>Logout</span>
              </button>
            </div>
          ) : (
            <Link
              to="/login"
              onClick={() => {
                setIsMobileMenuOpen(false);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              style={{ animationDelay: '360ms' }}
              className={`rh-nav-enter w-full flex items-center gap-3.5 py-3.5 px-4 rounded-2xl border transition-all shadow-sm ${location.pathname === '/login'
                  ? 'bg-[#221610] border-[#dfc471] text-[#dfc471]'
                  : 'bg-[#180f0a]/90 border-[#38261a] hover:border-[#dfc471]/50 hover:bg-[#221610] text-[#dfc471]'
                }`}
            >
              <User className="w-5 h-5 text-[#dfc471] shrink-0" strokeWidth={1.6} />
              <span className="text-sm sm:text-base font-medium tracking-wide">Login / Register</span>
            </Link>
          )}
          </div>

          {/* Softly Faded Background Saffron Brass Bowl & Crocus Prop in lower mobile drawer space */}
          <div
            aria-hidden="true"
            className="pointer-events-none select-none relative z-0 mt-5 pt-2 flex items-end justify-between"
          >
            <div className="pb-2 pr-2 max-w-[145px] opacity-75">
              <p className="font-mono text-[9.5px] font-semibold uppercase tracking-[0.2em] text-[#8C6422] dark:text-[#DFC471]/85">
                Kashmir Reserve
              </p>
              <p className="font-serif italic text-xs text-[var(--rh-text-secondary)]/85 mt-0.5 leading-snug">
                Pure hand-graded harvests.
              </p>
            </div>
            <img
              src="/assets/saffron-bowl-cutout.png"
              alt=""
              decoding="async"
              style={{
                WebkitMaskImage:
                  'linear-gradient(135deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.62) 45%, rgba(0,0,0,0.92) 100%)',
                maskImage:
                  'linear-gradient(135deg, rgba(0,0,0,0) 0%, rgba(0,0,0,0.62) 45%, rgba(0,0,0,0.92) 100%)',
              }}
              className="w-48 sm:w-56 h-auto -mr-2 -mb-2 opacity-[0.28] dark:opacity-[0.22] mix-blend-multiply dark:mix-blend-normal"
            />
          </div>
        </div>
      )}
    </header>
  );
}
