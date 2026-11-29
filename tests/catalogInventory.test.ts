import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRODUCTS, type CatalogProduct } from '../src/data/products';
import {
  formatInventoryQty,
  getAvailablePackCount,
  getProductInventoryQty,
  getProductPackBreakdown,
  isPackVariantAvailable,
  isProductAvailableInInventory,
  selectDefaultAvailablePack,
  sortCatalogProducts,
} from '../src/utils/catalogInventory';

describe('Catalog Inventory-First Sorting, Packet Breakdown & Variant Auto-Selection', () => {
  it('places products available in Inventory first ahead of zero-stock items under default and inventory-desc sorts', () => {
    const outOfStockFeatured = {
      ...PRODUCTS[0],
      id: 'out-featured',
      name: 'Out Featured',
      featured: true,
      stock: 0,
      inStock: false,
      price: 2000,
    } as CatalogProduct & { featured?: boolean };
    const lowStockNormal: CatalogProduct = {
      ...PRODUCTS[0],
      id: 'in-low',
      name: 'In Low Stock',
      stock: 6.5,
      inStock: true,
      price: 1200,
    };
    const highStockNormal: CatalogProduct = {
      ...PRODUCTS[0],
      id: 'in-high',
      name: 'In High Stock',
      stock: 42,
      inStock: true,
      price: 1500,
    };
    const freshDispatchZero: CatalogProduct = {
      ...PRODUCTS[0],
      id: 'zero-fresh',
      name: 'Zero Fresh',
      stock: 0,
      inStock: true,
      price: 3000,
    };

    const items = [outOfStockFeatured, lowStockNormal, freshDispatchZero, highStockNormal];

    const defaultSorted = [...items].sort((a, b) =>
      sortCatalogProducts(a, b, 'featured', p => p.price)
    );
    expect(defaultSorted.map(p => p.id)).toEqual([
      'in-high',
      'in-low',
      'out-featured',
      'zero-fresh',
    ]);

    const invSorted = [...items].sort((a, b) =>
      sortCatalogProducts(a, b, 'inventory-desc', p => p.price)
    );
    expect(invSorted.map(p => p.id)).toEqual([
      'in-high',
      'in-low',
      'out-featured',
      'zero-fresh',
    ]);
  });

  it('formats Inventory quantity cleanly with product units and detects availability', () => {
    expect(formatInventoryQty(42, 'kg')).toBe('42 kg');
    expect(formatInventoryQty(12.5, 'kg')).toBe('12.5 kg');
    expect(formatInventoryQty(180, 'gram')).toBe('180 g');
    expect(formatInventoryQty(500, 'ml')).toBe('500 ml');
    expect(formatInventoryQty(1, 'piece')).toBe('1 pc');
    expect(formatInventoryQty(8, 'piece')).toBe('8 pcs');

    expect(getProductInventoryQty({ ...PRODUCTS[0], stock: 15 })).toBe(15);
    expect(getProductInventoryQty({ ...PRODUCTS[0], stock: undefined })).toBeNull();
    expect(isProductAvailableInInventory({ ...PRODUCTS[0], stock: 0, inStock: true })).toBe(false);
    expect(isProductAvailableInInventory({ ...PRODUCTS[0], stock: 10, inStock: true })).toBe(true);
  });

  it('computes accurate packet breakdown (`250g: 2 pk`, `500g: 1 pk`, `1kg: 0 pk`) from inventory stock even if variant stock is stale', () => {
    const cashewsHalfKg = {
      ...PRODUCTS[0],
      id: 'kaju-super-jumbo',
      unit: 'kg' as const,
      stock: 0.5,
      inStock: true,
    };
    // Simulate stale variant stock (e.g. 250g.stock === 0 in DB while product.stock === 0.5 kg)
    const stalePacks = [
      { id: 'v250', productId: 'kaju-super-jumbo', weightLabel: '250g', sku: 'K-250', sellingPrice: 444, stock: 0, active: true },
      { id: 'v500', productId: 'kaju-super-jumbo', weightLabel: '500g', sku: 'K-500', sellingPrice: 888, stock: 1, active: true },
      { id: 'v1000', productId: 'kaju-super-jumbo', weightLabel: '1kg', sku: 'K-1000', sellingPrice: 1774, stock: 0, active: true },
    ];

    expect(getAvailablePackCount(cashewsHalfKg, stalePacks[0])).toBe(2);
    expect(getAvailablePackCount(cashewsHalfKg, stalePacks[1])).toBe(1);
    expect(getAvailablePackCount(cashewsHalfKg, stalePacks[2])).toBe(0);

    expect(getProductPackBreakdown(cashewsHalfKg, stalePacks)).toEqual([
      { weightLabel: '250g', count: 2, available: true },
      { weightLabel: '500g', count: 1, available: true },
      { weightLabel: '1kg', count: 0, available: false },
    ]);

    expect(isPackVariantAvailable(cashewsHalfKg, stalePacks[0])).toBe(true);
    expect(isPackVariantAvailable(cashewsHalfKg, stalePacks[1])).toBe(true);
    expect(isPackVariantAvailable(cashewsHalfKg, stalePacks[2])).toBe(false);
    expect(selectDefaultAvailablePack(cashewsHalfKg, stalePacks).weightLabel).toBe('500g');

    // When only 0.25 kg is left, 250g has 1 pk and auto-selects cleanly
    const cashewsQuarterKg = { ...cashewsHalfKg, stock: 0.25 };
    expect(selectDefaultAvailablePack(cashewsQuarterKg, stalePacks).weightLabel).toBe('250g');

    // When 2 kg is available, 1kg is still selected by default
    const cashewsTwoKg = { ...cashewsHalfKg, stock: 2 };
    expect(selectDefaultAvailablePack(cashewsTwoKg, stalePacks).weightLabel).toBe('1kg');
  });

  it('wires detail breakdown, omits card pack breakdown pills, and fixes Light Mode colors in Catalog.tsx and index.css', () => {
    const catalogSrc = readFileSync(resolve(process.cwd(), 'src/pages/Catalog.tsx'), 'utf8');
    const cssSrc = readFileSync(resolve(process.cwd(), 'src/index.css'), 'utf8');

    expect(catalogSrc).toContain('sortCatalogProducts');
    expect(catalogSrc).not.toContain('const packBreakdown = getProductPackBreakdown');
    expect(catalogSrc).toContain('const detailBreakdown = getProductPackBreakdown');
    expect(catalogSrc).toContain('Qty: {formatInventoryQty');
    expect(catalogSrc).toContain("window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' })");
    expect(catalogSrc).toContain('applyFilterOption');
    expect(catalogSrc).toContain('scrollToCatalogResults');
    expect(catalogSrc).toContain('focusedProductId');

    const footerSrc = readFileSync(resolve(process.cwd(), 'src/components/Footer.tsx'), 'utf8');
    expect(footerSrc).toContain('smoothScrollTop');
    expect(footerSrc).toContain('/catalog?product=${encodeURIComponent(product.id)}');

    expect(cssSrc).toContain('.rh-media-pill :is(span, svg, path)');
    expect(cssSrc).toContain('[class*=" text-[#0d0805]"]');
    expect(cssSrc).toContain('#FCA5A5');
  });
});
