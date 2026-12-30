import { parseWeightGrams } from './catalogSeed.ts';

export const MAKHANA_COMBO_SIZES = [3, 4, 5, 6] as const;
export type MakhanaComboSize = (typeof MAKHANA_COMBO_SIZES)[number];

export const MAKHANA_COMBO_MIN_PACKS = 3;
export const MAKHANA_COMBO_DISCOUNT_PER_PACK = 10;
export const MAKHANA_COMBO_SURAT_UNIT_PRICE = 180;
export const MAKHANA_COMBO_NON_SURAT_UNIT_PRICE = 240;

export interface MakhanaFlavourSpec {
  slug: 'peri-peri' | 'pudina' | 'salt-pepper' | 'cream-onion' | 'tangy-tomato' | 'mix-masala';
  label: string;
  tagline: string;
  pattern: RegExp;
}

export const MAKHANA_COMBO_FLAVOURS: readonly MakhanaFlavourSpec[] = [
  {
    slug: 'peri-peri',
    label: 'Peri Peri',
    tagline: 'Fiery chilli-citrus roast',
    pattern: /peri[\s-]*peri/i,
  },
  {
    slug: 'pudina',
    label: 'Pudina',
    tagline: 'Crisp garden mint zing',
    pattern: /\bpudina\b|\bmint\b/i,
  },
  {
    slug: 'salt-pepper',
    label: 'Salt & Pepper',
    tagline: 'Classic cracked peppercorn',
    pattern: /salt\s*(?:&|and|\+)?\s*pepper/i,
  },
  {
    slug: 'cream-onion',
    label: 'Cream & Onion',
    tagline: 'Silky roasted herb crunch',
    pattern: /cream\s*(?:&|and|\+)?\s*onion/i,
  },
  {
    slug: 'tangy-tomato',
    label: 'Tangy Tomato',
    tagline: 'Sun-ripened tangy spice',
    pattern: /tangy\s*tomato|\btomato\b/i,
  },
  {
    slug: 'mix-masala',
    label: 'Mix Masala',
    tagline: 'Heritage Indian masala blend',
    pattern: /mix(?:ed)?\s*masala/i,
  },
] as const;

export interface MakhanaComboUnitPricing {
  isSurat: boolean;
  originalUnitPrice: number;
  comboUnitPrice: number;
  discountPerPack: number;
}

export function getMakhanaComboUnitPricing(isSurat: boolean): MakhanaComboUnitPricing {
  const originalUnitPrice = isSurat
    ? MAKHANA_COMBO_SURAT_UNIT_PRICE
    : MAKHANA_COMBO_NON_SURAT_UNIT_PRICE;
  return {
    isSurat,
    originalUnitPrice,
    comboUnitPrice: originalUnitPrice - MAKHANA_COMBO_DISCOUNT_PER_PACK,
    discountPerPack: MAKHANA_COMBO_DISCOUNT_PER_PACK,
  };
}

export function getMakhanaComboTotals(packCount: number, isSurat: boolean) {
  const safeCount = Math.max(0, Math.floor(Number(packCount) || 0));
  const { originalUnitPrice, comboUnitPrice, discountPerPack } = getMakhanaComboUnitPricing(isSurat);
  const qualifies = safeCount >= MAKHANA_COMBO_MIN_PACKS;
  const originalTotal = safeCount * originalUnitPrice;
  const discountAmount = qualifies ? safeCount * discountPerPack : 0;
  const finalTotal = Math.max(0, originalTotal - discountAmount);
  return {
    packCount: safeCount,
    qualifies,
    originalUnitPrice,
    comboUnitPrice,
    discountPerPack,
    originalTotal,
    discountAmount,
    finalTotal,
  };
}

export function isMakhanaProduct(product: {
  id?: string | null;
  name?: string | null;
  subtitle?: string | null;
  category?: string | null;
  categoryId?: string | null;
}): boolean {
  const haystack = [
    product?.name,
    product?.subtitle,
    product?.category,
    product?.categoryId,
    product?.id,
  ]
    .filter(Boolean)
    .join(' ');
  return /makhana|fox\s*nut|lotus\s*seed/i.test(haystack);
}

export function matchMakhanaFlavour(product: {
  id?: string | null;
  name?: string | null;
  subtitle?: string | null;
  category?: string | null;
  categoryId?: string | null;
}): MakhanaFlavourSpec | null {
  if (!isMakhanaProduct(product)) return null;
  const target = [product?.name, product?.subtitle, product?.id].filter(Boolean).join(' ');
  for (const spec of MAKHANA_COMBO_FLAVOURS) {
    if (spec.pattern.test(target)) return spec;
  }
  return null;
}

export function isHundredGramWeightLabel(weightLabel?: string | null, fallbackName?: string | null): boolean {
  if (weightLabel) {
    const g = parseWeightGrams(String(weightLabel));
    if (g === 100) return true;
  }
  if (fallbackName) {
    if (/(?:^|\s|\(|-)100\s*(?:g|gm|gms|gram|grams)(?:\b|\))/i.test(String(fallbackName))) {
      return true;
    }
  }
  return false;
}

export interface EligibleMakhanaProductEntry<TProduct = any, TVariant = any> {
  flavour: MakhanaFlavourSpec;
  product: TProduct;
  variant: TVariant | null;
  variantId: string | null;
  weightLabel: string;
  cartKey: string;
}

export function resolveMakhana100gVariant<TVariant extends { id?: string; weightLabel?: string; active?: boolean }>(
  product: { name?: string | null; weightLabel?: string | null; weightVariants?: TVariant[] | null; variants?: TVariant[] | null }
): { variant: TVariant | null; weightLabel: string | null } {
  const variantList: TVariant[] = Array.isArray(product?.weightVariants)
    ? product.weightVariants
    : Array.isArray(product?.variants)
      ? product.variants
      : [];

  const activeVariants = variantList.filter(v => v && v.active !== false);
  const v100 = activeVariants.find(v => isHundredGramWeightLabel(v.weightLabel));
  if (v100) {
    return { variant: v100, weightLabel: String(v100.weightLabel || '100g') };
  }

  // Fallback when product itself is a single 100g pack without separate variants
  if (isHundredGramWeightLabel(product?.weightLabel, product?.name)) {
    return { variant: null, weightLabel: String(product?.weightLabel || '100g') };
  }

  return { variant: null, weightLabel: null };
}

/**
 * Matches real published catalog products against the 6 canonical 100g flavoured Makhana flavours.
 * Never invents or duplicates products.
 */
export function getEligibleMakhanaProducts<TProduct extends Record<string, any>>(
  products: TProduct[]
): EligibleMakhanaProductEntry<TProduct>[] {
  const bySlug = new Map<string, EligibleMakhanaProductEntry<TProduct>>();

  for (const product of products) {
    if (!product || product.status === 'draft') continue;
    const flavour = matchMakhanaFlavour(product);
    if (!flavour || bySlug.has(flavour.slug)) continue;

    const { variant, weightLabel } = resolveMakhana100gVariant(product);
    if (!weightLabel) continue;

    const variantId = variant?.id ? String(variant.id) : null;
    const cartKey = variantId ? `${product.id}::${variantId}` : String(product.id);
    bySlug.set(flavour.slug, {
      flavour,
      product,
      variant,
      variantId,
      weightLabel,
      cartKey,
    });
  }

  return MAKHANA_COMBO_FLAVOURS.map(spec => bySlug.get(spec.slug)).filter(
    (entry): entry is EligibleMakhanaProductEntry<TProduct> => Boolean(entry)
  );
}

export interface MakhanaComboLineInput {
  key: string;
  product: {
    id?: string | null;
    name?: string | null;
    subtitle?: string | null;
    category?: string | null;
    categoryId?: string | null;
    weightLabel?: string | null;
  };
  weightLabel?: string | null;
  quantity: number;
}

export interface MakhanaComboEvaluation {
  isComboActive: boolean;
  isSurat: boolean;
  eligiblePackCount: number;
  eligibleKeys: Set<string>;
  originalUnitPrice: number;
  comboUnitPrice: number;
  discountPerPack: number;
  originalTotal: number;
  discountAmount: number;
  finalTotal: number;
  flavours: Array<{ key: string; flavour: string; quantity: number }>;
}

/**
 * Authoritative combo calculator used by BOTH CartDrawer and POST /api/orders.
 * Sums all eligible 100g flavoured Makhana packs ONCE so combo discounts can never double-apply.
 */
export function evaluateMakhanaCombo(
  lines: MakhanaComboLineInput[],
  isSurat: boolean
): MakhanaComboEvaluation {
  const { originalUnitPrice, comboUnitPrice, discountPerPack } = getMakhanaComboUnitPricing(isSurat);
  const eligibleKeys = new Set<string>();
  const flavours: Array<{ key: string; flavour: string; quantity: number }> = [];
  let eligiblePackCount = 0;

  for (const line of lines) {
    const qty = Math.floor(Number(line.quantity) || 0);
    if (qty <= 0) continue;
    const flavour = matchMakhanaFlavour(line.product);
    if (!flavour) continue;
    if (!isHundredGramWeightLabel(line.weightLabel || line.product.weightLabel, line.product.name)) {
      continue;
    }
    eligibleKeys.add(line.key);
    eligiblePackCount += qty;
    flavours.push({ key: line.key, flavour: flavour.label, quantity: qty });
  }

  const isComboActive = eligiblePackCount >= MAKHANA_COMBO_MIN_PACKS;
  const originalTotal = eligiblePackCount * originalUnitPrice;
  const discountAmount = isComboActive ? eligiblePackCount * discountPerPack : 0;
  const finalTotal = Math.max(0, originalTotal - discountAmount);

  return {
    isComboActive,
    isSurat,
    eligiblePackCount,
    eligibleKeys: isComboActive ? eligibleKeys : new Set<string>(),
    originalUnitPrice,
    comboUnitPrice,
    discountPerPack,
    originalTotal,
    discountAmount,
    finalTotal,
    flavours,
  };
}
