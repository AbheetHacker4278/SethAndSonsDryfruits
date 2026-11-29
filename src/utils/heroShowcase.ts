import type { CatalogProduct } from '../data/products';
import type { PublicCategory } from '../services/api';

export interface HeroShowcaseProduct {
  productId: string;
  name: string;
  categoryKey: string;
  categoryLabel: string;
  origin: string;
  caption: string;
  price: number;
  unitLabel: string;
  comparisonCost: number;
  image: string;
  fallbackImage: string;
}

export interface HeroCategoryGroup {
  categoryKey: string;
  categoryLabel: string;
  topProduct: HeroShowcaseProduct;
  variants: HeroShowcaseProduct[];
}

interface TargetCategorySpec {
  key: string;
  label: string;
  catIds: string[];
  includeTokens: string[];
  excludeTokens: string[];
  preferEdible?: boolean;
}

const HERO_TARGET_CATEGORIES: TargetCategorySpec[] = [
  {
    key: 'almonds',
    label: 'Almonds',
    catIds: ['cat_almonds'],
    includeTokens: ['badam', 'almond'],
    excludeTokens: ['oil', 'rogan', 'cream', 'soap', 'scrub', 'attar'],
  },
  {
    key: 'cashew',
    label: 'Cashew',
    catIds: ['cat_cashews'],
    includeTokens: ['kaju', 'cashew'],
    excludeTokens: ['oil', 'cream', 'soap', 'scrub', 'attar'],
  },
  {
    key: 'pista',
    label: 'Pista',
    catIds: ['cat_pistachios'],
    includeTokens: ['pista', 'pistachio'],
    excludeTokens: ['oil', 'cream', 'soap', 'scrub', 'attar'],
  },
  {
    key: 'kishmish',
    label: 'Kishmish',
    catIds: ['cat_raisins'],
    includeTokens: ['kishmish', 'raisin', 'munaka', 'munakka'],
    excludeTokens: ['oil', 'cream', 'soap', 'scrub', 'attar'],
  },
  {
    key: 'kesar',
    label: 'Kesar',
    catIds: ['cat_saffron', 'cat_kesar'],
    includeTokens: ['kesar', 'saffron', 'mongra'],
    excludeTokens: [
      'badam',
      'almond',
      'honey',
      'oil',
      'cream',
      'soap',
      'scrub',
      'attar',
      'shilajit',
      'tea',
      'kahwa',
    ],
  },
  {
    key: 'anjeer',
    label: 'Anjeer',
    catIds: ['cat_figs'],
    includeTokens: ['anjeer', 'fig'],
    excludeTokens: ['oil', 'cream', 'soap', 'scrub', 'attar'],
  },
  {
    key: 'walnuts',
    label: 'Walnuts',
    catIds: ['cat_walnuts'],
    includeTokens: ['akhrot', 'walnut'],
    excludeTokens: ['oil', 'cracker', 'wood', 'cream', 'soap', 'scrub', 'attar'],
  },
];

export function normalizeProductImageUrl(url?: string): string {
  const clean = typeof url === 'string' ? url.trim() : '';
  if (!clean) return '/assets/products/hero_poster-1200.webp';
  if (clean.startsWith('/assets/') && clean.endsWith('.jpg')) {
    return clean.replace(/\.jpg$/i, '.webp');
  }
  return clean;
}

function getUnitDisplayLabel(product: CatalogProduct): string {
  if (product.weightLabel && product.weightLabel.trim()) {
    return product.weightLabel.trim();
  }
  if (product.unit === 'gram') return 'g';
  if (product.unit === 'ml') return '100ml';
  if (product.unit === 'piece') return 'piece';
  return 'kg';
}

/**
 * Compares products by their actual selling cost in INR (product price or highest active pack variant price).
 */
export function getProductComparisonCost(product: CatalogProduct): number {
  let maxCost = Number(product.price) || 0;

  if (Array.isArray(product.weightVariants)) {
    for (const v of product.weightVariants) {
      if (v.active === false) continue;
      const selling = Number(v.sellingPrice) || 0;
      if (selling > maxCost) maxCost = selling;
    }
  }

  return maxCost;
}

function matchesTargetCategory(
  product: CatalogProduct,
  spec: TargetCategorySpec,
  categoryNameById: Map<string, string>
): boolean {
  const nameAndId = `${product.id} ${product.name}`.toLowerCase();
  const catLabel = (
    (product.categoryId && categoryNameById.get(product.categoryId)) ||
    product.categoryName ||
    ''
  ).toLowerCase();

  if (spec.excludeTokens.some(tok => nameAndId.includes(tok))) {
    return false;
  }

  if (product.categoryId && spec.catIds.includes(product.categoryId)) {
    return true;
  }

  if (catLabel && spec.includeTokens.some(tok => catLabel.includes(tok))) {
    return true;
  }

  if (spec.key === 'kesar' && product.category === 'saffron') {
    return spec.includeTokens.some(tok => nameAndId.includes(tok));
  }

  return spec.includeTokens.some(tok => nameAndId.includes(tok));
}

function toHeroShowcaseProduct(
  product: CatalogProduct,
  spec: TargetCategorySpec
): HeroShowcaseProduct {
  const normalizedImage = normalizeProductImageUrl(product.image);
  const rawFallback =
    product.fallbackImage && product.fallbackImage.trim()
      ? product.fallbackImage.trim()
      : product.image;

  return {
    productId: product.id,
    name: product.name,
    categoryKey: spec.key,
    categoryLabel: spec.label,
    origin: product.origin || 'Jammu & Kashmir Reserve',
    caption: product.subtitle || product.description || product.grade,
    price: Number(product.price) || 0,
    unitLabel: getUnitDisplayLabel(product),
    comparisonCost: getProductComparisonCost(product),
    image: normalizedImage,
    fallbackImage: normalizeProductImageUrl(rawFallback),
  };
}

/**
 * Groups all published edible product varieties under each of the 7 flagship
 * dry-fruit categories (Almonds, Cashew, Pista, Kishmish, Kesar, Anjeer, Walnuts),
 * sorted highest-price first within each category and across categories.
 */
export function selectCategoryShowcaseGroups(
  products: CatalogProduct[],
  categories: PublicCategory[] = [],
  maxCount = 7
): HeroCategoryGroup[] {
  const published = (products || []).filter(
    p => (!p.status || p.status === 'published') && Boolean(p.image && p.image.trim())
  );

  const categoryNameById = new Map<string, string>();
  for (const cat of categories) {
    if (cat?.id && cat?.name) {
      categoryNameById.set(String(cat.id), String(cat.name).trim());
    }
  }

  const groups: HeroCategoryGroup[] = [];

  for (const spec of HERO_TARGET_CATEGORIES) {
    const matched = published
      .filter(product => matchesTargetCategory(product, spec, categoryNameById))
      .map(product => toHeroShowcaseProduct(product, spec))
      .sort((a, b) => b.comparisonCost - a.comparisonCost || a.name.localeCompare(b.name));

    if (matched.length > 0) {
      groups.push({
        categoryKey: spec.key,
        categoryLabel: spec.label,
        topProduct: matched[0],
        variants: matched,
      });
    }
  }

  return groups
    .sort(
      (a, b) =>
        b.topProduct.comparisonCost - a.topProduct.comparisonCost ||
        a.topProduct.name.localeCompare(b.topProduct.name)
    )
    .slice(0, maxCount);
}

/**
 * Selects the highest-price real product for each requested flagship category
 * (Almonds, Cashew, Pista, Kishmish, Kesar, Anjeer, Walnuts).
 */
export function selectHighestCostCategoryProducts(
  products: CatalogProduct[],
  categories: PublicCategory[] = [],
  maxCount = 7
): HeroShowcaseProduct[] {
  return selectCategoryShowcaseGroups(products, categories, maxCount).map(g => g.topProduct);
}
