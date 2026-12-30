import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  MapPin,
  Minus,
  Plus,
  ShoppingBag,
  Sparkles,
  Tag,
} from 'lucide-react';
import { motion, useReducedMotion } from 'motion/react';
import type { CatalogProduct } from '../data/products';
import { formatINR } from '../utils/priceCalculator';
import { getAvailablePackCount } from '../utils/catalogInventory';
import { useAuth } from '../context/AuthContext';
import {
  getEligibleMakhanaProducts,
  getMakhanaComboTotals,
  MAKHANA_COMBO_DISCOUNT_PER_PACK,
  MAKHANA_COMBO_SIZES,
  type EligibleMakhanaProductEntry,
  type MakhanaComboSize,
} from '../../shared/makhanaCombo';

export interface ComboCartAddEntry {
  cartKey: string;
  productId: string;
  variantId: string | null;
  weightLabel: string;
  quantity: number;
}

interface MakhanaComboBuilderProps {
  products: CatalogProduct[];
  onAddComboToCart: (entries: ComboCartAddEntry[], openCartAfter: boolean) => void;
  onNavigateToCatalog: () => void;
}

const DEFAULT_FALLBACK_IMG = '/assets/aistudio/d4c33b6c127da3b7594b2dc2bf6ad056_21202fa1.jpg';

const MAKHANA_JAR_CUTOUTS: Record<string, string> = {
  'peri-peri': '/assets/makhana-combo/peri-peri.webp?v=2',
  pudina: '/assets/makhana-combo/pudina.webp?v=2',
  'salt-pepper': '/assets/makhana-combo/salt-pepper.webp?v=2',
  'cream-onion': '/assets/makhana-combo/cream-onion.webp?v=2',
  'tangy-tomato': '/assets/makhana-combo/tangy-tomato.webp?v=2',
  'mix-masala': '/assets/makhana-combo/mix-masala.webp?v=2',
};

function getJarImageUrl(entry: EligibleMakhanaProductEntry<CatalogProduct>): string {
  return (
    MAKHANA_JAR_CUTOUTS[entry.flavour.slug] ||
    entry.product.image ||
    entry.product.fallbackImage ||
    DEFAULT_FALLBACK_IMG
  );
}

function getMaxPackStockForEntry(
  entry: EligibleMakhanaProductEntry<CatalogProduct>,
  isSuratCustomer: boolean,
  hasCity: boolean
): { maxQty: number; isUnavailable: boolean; isOnDemand: boolean; stockBadge: string | null } {
  const { product, variant } = entry;

  if (!hasCity) {
    // Guest preview: respect Surat pool stock only if explicitly marked out of stock
    const out = product.inStock === false && typeof product.stock === 'number' && product.stock <= 0;
    return {
      maxQty: out ? 0 : 6,
      isUnavailable: out,
      isOnDemand: false,
      stockBadge: out ? 'Out of stock' : null,
    };
  }

  if (isSuratCustomer) {
    const avail = variant
      ? getAvailablePackCount(product, variant)
      : typeof product.stock === 'number'
        ? Math.max(0, Math.floor(product.stock))
        : product.inStock === false
          ? 0
          : null;
    if (avail === 0) {
      return { maxQty: 0, isUnavailable: true, isOnDemand: false, stockBadge: 'Out of stock' };
    }
    if (avail !== null && avail <= 6) {
      return {
        maxQty: avail,
        isUnavailable: false,
        isOnDemand: false,
        stockBadge: `Only ${avail} left`,
      };
    }
    return { maxQty: avail ?? 6, isUnavailable: false, isOnDemand: false, stockBadge: 'In stock' };
  }

  // Non-Surat customer: read strictly from NON_SURAT availability metadata
  const ns = product.nonSuratAvailability;
  const nsEnabled = ns ? ns.isEnabled !== false : true;
  const nsMode = ns?.availabilityMode || 'ON_DEMAND';
  if (!nsEnabled || nsMode === 'UNAVAILABLE') {
    return { maxQty: 0, isUnavailable: true, isOnDemand: false, stockBadge: 'Unavailable' };
  }
  if (nsMode === 'READY_STOCK') {
    const avail = variant
      ? getAvailablePackCount(
          {
            stock: typeof ns?.availableQuantity === 'number' ? ns.availableQuantity : undefined,
            inStock: true,
            unit: product.unit,
          },
          variant
        )
      : typeof ns?.availableQuantity === 'number'
        ? Math.max(0, Math.floor(ns.availableQuantity))
        : 6;
    if ((avail ?? 0) <= 0) {
      return { maxQty: 0, isUnavailable: true, isOnDemand: false, stockBadge: 'Out of stock' };
    }
    return {
      maxQty: avail ?? 6,
      isUnavailable: false,
      isOnDemand: false,
      stockBadge: (avail ?? 6) <= 6 ? `Only ${avail} left` : 'In stock',
    };
  }

  const maxOrder = ns?.maximumOrderQuantity != null ? Math.max(0, Number(ns.maximumOrderQuantity)) : 6;
  return {
    maxQty: maxOrder > 0 ? maxOrder : 6,
    isUnavailable: maxOrder === 0,
    isOnDemand: true,
    stockBadge: 'On demand',
  };
}

export default function MakhanaComboBuilder({
  products,
  onAddComboToCart,
  onNavigateToCatalog,
}: MakhanaComboBuilderProps) {
  const { user, isSurat, shippingCity } = useAuth();
  const shouldReduceMotion = useReducedMotion();

  const hasVerifiedCity = Boolean(user && shippingCity.trim());
  // Mirror existing backend/AuthContext pricing rules:
  // Registered Surat => ₹195 -> ₹185 | Registered Non-Surat => ₹240 -> ₹230 | Guest preview => ₹195 -> ₹185
  const effectiveIsSurat = hasVerifiedCity ? isSurat : true;

  const eligibleEntries = useMemo(() => getEligibleMakhanaProducts(products), [products]);

  const [comboSize, setComboSize] = useState<MakhanaComboSize>(3);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [focusedCartKey, setFocusedCartKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string>('');

  const focusedEntry = useMemo(
    () => (focusedCartKey ? eligibleEntries.find(e => e.cartKey === focusedCartKey) || null : null),
    [focusedCartKey, eligibleEntries]
  );

  const stockByKey = useMemo(() => {
    const map = new Map<
      string,
      { maxQty: number; isUnavailable: boolean; isOnDemand: boolean; stockBadge: string | null }
    >();
    for (const entry of eligibleEntries) {
      map.set(entry.cartKey, getMaxPackStockForEntry(entry, isSurat, hasVerifiedCity));
    }
    return map;
  }, [eligibleEntries, isSurat, hasVerifiedCity]);

  // Clamp quantities safely if live inventory or combo size shrinks
  useEffect(() => {
    setQuantities(prev => {
      let changed = false;
      const next: Record<string, number> = {};
      let running = 0;

      for (const entry of eligibleEntries) {
        const raw = Math.max(0, Math.floor(Number(prev[entry.cartKey] || 0)));
        if (raw === 0) continue;
        const maxStock = stockByKey.get(entry.cartKey)?.maxQty ?? 0;
        const allowed = Math.max(0, Math.min(raw, maxStock, comboSize - running));
        if (allowed !== raw) changed = true;
        if (allowed > 0) {
          next[entry.cartKey] = allowed;
          running += allowed;
        }
      }
      if (!changed && Object.keys(prev).length === Object.keys(next).length) return prev;
      return next;
    });
  }, [comboSize, eligibleEntries, stockByKey]);

  useEffect(() => {
    if (!feedback) return;
    const t = setTimeout(() => setFeedback(''), 4000);
    return () => clearTimeout(t);
  }, [feedback]);

  const totalSelected = useMemo(
    () => Object.values(quantities).reduce((sum, q) => sum + Math.max(0, q), 0),
    [quantities]
  );

  const remainingToSelect = Math.max(0, comboSize - totalSelected);
  const isComplete = totalSelected === comboSize;

  const comboTotals = useMemo(
    () => getMakhanaComboTotals(comboSize, effectiveIsSurat),
    [comboSize, effectiveIsSurat]
  );

  const selectedSummaryLines = useMemo(() => {
    return eligibleEntries
      .filter(entry => (quantities[entry.cartKey] || 0) > 0)
      .map(entry => ({
        entry,
        qty: quantities[entry.cartKey] || 0,
      }));
  }, [eligibleEntries, quantities]);

  const selectedJarSlots = useMemo(() => {
    const slots: Array<{
      key: string;
      entry: EligibleMakhanaProductEntry<CatalogProduct>;
      copyIndex: number;
      totalOfFlavour: number;
    }> = [];
    for (const { entry, qty } of selectedSummaryLines) {
      for (let i = 0; i < qty; i++) {
        slots.push({
          key: `${entry.cartKey}-${i}`,
          entry,
          copyIndex: i + 1,
          totalOfFlavour: qty,
        });
      }
    }
    return slots;
  }, [selectedSummaryLines]);

  const showcasePreviewJars = useMemo(() => {
    if (selectedJarSlots.length > 0) return selectedJarSlots;
    return eligibleEntries.slice(0, comboSize).map((entry, idx) => ({
      key: `preview-${entry.cartKey}-${idx}`,
      entry,
      copyIndex: 1,
      totalOfFlavour: 1,
    }));
  }, [selectedJarSlots, eligibleEntries, comboSize]);

  const emptySlotCount = selectedJarSlots.length > 0 ? Math.max(0, comboSize - selectedJarSlots.length) : 0;

  const handleAdjust = (cartKey: string, delta: number) => {
    setFeedback('');
    setQuantities(prev => {
      const current = Math.max(0, Math.floor(Number(prev[cartKey] || 0)));
      const maxStock = stockByKey.get(cartKey)?.maxQty ?? 0;
      const otherTotal = Object.entries(prev).reduce(
        (sum, [k, v]) => (k === cartKey ? sum : sum + Math.max(0, v)),
        0
      );
      const nextQty = current + delta;
      if (nextQty < 0) return prev;
      if (nextQty > maxStock) return prev;
      if (otherTotal + nextQty > comboSize) return prev;
      const next = { ...prev };
      if (nextQty === 0) delete next[cartKey];
      else next[cartKey] = nextQty;
      return next;
    });
  };

  const handleAutoFillPopularMix = () => {
    setFeedback('');
    const next: Record<string, number> = {};
    let remaining = comboSize;

    // Pass 1: pick 1 of each available flavour for variety
    for (const entry of eligibleEntries) {
      if (remaining <= 0) break;
      const maxStock = stockByKey.get(entry.cartKey)?.maxQty ?? 0;
      if (maxStock <= 0) continue;
      next[entry.cartKey] = 1;
      remaining -= 1;
    }

    // Pass 2: top up from available flavours if comboSize exceeds unique available flavours
    while (remaining > 0) {
      let progressed = false;
      for (const entry of eligibleEntries) {
        if (remaining <= 0) break;
        const maxStock = stockByKey.get(entry.cartKey)?.maxQty ?? 0;
        const cur = next[entry.cartKey] || 0;
        if (cur >= maxStock) continue;
        next[entry.cartKey] = cur + 1;
        remaining -= 1;
        progressed = true;
      }
      if (!progressed) break;
    }

    setQuantities(next);
  };

  const buildCartEntries = (): ComboCartAddEntry[] => {
    return selectedSummaryLines.map(({ entry, qty }) => ({
      cartKey: entry.cartKey,
      productId: String(entry.product.id),
      variantId: entry.variantId,
      weightLabel: entry.weightLabel,
      quantity: qty,
    }));
  };

  const handleSubmitCombo = (openCartAfter: boolean) => {
    if (!isComplete) return;
    const entries = buildCartEntries();
    if (entries.length === 0) return;
    onAddComboToCart(entries, openCartAfter);
    setFeedback(
      openCartAfter
        ? `Added your ${comboSize}-pack Makhana combo to cart!`
        : `Added ${comboSize}-pack combo (saved ${formatINR(comboTotals.discountAmount)}) to your cart.`
    );
  };

  // Hide cleanly if live catalog has no matching 100g flavoured Makhana products yet
  if (eligibleEntries.length === 0) {
    return null;
  }

  const progressPct = Math.min(100, Math.round((totalSelected / comboSize) * 100));
  const summaryLabel =
    selectedSummaryLines.length > 0
      ? selectedSummaryLines.map(s => `${s.qty} × ${s.entry.flavour.label}`).join(', ')
      : eligibleEntries.length === 6
        ? 'Mix & match from all 6 artisanal 100g flavours.'
        : `Mix & match from ${eligibleEntries.length} artisanal 100g flavours.`;

  return (
    <section
      id="makhana-combo-builder"
      aria-labelledby="makhana-combo-heading"
      className="relative py-14 sm:py-20 lg:py-24 px-4 sm:px-6 lg:px-8 bg-[#FAF8F3] dark:bg-[#121C16] text-[#183D32] dark:text-[#F6EFE2] border-t border-[#E6DBC4] dark:border-[#C6A15B]/25 transition-colors duration-300"
      style={{ overflowX: 'clip' }}
    >
      {/* Subtle Ambient Gold Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_25%_30%,rgba(200,169,107,0.12)_0%,transparent_58%)] dark:bg-[radial-gradient(ellipse_at_75%_20%,rgba(223,196,113,0.08)_0%,transparent_55%)]"
      />

      <div className="relative z-10 max-w-6xl mx-auto space-y-8 sm:space-y-10">
        {/* Top Editorial Header (Matches reference hierarchy in Royal Harvest palette) */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-5">
          <div className="space-y-2.5 max-w-2xl">
            <div className="inline-flex items-center gap-2 text-[11px] font-mono uppercase tracking-[0.24em] text-[#8F6C2B] dark:text-[#DFC471] font-semibold">
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Mix It. Match It. Crunch It.</span>
            </div>
            <h2
              id="makhana-combo-heading"
              className="font-display text-3xl sm:text-4xl lg:text-[2.75rem] font-bold tracking-[0.01em] text-[#183D32] dark:text-[#F9F6F2] leading-tight"
            >
              Build Your Own Makhana Combo
            </h2>
            <p className="font-serif text-base sm:text-lg text-[#4A534B] dark:text-[#D5C4B4]/90 leading-relaxed">
              Your favourite flavours, your perfect combination! Mix, match and enjoy exclusive savings on every combo.
            </p>
          </div>

          {/* Read-only Automatic Location Pricing Indicator (NO manual toggle!) */}
          <div className="shrink-0 space-y-1.5 lg:text-right">
            <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-full bg-white dark:bg-[#192820] border border-[#DEC48C] dark:border-[#C6A15B]/45 text-xs font-semibold text-[#183D32] dark:text-[#F6EFE2] shadow-xs">
              <MapPin className="w-3.5 h-3.5 text-[#8F6C2B] dark:text-[#DFC471] shrink-0" aria-hidden="true" />
              <span>
                {hasVerifiedCity
                  ? isSurat
                    ? `Surat Pricing • ₹${comboTotals.originalUnitPrice} → ₹${comboTotals.comboUnitPrice}/pack`
                    : `${shippingCity} Pricing • ₹${comboTotals.originalUnitPrice} → ₹${comboTotals.comboUnitPrice}/pack`
                  : `₹${comboTotals.originalUnitPrice} → ₹${comboTotals.comboUnitPrice}/pack • ₹${MAKHANA_COMBO_DISCOUNT_PER_PACK} off/pack`}
              </span>
            </div>
            <p className="text-[11px] text-[#5C6058] dark:text-[#D5C4B4]/75">
              {hasVerifiedCity ? (
                'Auto-applied from your saved delivery address'
              ) : (
                <>
                  <Link to="/login" className="font-semibold text-[#183D32] dark:text-[#DFC471] underline">
                    Sign in
                  </Link>{' '}
                  for exact city-based combo pricing at checkout
                </>
              )}
            </p>
          </div>
        </div>

        {/* Combo Size Selector Strip (3, 4, 5, 6 Packs) */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="Choose Makhana combo pack size"
            className="inline-flex flex-wrap items-center gap-2"
          >
            {MAKHANA_COMBO_SIZES.map(size => {
              const totals = getMakhanaComboTotals(size, effectiveIsSurat);
              const active = comboSize === size;
              return (
                <button
                  key={size}
                  role="tab"
                  type="button"
                  aria-selected={active}
                  onClick={() => {
                    setComboSize(size);
                    setFeedback('');
                  }}
                  className={`group inline-flex items-center gap-2 px-4 py-2.5 rounded-full text-xs sm:text-sm font-semibold border transition-all cursor-pointer ${
                    active
                      ? 'bg-[#183D32] text-white border-[#183D32] dark:bg-[#DFC471] dark:text-[#0D0805] dark:border-[#DFC471] shadow-md'
                      : 'bg-white text-[#183D32] border-[#D8D1C3] hover:border-[#C8A96B] dark:bg-[#192820] dark:text-[#F6EFE2] dark:border-[#304237] dark:hover:border-[#DFC471]/60'
                  }`}
                >
                  <span>{size} Packs</span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                      active
                        ? 'bg-[#C8A96B]/25 text-[#F5E2B3] dark:bg-[#183D32]/15 dark:text-[#183D32]'
                        : 'bg-[#FAF3E3] text-[#8F6C2B] dark:bg-[#24382C] dark:text-[#DFC471]'
                    }`}
                  >
                    Save ₹{totals.discountAmount}
                  </span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={handleAutoFillPopularMix}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#245746] dark:text-[#DFC471] hover:underline cursor-pointer"
          >
            <Tag className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Auto-fill {comboSize}-pack mix</span>
          </button>
        </div>

        {/* Main 2-Column Split Card Layout (Signature Combo Showcase + Mix & Match Builder) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
          {/* LEFT CARD: Full Combo Shelf OR Selected Makhana Spotlight View */}
          <motion.div
            initial={shouldReduceMotion ? false : { opacity: 0, y: 16 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
            className="lg:col-span-5 flex flex-col justify-between rounded-3xl border border-[#DEC48C] dark:border-[#C6A15B]/35 bg-[#F4ECD9] dark:bg-[#182920] p-6 sm:p-8 shadow-[0_14px_38px_-20px_rgba(24,61,50,0.28)]"
          >
            {focusedEntry ? (() => {
              const focusedQty = quantities[focusedEntry.cartKey] || 0;
              const focusedStock = stockByKey.get(focusedEntry.cartKey) || {
                maxQty: 6,
                isUnavailable: false,
                isOnDemand: false,
                stockBadge: null,
              };
              const focusedCanAdd =
                !focusedStock.isUnavailable &&
                focusedQty < focusedStock.maxQty &&
                totalSelected < comboSize;
              const focusedDesc =
                (focusedEntry.product.description || '').trim() ||
                (focusedEntry.product.tasteProfile || '').trim() ||
                focusedEntry.flavour.tagline;

              return (
                <>
                  <div className="space-y-4">
                    {/* Top Spotlight Nav */}
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setFocusedCartKey(null)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/90 dark:bg-[#13221A] border border-[#DEC48C] dark:border-[#C6A15B]/40 text-[11px] font-semibold text-[#183D32] dark:text-[#DFC471] hover:bg-[#183D32] hover:text-white dark:hover:bg-[#DFC471] dark:hover:text-[#0D0805] transition-colors cursor-pointer"
                      >
                        <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Back to All Jars</span>
                      </button>
                      <span className="text-[11px] font-mono uppercase tracking-[0.14em] text-[#8F6C2B] dark:text-[#DFC471] font-semibold">
                        100g Jar
                      </span>
                    </div>

                    {/* Hero Jar Spotlight Stage */}
                    <motion.div
                      key={focusedEntry.cartKey}
                      initial={shouldReduceMotion ? false : { opacity: 0, scale: 0.94, y: 8 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                      className="relative rounded-2xl overflow-hidden bg-gradient-to-b from-[#FDF9F0] via-[#F7F0DF] to-[#EFE5CC] dark:from-[#16271E] dark:via-[#122019] dark:to-[#0E1813] border border-[#E2D2AE] dark:border-[#C6A15B]/25 px-6 pt-6 pb-5 flex flex-col items-center"
                    >
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_40%,rgba(255,252,244,0.92)_0%,transparent_66%)] dark:bg-[radial-gradient(ellipse_at_50%_38%,rgba(223,196,113,0.14)_0%,transparent_66%)]"
                      />
                      <div className="relative z-10 h-64 sm:h-80 w-full flex items-end justify-center">
                        <span
                          aria-hidden="true"
                          className="pointer-events-none absolute -bottom-1 left-1/2 -translate-x-1/2 w-40 h-3 rounded-full bg-[#183D32]/30 dark:bg-black/70 blur-[5px]"
                        />
                        <img
                          src={getJarImageUrl(focusedEntry)}
                          alt={focusedEntry.product.name}
                          className="relative z-10 h-full w-auto object-contain select-none drop-shadow-[0_12px_18px_rgba(24,61,50,0.22)]"
                          onError={e => {
                            const img = e.currentTarget;
                            if (img.dataset.fallbackApplied) return;
                            img.dataset.fallbackApplied = '1';
                            img.src =
                              focusedEntry.product.image ||
                              focusedEntry.product.fallbackImage ||
                              DEFAULT_FALLBACK_IMG;
                          }}
                        />
                      </div>
                      <div
                        aria-hidden="true"
                        className="relative z-0 -mt-[3px] h-2.5 w-full rounded-t-[3px] rounded-b-sm bg-gradient-to-b from-[#EDE0C1] via-[#CBB07A] to-[#9E8046] dark:from-[#5D4C2D] dark:via-[#3E321D] dark:to-[#241C10] shadow-[0_6px_14px_-4px_rgba(24,61,50,0.3)]"
                      />
                      {focusedQty > 0 && (
                        <span className="relative z-10 mt-3 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-[#183D32] text-[#F9F6F2] dark:bg-[#DFC471] dark:text-[#0D0805] text-[10px] font-bold">
                          <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                          <span>{focusedQty} selected in your combo</span>
                        </span>
                      )}
                    </motion.div>

                    {/* Quick Flavour Switcher Pills (balanced 2x3 grid) */}
                    <div className="grid grid-cols-3 gap-1.5">
                      {eligibleEntries.map(entry => {
                        const isActive = entry.cartKey === focusedEntry.cartKey;
                        return (
                          <button
                            key={`sw-${entry.cartKey}`}
                            type="button"
                            onClick={() => setFocusedCartKey(entry.cartKey)}
                            className={`px-2 py-1.5 rounded-full text-[11px] font-semibold border transition-colors cursor-pointer truncate text-center ${
                              isActive
                                ? 'bg-[#183D32] text-white border-[#183D32] dark:bg-[#DFC471] dark:text-[#0D0805] dark:border-[#DFC471]'
                                : 'bg-white/80 text-[#183D32] border-[#DEC48C] hover:bg-white dark:bg-[#13221A] dark:text-[#E7DECE] dark:border-[#304237]'
                            }`}
                          >
                            {entry.flavour.label}
                          </button>
                        );
                      })}
                    </div>

                    {/* Selected Flavour Details */}
                    <div className="space-y-2 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-serif text-2xl sm:text-[1.75rem] font-semibold text-[#183D32] dark:text-[#F9F6F2] leading-snug">
                          {focusedEntry.product.name}
                        </h3>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                        <span className="px-2 py-0.5 rounded-full bg-white/80 dark:bg-[#13221A] text-[#6B4E1B] dark:text-[#DFC471] border border-[#DEC48C]/80 dark:border-[#C6A15B]/30">
                          {focusedEntry.weightLabel}
                        </span>
                        {focusedEntry.product.grade && (
                          <span className="px-2 py-0.5 rounded-full bg-white/80 dark:bg-[#13221A] text-[#183D32] dark:text-[#E7DECE] border border-[#DEC48C]/80 dark:border-[#304237]">
                            {focusedEntry.product.grade}
                          </span>
                        )}
                        {focusedEntry.product.origin && (
                          <span className="px-2 py-0.5 rounded-full bg-white/80 dark:bg-[#13221A] text-[#183D32] dark:text-[#E7DECE] border border-[#DEC48C]/80 dark:border-[#304237]">
                            {focusedEntry.product.origin}
                          </span>
                        )}
                        {focusedStock.stockBadge && (
                          <span
                            className={`px-2 py-0.5 rounded-full border ${
                              focusedStock.isUnavailable
                                ? 'bg-[#FCECEB] text-[#B34338] border-[#F2C3BE] dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-500/35'
                                : focusedStock.isOnDemand
                                  ? 'bg-[#FAF3E3] text-[#8F6C2B] border-[#DEC48C] dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-500/35'
                                  : 'bg-[#E7F3EE] text-[#183D32] border-[#B7DEC9] dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-500/35'
                            }`}
                          >
                            {focusedStock.stockBadge}
                          </span>
                        )}
                      </div>
                      <p className="text-xs sm:text-sm text-[#4A534B] dark:text-[#D5C4B4]/90 leading-relaxed">
                        {focusedDesc}
                      </p>
                      {focusedEntry.product.tasteProfile &&
                        focusedEntry.product.tasteProfile.trim() !== focusedDesc && (
                          <div className="pt-1.5 text-[11px] text-[#5C6058] dark:text-[#D5C4B4]/80">
                            <span className="font-semibold text-[#183D32] dark:text-[#DFC471]">Taste Note: </span>
                            <span className="italic">{focusedEntry.product.tasteProfile}</span>
                          </div>
                        )}
                      {Array.isArray(focusedEntry.product.features) &&
                        focusedEntry.product.features.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {focusedEntry.product.features.slice(0, 4).map((feat, idx) => (
                              <span
                                key={`${feat}-${idx}`}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white/75 dark:bg-[#13221A] border border-[#E6D9BD] dark:border-[#304237] text-[10px] font-medium text-[#183D32] dark:text-[#E7DECE]"
                              >
                                <CheckCircle2 className="w-2.5 h-2.5 text-[#245746] dark:text-[#DFC471] shrink-0" />
                                <span>{feat}</span>
                              </span>
                            ))}
                          </div>
                        )}
                    </div>
                  </div>

                  {/* Spotlight Price & Inline Combo Action */}
                  <div className="pt-4 mt-4 border-t border-[#DEC48C]/80 dark:border-[#C6A15B]/25 space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
                      <div className="flex items-baseline gap-2">
                        <span className="text-3xl font-bold text-[#183D32] dark:text-[#DFC471]">
                          {formatINR(comboTotals.comboUnitPrice)}
                        </span>
                        <span className="text-sm text-[#76756D] dark:text-[#B9AFA2] line-through">
                          {formatINR(comboTotals.originalUnitPrice)}
                        </span>
                        <span className="text-[11px] text-[#5C6058] dark:text-[#B9AFA2]">/ 100g</span>
                      </div>
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full bg-[#E7F3EE] text-[#183D32] border border-[#B7DEC9] dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-500/35 text-[11px] font-bold">
                        Save ₹{MAKHANA_COMBO_DISCOUNT_PER_PACK} in combo
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5">
                      <div className="inline-flex items-center rounded-full bg-white dark:bg-[#13221A] border border-[#D8D1C3] dark:border-[#34483C] shrink-0">
                        <button
                          type="button"
                          disabled={focusedQty <= 0}
                          onClick={() => handleAdjust(focusedEntry.cartKey, -1)}
                          aria-label={`Remove 1 ${focusedEntry.flavour.label}`}
                          className="w-9 h-9 rounded-l-full flex items-center justify-center text-[#183D32] dark:text-[#F6EFE2] hover:bg-[#EFEBE2] dark:hover:bg-[#2B3D32] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                        >
                          <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <span className="w-8 text-center text-sm font-bold text-[#183D32] dark:text-[#F9F6F2] tabular-nums">
                          {focusedQty}
                        </span>
                        <button
                          type="button"
                          disabled={!focusedCanAdd}
                          onClick={() => handleAdjust(focusedEntry.cartKey, 1)}
                          aria-label={`Add 1 ${focusedEntry.flavour.label}`}
                          className="w-9 h-9 rounded-r-full flex items-center justify-center text-[#183D32] dark:text-[#DFC471] hover:bg-[#EFEBE2] dark:hover:bg-[#2B3D32] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={!focusedCanAdd}
                        onClick={() => handleAdjust(focusedEntry.cartKey, 1)}
                        className="flex-1 py-2.5 px-4 rounded-full bg-[#183D32] hover:bg-[#245746] text-white dark:bg-[#DFC471] dark:hover:bg-[#E7D088] dark:text-[#0D0805] text-xs font-bold uppercase tracking-wider disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
                      >
                        {focusedStock.isUnavailable
                          ? focusedStock.stockBadge || 'Out of Stock'
                          : totalSelected >= comboSize
                            ? `Combo Full (${comboSize}/${comboSize})`
                            : focusedQty >= focusedStock.maxQty
                              ? `Max Stock (${focusedStock.maxQty})`
                              : `+ Add to ${comboSize}-Pack Combo`}
                      </button>
                    </div>
                  </div>
                </>
              );
            })() : (
            <>
            <div className="space-y-5">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#183D32] text-[#F5E2B3] dark:bg-[#DFC471]/20 dark:text-[#DFC471] text-[10px] font-bold uppercase tracking-[0.18em]">
                  Best Value • {comboSize * 100}g Pack
                </span>
                <span className="text-[11px] font-semibold text-[#8F6C2B] dark:text-[#DFC471] tabular-nums">
                  Flat ₹{MAKHANA_COMBO_DISCOUNT_PER_PACK} off / pack
                </span>
              </div>

              {/* Luxury Apothecary Shelf Display — normalized jars, realistic shadows & champagne-gold shelf ledges */}
              {(() => {
                const shelfItems: Array<
                  | { kind: 'jar'; key: string; entry: EligibleMakhanaProductEntry<CatalogProduct>; copyIndex: number; totalOfFlavour: number }
                  | { kind: 'empty'; key: string }
                > = [
                  ...showcasePreviewJars.map(slot => ({ kind: 'jar' as const, ...slot })),
                  ...Array.from({ length: emptySlotCount }).map((_, idx) => ({
                    kind: 'empty' as const,
                    key: `empty-${idx}`,
                  })),
                ];

                const rows: typeof shelfItems[] =
                  shelfItems.length <= 3
                    ? [shelfItems]
                    : shelfItems.length === 4
                      ? [shelfItems.slice(0, 2), shelfItems.slice(2, 4)]
                      : [shelfItems.slice(0, 3), shelfItems.slice(3)];

                const jarHeightClass =
                  rows.length === 1
                    ? 'h-44 sm:h-52'
                    : shelfItems.length === 4
                      ? 'h-36 sm:h-40'
                      : 'h-32 sm:h-36';

                return (
                  <div className="relative rounded-2xl overflow-hidden bg-gradient-to-b from-[#FDF9F0] via-[#F7F0DF] to-[#EFE5CC] dark:from-[#16271E] dark:via-[#122019] dark:to-[#0E1813] border border-[#E2D2AE] dark:border-[#C6A15B]/25 px-4 sm:px-6 pt-4 pb-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] dark:shadow-[inset_0_1px_0_rgba(223,196,113,0.12)]">
                    {/* Soft Warm Gallery Spotlight */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_50%_38%,rgba(255,252,244,0.85)_0%,transparent_66%)] dark:bg-[radial-gradient(ellipse_at_50%_36%,rgba(223,196,113,0.11)_0%,transparent_68%)]"
                    />

                    <div className="relative z-10 flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.18em] text-[#7D5A1C] dark:text-[#DFC471]/85 mb-4">
                      <span>
                        {selectedJarSlots.length > 0
                          ? `Your Selected Combo (${selectedJarSlots.length} / ${comboSize})`
                          : `Preview • ${showcasePreviewJars.length} Signature Jars`}
                      </span>
                      <span>100g Each</span>
                    </div>

                    <div className="relative z-10 space-y-5">
                      {rows.map((row, rowIdx) => (
                        <div key={`shelf-${rowIdx}`} className="relative">
                          {/* Jars Row */}
                          <div
                            className={`flex items-end justify-center ${
                              row.length <= 2 ? 'gap-6 sm:gap-9' : 'gap-2.5 sm:gap-4'
                            }`}
                          >
                            {row.map(item => {
                              if (item.kind === 'empty') {
                                return (
                                  <div
                                    key={item.key}
                                    className="flex flex-col items-center flex-1 max-w-[116px]"
                                    aria-hidden="true"
                                  >
                                    <div className={`${jarHeightClass} w-full flex flex-col items-center justify-end pb-1`}>
                                      <div className="w-[54%] h-3 rounded-t-md border-2 border-b-0 border-dashed border-[#B9985A]/75 dark:border-[#DFC471]/40 bg-[#EADDBB]/40 dark:bg-[#1E3126]/45" />
                                      <div className="w-[68%] flex-1 max-h-[82%] rounded-xl border-2 border-dashed border-[#B9985A]/75 dark:border-[#DFC471]/40 bg-[#F4EAD2]/65 dark:bg-[#1D2F25]/55 flex items-center justify-center">
                                        <Plus className="w-5 h-5 text-[#8F6C2B]/70 dark:text-[#DFC471]/60" />
                                      </div>
                                    </div>
                                  </div>
                                );
                              }

                              return (
                                <motion.button
                                  key={item.key}
                                  type="button"
                                  layout
                                  onClick={() => setFocusedCartKey(item.entry.cartKey)}
                                  title={`View ${item.entry.product.name} details`}
                                  aria-label={`View ${item.entry.product.name} details`}
                                  initial={shouldReduceMotion ? false : { opacity: 0, y: 10, scale: 0.94 }}
                                  animate={{ opacity: 1, y: 0, scale: 1 }}
                                  transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                                  className="relative flex flex-col items-center flex-1 max-w-[126px] group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[#183D32] dark:focus-visible:ring-[#DFC471] rounded-xl"
                                >
                                  <div className={`relative w-full flex items-end justify-center ${jarHeightClass}`}>
                                    {/* Realistic contact shadow on shelf surface */}
                                    <span
                                      aria-hidden="true"
                                      className="pointer-events-none absolute -bottom-1 left-1/2 -translate-x-1/2 w-[72%] h-2.5 rounded-full bg-[#183D32]/28 dark:bg-black/65 blur-[4px]"
                                    />
                                    <img
                                      src={getJarImageUrl(item.entry)}
                                      alt={item.entry.product.name}
                                      loading="lazy"
                                      className="relative z-10 h-full w-auto max-w-full object-contain transition-transform duration-300 group-hover:-translate-y-1.5 group-hover:scale-[1.03] select-none drop-shadow-[0_6px_10px_rgba(24,61,50,0.18)]"
                                      onError={e => {
                                        const img = e.currentTarget;
                                        if (img.dataset.fallbackApplied) return;
                                        img.dataset.fallbackApplied = '1';
                                        img.src =
                                          item.entry.product.image ||
                                          item.entry.product.fallbackImage ||
                                          DEFAULT_FALLBACK_IMG;
                                      }}
                                    />
                                    {selectedJarSlots.length > 0 && (
                                      <span className="sr-only">
                                        {item.entry.flavour.label} jar {item.copyIndex} of {item.totalOfFlavour}
                                      </span>
                                    )}
                                  </div>
                                </motion.button>
                              );
                            })}
                          </div>

                          {/* Warm Champagne-Gold / Timber Display Shelf Ledge */}
                          <div aria-hidden="true" className="relative z-0 -mt-[3px]">
                            <div className="h-2.5 w-full rounded-t-[3px] rounded-b-sm bg-gradient-to-b from-[#EDE0C1] via-[#CBB07A] to-[#9E8046] dark:from-[#5D4C2D] dark:via-[#3E321D] dark:to-[#241C10] shadow-[0_6px_14px_-4px_rgba(24,61,50,0.28)] dark:shadow-[0_8px_18px_-4px_rgba(0,0,0,0.75)]" />
                          </div>

                          {/* Clean Editorial Labels Aligned Directly Below Each Jar */}
                          <div
                            className={`mt-2 flex items-start justify-center ${
                              row.length <= 2 ? 'gap-6 sm:gap-9' : 'gap-2.5 sm:gap-4'
                            }`}
                          >
                            {row.map(item => (
                              <div
                                key={`lbl-${item.key}`}
                                className="flex-1 max-w-[126px] text-center"
                              >
                                {item.kind === 'empty' ? (
                                  <span className="text-[10px] font-medium tracking-wide text-[#8A6D35]/80 dark:text-[#A9A295]">
                                    Pick Flavour
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => setFocusedCartKey(item.entry.cartKey)}
                                    className="inline-flex items-center justify-center gap-1 text-[11px] font-semibold tracking-tight text-[#183D32] dark:text-[#F6EFE2] hover:text-[#8F6C2B] dark:hover:text-[#DFC471] leading-tight cursor-pointer transition-colors"
                                  >
                                    <span
                                      aria-hidden="true"
                                      className="w-1.5 h-1.5 rounded-full bg-[#B99225] dark:bg-[#DFC471] shrink-0"
                                    />
                                    <span className="truncate">{item.entry.flavour.label}</span>
                                  </button>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              <div className="space-y-1.5">
                <h3 className="font-serif text-2xl sm:text-[1.75rem] font-semibold text-[#183D32] dark:text-[#F9F6F2] leading-snug">
                  Signature {comboSize}-Pack Combo
                </h3>
                <p className="text-xs sm:text-sm text-[#4A534B] dark:text-[#D5C4B4]/90 leading-relaxed">
                  {summaryLabel}
                </p>
                <p className="text-[11px] text-[#8F6C2B] dark:text-[#DFC471]/85 font-medium">
                  Click any Makhana jar to view its flavour spotlight &amp; details.
                </p>
              </div>
            </div>

            <div className="pt-5 mt-5 border-t border-[#DEC48C]/80 dark:border-[#C6A15B]/25 space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
                <div className="flex items-baseline gap-2.5">
                  <span className="text-3xl sm:text-4xl font-bold text-[#183D32] dark:text-[#DFC471]">
                    {formatINR(comboTotals.finalTotal)}
                  </span>
                  <span className="text-sm sm:text-base text-[#76756D] dark:text-[#B9AFA2] line-through">
                    {formatINR(comboTotals.originalTotal)}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#E7F3EE] text-[#183D32] border border-[#B7DEC9] dark:bg-emerald-950/70 dark:text-emerald-300 dark:border-emerald-500/35 text-xs font-bold">
                  You Save {formatINR(comboTotals.discountAmount)}
                </span>
              </div>

              <p className="text-[11px] text-[#5C6058] dark:text-[#D5C4B4]/75">
                {formatINR(comboTotals.comboUnitPrice)} per 100g pack (was {formatINR(comboTotals.originalUnitPrice)}) • Delivery charges calculated at checkout.
              </p>
            </div>
            </>
            )}
          </motion.div>

          {/* RIGHT CARD: Interactive Mix & Match Builder */}
          <motion.div
            initial={shouldReduceMotion ? false : { opacity: 0, y: 16 }}
            whileInView={{ opacity: 1, y: 0 }}
            viewport={{ once: true, amount: 0.2 }}
            transition={{ duration: 0.45, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
            className="lg:col-span-7 flex flex-col justify-between rounded-3xl border border-[#DFD7C8] dark:border-[#2E3F35] bg-white dark:bg-[#17211B] p-5 sm:p-7 shadow-[0_14px_38px_-22px_rgba(24,61,50,0.22)]"
          >
            <div className="space-y-4">
              {/* Builder Card Header + Progress Bar */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[10px] font-mono uppercase tracking-[0.22em] text-[#8F6C2B] dark:text-[#DFC471] font-semibold">
                      Mix &amp; Match • Any {comboSize} Packs
                    </p>
                    <h3 className="font-serif text-xl sm:text-2xl font-semibold text-[#183D32] dark:text-[#F9F6F2]">
                      Build Your {comboSize}-Pack Combo
                    </h3>
                  </div>
                  {totalSelected > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuantities({});
                        setFeedback('');
                      }}
                      className="text-[11px] font-semibold text-[#8F6C2B] dark:text-[#DFC471] hover:underline cursor-pointer"
                    >
                      Reset selection
                    </button>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-semibold tabular-nums">
                    <span className="text-[#183D32] dark:text-[#F6EFE2]">
                      {totalSelected} / {comboSize} selected
                    </span>
                    <span className="text-[#5C6058] dark:text-[#B9AFA2]">
                      {comboSize * 100}g when full
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-valuenow={totalSelected}
                    aria-valuemin={0}
                    aria-valuemax={comboSize}
                    className="h-2.5 w-full rounded-full bg-[#EFEBE2] dark:bg-[#233229] overflow-hidden border border-[#E2DDD2] dark:border-[#304237]"
                  >
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${
                        isComplete
                          ? 'bg-[#183D32] dark:bg-[#DFC471]'
                          : 'bg-[#C8A96B]'
                      }`}
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* 6 Flavoured Makhana Selector Rows */}
              <div className="divide-y divide-[#EFEBE2] dark:divide-[#26362C]">
                {eligibleEntries.map(entry => {
                  const qty = quantities[entry.cartKey] || 0;
                  const stockInfo = stockByKey.get(entry.cartKey) || {
                    maxQty: 6,
                    isUnavailable: false,
                    isOnDemand: false,
                    stockBadge: null,
                  };
                  const canIncrement =
                    !stockInfo.isUnavailable &&
                    qty < stockInfo.maxQty &&
                    totalSelected < comboSize;

                  return (
                    <div
                      key={entry.cartKey}
                      className={`py-3 flex items-center justify-between gap-3 transition-colors rounded-xl px-2 -mx-2 ${
                        focusedCartKey === entry.cartKey
                          ? 'bg-[#FAF3E3] dark:bg-[#DFC471]/12 ring-1 ring-[#C8A96B]/60'
                          : qty > 0
                            ? 'bg-[#FAF3E3]/70 dark:bg-[#DFC471]/8'
                            : 'hover:bg-[#FAF8F3] dark:hover:bg-[#1D2A22]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setFocusedCartKey(prev =>
                            prev === entry.cartKey ? null : entry.cartKey
                          )
                        }
                        title={`View ${entry.product.name} in spotlight`}
                        className="flex items-center gap-3 min-w-0 text-left flex-1 cursor-pointer focus:outline-none"
                      >
                        <div className="relative w-12 h-14 sm:w-14 sm:h-16 rounded-xl p-1 overflow-hidden bg-[#FAF6EC] dark:bg-[#24342B] border border-[#E6DBC4] dark:border-[#33463B] shrink-0 flex items-center justify-center">
                          <img
                            src={getJarImageUrl(entry)}
                            alt={entry.product.name}
                            loading="lazy"
                            className="h-full w-auto object-contain drop-shadow-[0_4px_6px_rgba(24,61,50,0.2)]"
                            onError={e => {
                              const img = e.currentTarget;
                              if (img.dataset.fallbackApplied) return;
                              img.dataset.fallbackApplied = '1';
                              img.src =
                                entry.product.image ||
                                entry.product.fallbackImage ||
                                DEFAULT_FALLBACK_IMG;
                            }}
                          />
                          {qty > 0 && (
                            <span className="absolute -top-0.5 -right-0.5 min-w-[20px] h-5 px-1 rounded-bl-lg bg-[#183D32] text-[#F9F6F2] dark:bg-[#DFC471] dark:text-[#0D0805] text-[10px] font-bold flex items-center justify-center tabular-nums">
                              {qty}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-semibold text-[#183D32] dark:text-[#F9F6F2] truncate">
                              {entry.flavour.label}
                            </span>
                            <span className="px-1.5 py-0.5 rounded bg-[#F5F1E8] dark:bg-[#24342B] text-[#6B4E1B] dark:text-[#DFC471] text-[10px] font-semibold">
                              100g
                            </span>
                            {stockInfo.stockBadge && (
                              <span
                                className={`text-[10px] font-semibold ${
                                  stockInfo.isUnavailable
                                    ? 'text-[#B34338] dark:text-rose-400'
                                    : stockInfo.isOnDemand
                                      ? 'text-[#8F6C2B] dark:text-amber-300'
                                      : stockInfo.stockBadge.startsWith('Only')
                                        ? 'text-[#B34338] dark:text-amber-300'
                                        : 'text-[#245746] dark:text-emerald-400'
                                }`}
                              >
                                • {stockInfo.stockBadge}
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 text-xs tabular-nums mt-0.5">
                            <span className="font-bold text-[#183D32] dark:text-[#DFC471]">
                              {formatINR(comboTotals.comboUnitPrice)}
                            </span>
                            <span className="text-[#888B83] dark:text-[#9FA89F] line-through text-[11px]">
                              {formatINR(comboTotals.originalUnitPrice)}
                            </span>
                            <span className="text-[11px] text-[#5C6058] dark:text-[#B9AFA2] hidden sm:inline">
                              • {entry.flavour.tagline}
                            </span>
                          </div>
                        </div>
                      </button>

                      {/* Stepper */}
                      <div className="inline-flex items-center rounded-full bg-[#FAF8F3] dark:bg-[#223128] border border-[#D8D1C3] dark:border-[#34483C] shrink-0">
                        <button
                          type="button"
                          disabled={qty <= 0}
                          onClick={() => handleAdjust(entry.cartKey, -1)}
                          aria-label={`Remove 1 ${entry.flavour.label} 100g pack`}
                          className="w-8 h-8 sm:w-9 sm:h-9 rounded-l-full flex items-center justify-center text-[#183D32] dark:text-[#F6EFE2] hover:bg-[#EFEBE2] dark:hover:bg-[#2B3D32] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
                        >
                          <Minus className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                        <span className="w-7 text-center text-xs sm:text-sm font-bold text-[#183D32] dark:text-[#F9F6F2] tabular-nums">
                          {qty}
                        </span>
                        <button
                          type="button"
                          disabled={!canIncrement}
                          onClick={() => handleAdjust(entry.cartKey, 1)}
                          aria-label={`Add 1 ${entry.flavour.label} 100g pack`}
                          className="w-8 h-8 sm:w-9 sm:h-9 rounded-r-full flex items-center justify-center text-[#183D32] dark:text-[#DFC471] hover:bg-[#EFEBE2] dark:hover:bg-[#2B3D32] disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed transition-colors"
                        >
                          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Pricing Summary + Actions */}
            <div className="pt-4 mt-4 border-t border-[#E6DBC4] dark:border-[#2E3F35] space-y-3.5">
              <div className="p-3.5 rounded-2xl bg-[#FAF8F3] dark:bg-[#1D2B22] border border-[#E6DBC4] dark:border-[#304237] space-y-1.5 text-xs tabular-nums">
                <div className="flex justify-between text-[#5C6058] dark:text-[#D5C4B4]/85">
                  <span>Selected Pack Quantity</span>
                  <span className="font-semibold text-[#183D32] dark:text-[#F9F6F2]">
                    {totalSelected} / {comboSize} packs ({totalSelected * 100}g)
                  </span>
                </div>
                <div className="flex justify-between text-[#5C6058] dark:text-[#D5C4B4]/85">
                  <span>Original Total Price</span>
                  <span className={isComplete ? 'line-through' : ''}>
                    {formatINR(comboTotals.originalTotal)}
                  </span>
                </div>
                <div className="flex justify-between text-[#245746] dark:text-emerald-300 font-semibold">
                  <span>Combo Discount ({comboSize} × ₹{MAKHANA_COMBO_DISCOUNT_PER_PACK})</span>
                  <span>-{formatINR(comboTotals.discountAmount)}</span>
                </div>
                <div className="flex justify-between items-center pt-1.5 border-t border-[#E6DBC4] dark:border-[#304237]">
                  <span className="font-bold text-sm text-[#183D32] dark:text-[#F9F6F2]">
                    Final Combo Price
                  </span>
                  <span className="font-bold text-lg text-[#183D32] dark:text-[#DFC471]">
                    {formatINR(isComplete ? comboTotals.finalTotal : totalSelected * comboTotals.comboUnitPrice)}
                  </span>
                </div>
                <div className="text-[11px] font-semibold text-[#8F6C2B] dark:text-[#DFC471]">
                  {isComplete
                    ? `Total amount saved: ${formatINR(comboTotals.discountAmount)} — ready to add!`
                    : `Select ${remainingToSelect} more pack${remainingToSelect === 1 ? '' : 's'} to unlock ${formatINR(comboTotals.discountAmount)} savings.`}
                </div>
              </div>

              {feedback && (
                <div
                  role="status"
                  className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#E7F3EE] dark:bg-emerald-950/70 border border-[#B7DEC9] dark:border-emerald-500/40 text-xs font-semibold text-[#183D32] dark:text-emerald-200"
                >
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-[#245746] dark:text-emerald-400" />
                  <span>{feedback}</span>
                </div>
              )}

              <button
                type="button"
                disabled={!isComplete}
                onClick={() => handleSubmitCombo(false)}
                className="w-full py-3.5 px-6 rounded-full inline-flex items-center justify-center gap-2 text-xs sm:text-sm font-bold bg-[#183D32] hover:bg-[#245746] text-white dark:bg-[#DFC471] dark:hover:bg-[#E7D088] dark:text-[#0D0805] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors shadow-md"
              >
                <ShoppingBag className="w-4 h-4" aria-hidden="true" />
                <span>Add Combo to Cart</span>
              </button>
            </div>
          </motion.div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#5C6058] dark:text-[#B9AFA2]">
          <span>
            Individual packs are added directly to your cart so inventory updates accurately for every flavour. Final delivery &amp; GST are calculated at checkout.
          </span>
          <button
            type="button"
            onClick={onNavigateToCatalog}
            className="font-semibold text-[#183D32] dark:text-[#DFC471] hover:underline cursor-pointer"
          >
            Browse full catalog →
          </button>
        </div>
      </div>
    </section>
  );
}
