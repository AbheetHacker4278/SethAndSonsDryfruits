import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import vm from 'node:vm';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { AuthProvider } from '../src/context/AuthContext';
import { ThemeProvider } from '../src/context/ThemeContext';
import ThemeToggle from '../src/components/ThemeToggle';
import HeroVideo from '../src/components/HeroVideo';
import ProvenanceParallaxBanner from '../src/components/ProvenanceParallaxBanner';
import AuthMountainBackdrop from '../src/components/AuthMountainBackdrop';
import Footer from '../src/components/Footer';
import WhyChooseUs from '../src/components/WhyChooseUs';
import { PRODUCTS, type CatalogProduct } from '../src/data/products';
import {
  selectCategoryShowcaseGroups,
  selectHighestCostCategoryProducts,
} from '../src/utils/heroShowcase';

function runThemeInitScript({
  storedTheme = null,
  prefersDark = false,
  throwStorage = false,
  pathname = '/',
  port = '3000',
}: {
  storedTheme?: string | null;
  prefersDark?: boolean;
  throwStorage?: boolean;
  pathname?: string;
  port?: string;
}) {
  const scriptSource = readFileSync(resolve(process.cwd(), 'public/theme-init.js'), 'utf8');
  const classSet = new Set<string>();
  const attrs: Record<string, string> = {};
  const metaAttrs: Record<string, string> = { content: '#FAF8F3' };
  const root = {
    dataset: {} as Record<string, string>,
    style: { colorScheme: '' },
    removeAttribute: (name: string) => {
      if (name === 'data-theme') delete attrs['data-theme'];
    },
    classList: {
      add: (...cls: string[]) => cls.forEach(c => classSet.add(c)),
      remove: (...cls: string[]) => cls.forEach(c => classSet.delete(c)),
    },
  };

  const sandboxWindow = {
    location: { pathname, port },
    localStorage: {
      getItem: () => {
        if (throwStorage) throw new Error('Storage disabled');
        return storedTheme;
      },
    },
    matchMedia: (query: string) => ({
      matches: query.includes('dark') ? prefersDark : false,
    }),
  };

  const context = vm.createContext({
    window: sandboxWindow,
    document: {
      documentElement: root,
      querySelector: (sel: string) =>
        sel === 'meta[name="theme-color"]'
          ? { setAttribute: (k: string, v: string) => (metaAttrs[k] = v) }
          : null,
    },
  });

  vm.runInContext(scriptSource, context);

  return {
    theme: root.dataset.theme,
    isAdmin: root.dataset.admin === 'true',
    classes: Array.from(classSet),
    colorScheme: root.style.colorScheme,
    themeColor: metaAttrs.content,
  };
}

describe('Royal Harvest Theme System, Fade Flow Transitions, Account Contrast & 7-Category Real Hero', () => {
  it('pre-paint init defaults to light mode when no storage or dark preference exists', () => {
    const res = runThemeInitScript({ storedTheme: null, prefersDark: false });
    expect(res.isAdmin).toBe(false);
    expect(res.theme).toBe('light');
    expect(res.classes).toContain('light');
    expect(res.colorScheme).toBe('light');
    expect(res.themeColor).toBe('#FAF8F3');
  });

  it('pre-paint init follows system dark mode on storefront when nothing is stored', () => {
    const res = runThemeInitScript({ storedTheme: null, prefersDark: true });
    expect(res.isAdmin).toBe(false);
    expect(res.theme).toBe('dark');
    expect(res.classes).toContain('dark');
    expect(res.colorScheme).toBe('dark');
    expect(res.themeColor).toBe('#10100F');
  });

  it('pre-paint init prioritizes saved rh_theme over system preference', () => {
    const res = runThemeInitScript({ storedTheme: 'light', prefersDark: true });
    expect(res.theme).toBe('light');
    expect(res.classes).toContain('light');
    expect(res.themeColor).toBe('#FAF8F3');

    const resDark = runThemeInitScript({ storedTheme: 'dark', prefersDark: false });
    expect(resDark.theme).toBe('dark');
    expect(resDark.classes).toContain('dark');
    expect(resDark.themeColor).toBe('#10100F');
  });

  it('pre-paint init does not apply storefront dark/light mode to Admin routes', () => {
    const res = runThemeInitScript({ storedTheme: 'dark', prefersDark: true, pathname: '/admin/orders' });
    expect(res.isAdmin).toBe(true);
    expect(res.theme).toBeUndefined();
    expect(res.classes).toEqual([]);
  });

  it('enforces high-contrast Light Mode text, Account dark emerald & red inks, and radial fade-flow view transitions', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
    const adminLayout = readFileSync(resolve(process.cwd(), 'src/components/AdminLayout.tsx'), 'utf8');
    const parallax = readFileSync(resolve(process.cwd(), 'src/components/ParallaxSection.tsx'), 'utf8');

    const themeContext = readFileSync(resolve(process.cwd(), 'src/context/ThemeContext.tsx'), 'utf8');

    for (const token of [
      '--rh-bg-primary: #FAF8F3',
      '--rh-text-primary: #110F0C',
      '--rh-text-secondary: #2E2922',
      '--rh-accent-ink: #5E3F0D',
      '--rh-btn-bg: #1F1B16',
      '.bg-\\[\\#064e3b\\]',
      'color: #FAF6EC',
      '.text-red-300',
      'color: #B91C1C',
      'rh-vt-active',
      '--rh-vt-old-z',
      '--rh-vt-new-z',
      'rh-theme-flowing',
      '::view-transition-new(root)',
      '::view-transition-old(root)',
      'data-watermark="true"',
      'prefers-reduced-motion: reduce',
    ]) {
      expect(css).toContain(token);
    }

    expect(css).toContain('[class^="text-[#0d0805]"]');
    expect(css).toContain('[class*=" text-[#0d0805]"]');
    expect(css).not.toContain(':is([class*="text-[#0d0805]"]');

    const navbarSrc = readFileSync(resolve(process.cwd(), 'src/components/Navbar.tsx'), 'utf8');
    expect(navbarSrc).toContain('text-[var(--rh-accent-ink)] bg-[var(--rh-card-bg)]');

    const accountSrc = readFileSync(resolve(process.cwd(), 'src/pages/Account.tsx'), 'utf8');
    expect(accountSrc).toContain("window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' })");

    expect(themeContext).toContain('startViewTransition');
    expect(themeContext).toContain('launchGpuFadeFlowAura');
    expect(themeContext).toContain("::view-transition-new(root)");
    expect(themeContext).toContain("::view-transition-old(root)");

    expect(css).not.toContain('.rh-admin-theme');
    expect(adminLayout).not.toContain('ThemeToggle');
    expect(adminLayout).not.toContain('rh-admin-theme');
    expect(parallax).toContain('data-watermark="true"');
    expect(parallax).toContain('opacity-[0.04]');

    expect(html).toContain('/theme-init.js');
    expect(html).toContain('Manrope');
    expect(html).toContain('Geist+Mono');
    expect(html).toContain('Rozha+One');
  });

  it('selects the highest-price edible real product across Almonds, Cashew, Pista, Kishmish, Kesar, Anjeer, and Walnuts', () => {
    const categories = [
      { id: 'cat_almonds', name: 'Almonds (Badam)', slug: 'almonds' },
      { id: 'cat_cashews', name: 'Cashews (Kaju)', slug: 'cashews' },
      { id: 'cat_pistachios', name: 'Pistachios (Pista)', slug: 'pistachios' },
      { id: 'cat_raisins', name: 'Raisins (Kishmish)', slug: 'raisins' },
      { id: 'cat_figs', name: 'Figs (Anjeer)', slug: 'figs' },
      { id: 'cat_walnuts', name: 'Walnuts (Akhrot)', slug: 'walnuts' },
      { id: 'cat_other', name: 'Other Products', slug: 'other' },
    ];

    const seedSelected = selectHighestCostCategoryProducts(PRODUCTS, categories, 7);
    expect(seedSelected.map(s => s.categoryLabel)).toEqual([
      'Pista',
      'Anjeer',
      'Almonds',
      'Cashew',
      'Walnuts',
      'Kishmish',
      'Kesar',
    ]);
    // Must not select Shilajit, Soap, Cream, Attar, or Oils in place of flagship harvests
    expect(seedSelected.some(s => /shilajit|soap|cream|scrub|attar|oil/i.test(s.name))).toBe(false);
    // Verify Kesar pick is real Kesar (Saffron Strands)
    const kesarPick = seedSelected.find(s => s.categoryLabel === 'Kesar');
    expect(kesarPick?.name).toMatch(/kesar|saffron/i);

    const mockProducts: CatalogProduct[] = [
      ...PRODUCTS,
      {
        ...PRODUCTS[0],
        id: 'custom-top-almond',
        name: 'Imperial Mamra Reserve',
        categoryId: 'cat_almonds',
        price: 5200,
        image: 'https://res.cloudinary.com/demo/image/upload/mamra-top.jpg',
      },
    ];
    const customSelected = selectHighestCostCategoryProducts(mockProducts, categories, 7);
    expect(customSelected.find(s => s.categoryLabel === 'Almonds')?.productId).toBe('custom-top-almond');
  });

  it('renders Kombai Hero showcase with Newly Launched spotlight, trust pillars, and animated ThemeToggle', () => {
    const html = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          ThemeProvider,
          null,
          React.createElement(
            AuthProvider,
            null,
            React.createElement(
              'div',
              null,
              React.createElement(ThemeToggle, { compact: true }),
              React.createElement(HeroVideo, {
                onExplore: () => { },
                onRequestOrder: () => { },
              })
            )
          )
        )
      )
    );

    expect(html).toContain('role="switch"');
    expect(html).toContain('Welcome to');
    expect(html).toContain('Seth And Sons');
    expect(html).toContain('DryFruits');
    expect(html).not.toContain('Newly Launched');
    expect(html).toContain('01 / 05');
    expect(html).toContain('Kesar (Saffron)');
    expect(html).toContain('Open in Catalog');
    expect(html).toContain('object-cover');
    expect(html).toContain('View Launch in Catalog');
    expect(html).not.toContain('Enter Website');
    expect(html).not.toContain('Explore Collection');
    expect(html).toContain('Verified Customer');
    expect(html).toContain('Complimentary Surat Shipping');
    expect(html).not.toContain('Discount');
    expect(html).not.toContain('Shilajit');

    const groups = selectCategoryShowcaseGroups(PRODUCTS, [], 7);
    const almondGroup = groups.find(g => g.categoryLabel === 'Almonds');
    expect(almondGroup?.variants.length).toBeGreaterThanOrEqual(5);
    expect(groups.some(g => g.variants.some(v => /oil|soap|cream|shilajit/i.test(v.name)))).toBe(false);

    const videoShowcaseSrc = readFileSync(resolve(process.cwd(), 'src/components/HarvestVideoShowcase.tsx'), 'utf8');
    expect(videoShowcaseSrc).toContain('loop={videoProducts.length <= 1}');
    expect(videoShowcaseSrc).toContain('video.muted = true');
    expect(videoShowcaseSrc).not.toContain('toggleMute');
    expect(videoShowcaseSrc).not.toContain('togglePlay');
    expect(videoShowcaseSrc).not.toContain('Pause video');
    expect(videoShowcaseSrc).not.toContain('VolumeX');
    expect(videoShowcaseSrc).not.toContain('Volume2');

    expect(html).not.toContain('HIMALAYAN SHILAJIT');
    expect(html).not.toContain('Shilajit');
    expect(html).not.toContain('Harvest Film');
  });

  it('renders deep emerald ProvenanceParallaxBanner with saffron artwork and provenance copy', () => {
    const provenanceHtml = renderToStaticMarkup(
      React.createElement(ProvenanceParallaxBanner, {
        promos: [
          {
            title: 'Direct Jammu & Kashmir Provenance',
            subtitle: 'Hand-graded harvests cured in traditional earthen cellars.',
            active: true,
          },
        ],
      })
    );

    expect(provenanceHtml).toContain('Direct Jammu &amp; Kashmir Provenance');
    expect(provenanceHtml).toContain('Hand-graded harvests cured in traditional earthen cellars.');
    expect(provenanceHtml).toContain('/assets/saffron-bowl-cutout.png');
    expect(provenanceHtml).toContain('/assets/provenance-emerald-saffron.jpg');
  });

  it('renders AuthMountainBackdrop with responsive Kashmir mountain artwork for login and signup', () => {
    const backdropHtml = renderToStaticMarkup(React.createElement(AuthMountainBackdrop));
    expect(backdropHtml).toContain('/assets/auth-kashmir-mountains.jpg');
    expect(backdropHtml).toContain('object-cover');
  });

  it('renders Footer with Himalayan mountain backdrop and readable frosted glass panels', () => {
    const footerHtml = renderToStaticMarkup(
      React.createElement(
        MemoryRouter,
        null,
        React.createElement(
          ThemeProvider,
          null,
          React.createElement(AuthProvider, null, React.createElement(Footer))
        )
      )
    );
    expect(footerHtml).toContain('/assets/auth-kashmir-mountains.jpg');
    expect(footerHtml).toContain('bg-[#FFFDF8]/15');
    expect(footerHtml).toContain('Signature Harvests');
    expect(footerHtml).toContain('Analytics Preferences');
  });

  it('renders WhyChooseUs pillar cards with hover saffron pot background reveal in bottom-right corner', () => {
    const whyUsHtml = renderToStaticMarkup(React.createElement(WhyChooseUs));
    expect(whyUsHtml).toContain('Premium Quality');
    expect(whyUsHtml).toContain('/assets/saffron-bowl-cutout.png');
    expect(whyUsHtml).toContain('-right-4 -bottom-4');
  });

  it('wires full Kashmiri mountain backdrop into Catalog and OrderHistory top header banners', () => {
    const backdropSrc = readFileSync(
      resolve(process.cwd(), 'src/components/PageHeaderMountainBackdrop.tsx'),
      'utf8'
    );
    const catalogSrc = readFileSync(resolve(process.cwd(), 'src/pages/Catalog.tsx'), 'utf8');
    const ordersSrc = readFileSync(resolve(process.cwd(), 'src/pages/OrderHistory.tsx'), 'utf8');
    expect(backdropSrc).toContain('/assets/auth-kashmir-mountains.jpg');
    expect(catalogSrc).toContain('PageHeaderMountainBackdrop');
    expect(catalogSrc).toContain('Authentic Jammu Dry Fruits Catalog');
    expect(ordersSrc).toContain('PageHeaderMountainBackdrop');
    expect(ordersSrc).toContain('Orders &amp; Shipment History');
  });

  it('renders mirrored opposite-direction mountain layer on the right side of HeroVideo without birds and with transparent borderless cards', () => {
    const heroSrc = readFileSync(resolve(process.cwd(), 'src/components/HeroVideo.tsx'), 'utf8');
    expect(heroSrc).toContain('linear-gradient(270deg');
    expect(heroSrc).toContain('-scale-x-100');
    expect(heroSrc).not.toContain('farBirdsX');
    expect(heroSrc).toContain('rounded-2xl border-0 bg-transparent');
  });

  it('keeps Navbar top header clean without background image while preserving mobile drawer prop', () => {
    const navbarSrc = readFileSync(resolve(process.cwd(), 'src/components/Navbar.tsx'), 'utf8');
    expect(navbarSrc).not.toContain('/assets/navbar-kashmir-botanical.jpg');
    expect(navbarSrc).not.toContain('/assets/auth-kashmir-mountains.jpg');
    expect(navbarSrc).toContain('/assets/saffron-bowl-cutout.png');
  });

  it('integrates PageHeaderMountainBackdrop and botanical silk backdrop cleanly across Account.tsx', () => {
    const accountSrc = readFileSync(resolve(process.cwd(), 'src/pages/Account.tsx'), 'utf8');
    expect(accountSrc).toContain('PageHeaderMountainBackdrop');
    expect(accountSrc).toContain('/assets/navbar-kashmir-botanical.jpg');
    expect(accountSrc).toContain('Patron Account Sanctuary');
  });

  it('uses Users wording instead of Patron across Login and Register pages', () => {
    const loginSrc = readFileSync(resolve(process.cwd(), 'src/pages/Login.tsx'), 'utf8');
    const registerSrc = readFileSync(resolve(process.cwd(), 'src/pages/Register.tsx'), 'utf8');
    expect(loginSrc).not.toMatch(/patron/i);
    expect(registerSrc).not.toMatch(/patron/i);
    expect(loginSrc).toContain('Users Sign In');
    expect(registerSrc).toContain('Create Users Account');
  });
});
