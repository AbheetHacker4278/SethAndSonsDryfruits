import { describe, it, expect } from 'vitest';
import ExcelJS from 'exceljs';
import {
  detectImageExtension,
  generateProductCatalogExcelBuffer,
  groupProductsByCategory,
  resolveCatalogPriceForExport,
  resolveCloudinaryExcelUrl,
  type CategoryExportRow,
  type ProductExportRow,
  type ProductVariantExportRow,
} from '../server/services/productExcelService.ts';

// Minimal valid 1x1 PNG buffer
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

const CATEGORIES: CategoryExportRow[] = [
  { id: 'cat_almonds', name: 'Almonds (Badam)' },
  { id: 'cat_cashews', name: 'Cashews (Kaju)' },
  { id: 'cat_spices', name: 'Spices' },
  { id: 'cat_oils', name: 'Oil' },
];

const SAMPLE_PRODUCTS: ProductExportRow[] = [
  {
    id: 'kaju-w240',
    name: 'W-240 Whole Cashew',
    unit: 'kg',
    weightLabel: '1kg',
    price: 1400,
    suratPrice: 1200,
    purchasePrice: 950,
    categoryId: 'cat_cashews',
    image: '/assets/kaju-w240.jpg',
  },
  {
    id: 'kaju-masala',
    name: 'Masala Kaju (Cashew)',
    unit: 'kg',
    weightLabel: '1kg',
    price: 1680,
    suratPrice: 1560,
    purchasePrice: 1200,
    categoryId: 'cat_cashews',
    image: '/assets/kaju-masala.jpg',
  },
  {
    id: 'kaju-roasted',
    name: 'Roasted Salted Cashew',
    unit: 'kg',
    weightLabel: '500g',
    price: 800,
    suratPrice: 700,
    purchasePrice: 500,
    categoryId: 'cat_cashews',
    image: '/assets/kaju-roasted.jpg',
  },
  {
    id: 'badam-mamra',
    name: 'Afgani Mamara Badam',
    unit: 'kg',
    weightLabel: '1kg',
    price: 3920,
    suratPrice: 3350,
    purchasePrice: 2800,
    categoryId: 'cat_almonds',
    image: '/assets/badam.jpg',
  },
  {
    id: 'kesar',
    name: 'Kesar (Saffron)',
    unit: 'gram',
    weightLabel: '1g',
    price: 357,
    suratPrice: 320,
    purchasePrice: 250,
    categoryId: 'cat_spices',
    image: '/assets/kesar.jpg',
  },
  {
    id: 'oil-almond',
    name: 'Almond Oil (Badam Rogan)',
    unit: 'ml',
    weightLabel: '100ml',
    price: 349,
    suratPrice: 310,
    purchasePrice: 220,
    categoryId: 'cat_oils',
    image: '/assets/oil.jpg',
  },
];

const SAMPLE_VARIANTS: ProductVariantExportRow[] = [
  { productId: 'kaju-w240', weightLabel: '500g', sellingPrice: 710, suratPrice: 610, purchasePrice: 475, active: true },
  { productId: 'kaju-w240', weightLabel: '1kg', sellingPrice: 1420, suratPrice: 1210, purchasePrice: 950, active: true },
  { productId: 'badam-mamra', weightLabel: '1kg', sellingPrice: 3920, suratPrice: 3350, purchasePrice: 2800, active: true },
];

describe('productExcelService', () => {
  it('injects Cloudinary JPEG thumbnail transform without double-transforming', () => {
    const raw = 'https://res.cloudinary.com/demo/image/upload/v123456/products/kaju.webp';
    const transformed = resolveCloudinaryExcelUrl(raw);
    expect(transformed).toBe(
      'https://res.cloudinary.com/demo/image/upload/c_fill,w_180,h_180,q_80,f_jpg/v123456/products/kaju.webp'
    );
    expect(resolveCloudinaryExcelUrl(transformed)).toBe(transformed);
    expect(resolveCloudinaryExcelUrl('/assets/local.jpg')).toBe('/assets/local.jpg');
  });

  it('detects JPEG/PNG/GIF magic bytes and rejects WebP/invalid buffers', () => {
    expect(detectImageExtension(TINY_PNG)).toBe('png');
    expect(detectImageExtension(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe('jpeg');
    expect(detectImageExtension(Buffer.from('GIF89a00000000'))).toBe('gif');
    // RIFF....WEBP header must be rejected for ExcelJS
    expect(detectImageExtension(Buffer.from('RIFF1234WEBPvp8x'))).toBeNull();
    expect(detectImageExtension(Buffer.from('not-an-image'))).toBeNull();
  });

  it('resolves exact per-kg prices for Surat and Non-Surat tiers', () => {
    const w240 = SAMPLE_PRODUCTS[0];
    const w240Variants = SAMPLE_VARIANTS.filter(v => v.productId === w240.id);
    expect(resolveCatalogPriceForExport(w240, w240Variants, 'SURAT')).toMatchObject({ price: 1210, unitLabel: 'kg' });
    expect(resolveCatalogPriceForExport(w240, w240Variants, 'NON_SURAT')).toMatchObject({ price: 1420, unitLabel: 'kg' });

    // 500g base product scales to per-kg cleanly
    const roasted = SAMPLE_PRODUCTS[2];
    expect(resolveCatalogPriceForExport(roasted, [], 'SURAT')).toMatchObject({ price: 1400, unitLabel: 'kg' });
    expect(resolveCatalogPriceForExport(roasted, [], 'NON_SURAT')).toMatchObject({ price: 1600, unitLabel: 'kg' });

    // gram and ml products preserve clear unit labels
    expect(resolveCatalogPriceForExport(SAMPLE_PRODUCTS[4], [], 'SURAT').numFmt).toContain('/ g');
    expect(resolveCatalogPriceForExport(SAMPLE_PRODUCTS[5], [], 'NON_SURAT').numFmt).toContain('/ 100ml');
  });

  it('groups all 3 cashews under Cashews (Kaju) in canonical category order', () => {
    const sections = groupProductsByCategory(SAMPLE_PRODUCTS, CATEGORIES);
    expect(sections.map(s => s.categoryName)).toEqual([
      'Almonds (Badam)',
      'Cashews (Kaju)',
      'Oil',
      'Spices',
    ]);
    const cashews = sections.find(s => s.categoryName === 'Cashews (Kaju)')!;
    expect(cashews.items.map(i => i.name)).toEqual([
      'Masala Kaju (Cashew)',
      'Roasted Salted Cashew',
      'W-240 Whole Cashew',
    ]);
  });

  it('generates a category-sectioned Excel workbook with embedded images and no business secrets', async () => {
    const buffer = await generateProductCatalogExcelBuffer({
      products: SAMPLE_PRODUCTS,
      variants: SAMPLE_VARIANTS,
      categories: CATEGORIES,
      tier: 'SURAT',
      imageLoader: async () => ({ buffer: TINY_PNG, extension: 'png' }),
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);
    const ws = wb.getWorksheet('Surat Price List');
    expect(ws).toBeDefined();

    // Brand title on Row 1 and phone number directly below on Row 2
    expect(ws!.getCell('A1').value).toBe('SETH AND SONS DRYFRUITS');
    expect(ws!.getCell('A2').value).toBe('+91 9824491931');

    const texts: string[] = [];
    ws!.eachRow(row => {
      row.eachCell(cell => {
        if (cell.value != null) texts.push(String(cell.value));
      });
    });

    // Section headers + exact 3-column layout
    expect(texts).toContain('CASHEWS (KAJU)   (3 Products)');
    expect(texts).toContain('ALMONDS (BADAM)   (1 Product)');
    expect(texts).toContain('Price (per kg) — Surat');
    expect(texts).toContain('Image');

    // All 3 cashews appear sequentially below the Cashews section header
    const cashewHeaderIdx = texts.indexOf('CASHEWS (KAJU)   (3 Products)');
    const masalaIdx = texts.indexOf('Masala Kaju (Cashew)');
    const roastedIdx = texts.indexOf('Roasted Salted Cashew');
    const w240Idx = texts.indexOf('W-240 Whole Cashew');
    expect(cashewHeaderIdx).toBeGreaterThan(-1);
    expect(masalaIdx).toBeGreaterThan(cashewHeaderIdx);
    expect(roastedIdx).toBeGreaterThan(masalaIdx);
    expect(w240Idx).toBeGreaterThan(roastedIdx);

    // Embedded images match product count (6)
    expect(ws!.getImages().length).toBe(SAMPLE_PRODUCTS.length);

    // Zero cost / profit / margin leakage
    const joined = texts.join(' ').toLowerCase();
    expect(joined).not.toContain('purchase');
    expect(joined).not.toContain('profit');
    expect(joined).not.toContain('margin');
    expect(joined).not.toContain('2800'); // Badam purchase price

    // Non-Surat workbook uses Non-Surat prices & sheet name
    const nsBuffer = await generateProductCatalogExcelBuffer({
      products: SAMPLE_PRODUCTS,
      variants: SAMPLE_VARIANTS,
      categories: CATEGORIES,
      tier: 'NON_SURAT',
      imageLoader: async () => ({ buffer: TINY_PNG, extension: 'png' }),
    });
    const nsWb = new ExcelJS.Workbook();
    await nsWb.xlsx.load(nsBuffer as unknown as ExcelJS.Buffer);
    const nsWs = nsWb.getWorksheet('Non-Surat Price List');
    expect(nsWs).toBeDefined();

    // Find Badam row in Non-Surat sheet and verify price === 3920
    let badamNsPrice: unknown = null;
    nsWs!.eachRow(row => {
      if (row.getCell(1).value === 'Afgani Mamara Badam') {
        badamNsPrice = row.getCell(2).value;
      }
    });
    expect(badamNsPrice).toBe(3920);
  });
});
