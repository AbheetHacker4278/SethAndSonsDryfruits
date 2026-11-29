import { getVariantStockUnits, parseWeightGrams, type CatalogProduct, type ProductWeightVariant } from '../data/products';

export type CatalogSortOption =
  | 'featured'
  | 'inventory-desc'
  | 'price-asc'
  | 'price-desc'
  | 'name';

/**
 * Returns the numeric inventory stock quantity for a product when present on
 * the catalog payload, or null when rendering pure static offline seed data.
 */
export function getProductInventoryQty(
  product: Pick<CatalogProduct, 'stock' | 'inStock' | 'weightVariants'>
): number | null {
  if (typeof product.stock === 'number' && Number.isFinite(product.stock)) {
    return Math.max(0, Number(product.stock));
  }
  return null;
}

/**
 * True when the product currently has available quantity in Inventory.
 */
export function isProductAvailableInInventory(
  product: Pick<CatalogProduct, 'stock' | 'inStock' | 'weightVariants'>
): boolean {
  const qty = getProductInventoryQty(product);
  if (qty !== null) {
    return qty > 0 && product.inStock !== false;
  }
  return Boolean(product.inStock);
}

/**
 * Formats an inventory stock quantity with the product's base measurement unit.
 */
export function formatInventoryQty(
  qty: number,
  unit: CatalogProduct['unit'] = 'kg'
): string {
  const clean = Number(Math.max(0, Number(qty) || 0).toFixed(2));
  if (unit === 'gram') return `${clean} g`;
  if (unit === 'ml') return `${clean} ml`;
  if (unit === 'piece') return `${clean} ${clean === 1 ? 'pc' : 'pcs'}`;
  return `${clean} kg`;
}

/**
 * Sorts Catalog products so items currently available in Inventory appear first
 * on initial load ('featured') and under 'inventory-desc'.
 */
export function sortCatalogProducts(
  a: CatalogProduct,
  b: CatalogProduct,
  sortBy: CatalogSortOption,
  getPrice: (p: CatalogProduct) => number
): number {
  const availA = isProductAvailableInInventory(a) ? 0 : 1;
  const availB = isProductAvailableInInventory(b) ? 0 : 1;
  const qtyA = getProductInventoryQty(a) ?? (a.inStock ? 1 : 0);
  const qtyB = getProductInventoryQty(b) ?? (b.inStock ? 1 : 0);

  if (sortBy === 'price-asc') {
    const diff = getPrice(a) - getPrice(b);
    return diff !== 0 ? diff : availA - availB;
  }
  if (sortBy === 'price-desc') {
    const diff = getPrice(b) - getPrice(a);
    return diff !== 0 ? diff : availA - availB;
  }
  if (sortBy === 'name') {
    return a.name.localeCompare(b.name);
  }
  if (sortBy === 'inventory-desc') {
    if (availA !== availB) return availA - availB;
    if (qtyB !== qtyA) return qtyB - qtyA;
    return a.name.localeCompare(b.name);
  }

  // Default ('featured'): show Inventory-available products FIRST, with featured & higher stock upfront
  if (availA !== availB) return availA - availB;
  const fa = (a as CatalogProduct & { featured?: boolean }).featured ? 0 : 1;
  const fb = (b as CatalogProduct & { featured?: boolean }).featured ? 0 : 1;
  if (fa !== fb) return fa - fb;
  if (qtyB !== qtyA) return qtyB - qtyA;
  return 0;
}

export interface PackBreakdownItem {
  weightLabel: string;
  count: number;
  available: boolean;
}

/**
 * Computes exact fulfillable packet count from product Inventory quantity
 * (`stock`), falling back to explicit variant stock only when `product.stock`
 * is absent (offline seed). Prevents stale variant stock from hiding available
 * inventory packs (e.g. 0.5 kg inventory => 2 packs of 250g, 1 pack of 500g).
 */
export function getAvailablePackCount(
  product: Pick<CatalogProduct, 'stock' | 'inStock' | 'unit'>,
  pack: Pick<ProductWeightVariant, 'weightLabel' | 'stock' | 'active'>
): number | null {
  if (pack.active === false) return 0;

  const invQty =
    typeof product.stock === 'number' && Number.isFinite(product.stock)
      ? Math.max(0, Number(product.stock))
      : null;

  if (invQty !== null) {
    if (invQty <= 0 || product.inStock === false) return 0;
    const requiredUnits = Math.max(
      0.0001,
      getVariantStockUnits(pack.weightLabel, product.unit)
    );
    return Math.max(0, Math.floor((invQty + 1e-9) / requiredUnits));
  }

  if (typeof pack.stock === 'number' && Number.isFinite(pack.stock)) {
    return Math.max(0, Math.floor(pack.stock));
  }
  return null;
}

/**
 * Checks whether a specific pack variant can be fulfilled from the product's
 * available inventory quantity.
 */
export function isPackVariantAvailable(
  product: Pick<CatalogProduct, 'stock' | 'inStock' | 'unit'>,
  pack: Pick<ProductWeightVariant, 'weightLabel' | 'stock' | 'active'>
): boolean {
  const count = getAvailablePackCount(product, pack);
  if (count !== null) return count > 0;
  return product.inStock !== false;
}

/**
 * Builds per-pack availability pills (`250g: 2 pk`, `500g: 1 pk`, `1kg: 0 pk`)
 * from live Inventory quantity.
 */
export function getProductPackBreakdown(
  product: Pick<CatalogProduct, 'stock' | 'inStock' | 'unit'>,
  packs: ProductWeightVariant[]
): PackBreakdownItem[] {
  const invQty = getProductInventoryQty(product);
  if (invQty === null) return [];

  return packs.map(pack => {
    const count = getAvailablePackCount(product, pack) ?? 0;
    return {
      weightLabel: pack.weightLabel,
      count,
      available: count > 0,
    };
  });
}

/**
 * Picks the default pack variant for a Catalog product. If the standard default
 * (e.g. 1kg) is not available in inventory, automatically selects the largest
 * available variant (e.g. 500g or 250g).
 */
export function selectDefaultAvailablePack(
  product: Pick<CatalogProduct, 'stock' | 'inStock' | 'unit'>,
  packs: ProductWeightVariant[],
  preferredLabel?: string
): ProductWeightVariant {
  if (!packs || packs.length === 0) {
    throw new Error('selectDefaultAvailablePack requires at least one pack option');
  }

  const availablePacks = packs.filter(p => isPackVariantAvailable(product, p));

  if (preferredLabel && preferredLabel !== 'all') {
    const matchedAvail = availablePacks.find(
      p => p.weightLabel.toLowerCase() === preferredLabel.toLowerCase()
    );
    if (matchedAvail) return matchedAvail;
  }

  if (availablePacks.length > 0) {
    if (product.unit === 'kg') {
      const oneKg = availablePacks.find(p => parseWeightGrams(p.weightLabel) === 1000);
      if (oneKg) return oneKg;

      // Otherwise choose the largest available pack variant in stock (e.g. 500g before 250g)
      return [...availablePacks].sort((a, b) => {
        const ga = parseWeightGrams(a.weightLabel) ?? 0;
        const gb = parseWeightGrams(b.weightLabel) ?? 0;
        return gb - ga;
      })[0];
    }
    return availablePacks[0];
  }

  if (preferredLabel && preferredLabel !== 'all') {
    const matched = packs.find(
      p => p.weightLabel.toLowerCase() === preferredLabel.toLowerCase()
    );
    if (matched) return matched;
  }

  if (product.unit === 'kg') {
    return (
      packs.find(p => parseWeightGrams(p.weightLabel) === 1000) ||
      packs[packs.length - 1]
    );
  }
  return packs[0];
}
