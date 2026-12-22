import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import ExcelJS from 'exceljs';
import {
  calculateDynamicSellingPrice,
  getProductBaseCost,
  OTHER_CITY_MARGIN_PERCENT,
  parseWeightGrams,
  SURAT_MARGIN_PERCENT,
} from '../../shared/catalogSeed.ts';

export type PriceListTier = 'SURAT' | 'NON_SURAT';

export interface ProductExportRow {
  id: string;
  name: string;
  unit?: string;
  weightLabel?: string | null;
  price?: number;
  suratPrice?: number | null;
  purchasePrice?: number;
  category?: string;
  categoryId?: string | null;
  image?: string | null;
  fallbackImage?: string | null;
  status?: string;
  sku?: string | null;
}

export interface ProductVariantExportRow {
  productId: string;
  weightLabel: string;
  sellingPrice?: number;
  suratPrice?: number | null;
  purchasePrice?: number;
  active?: boolean;
}

export interface CategoryExportRow {
  id: string;
  name: string;
  slug?: string;
}

export interface ResolvedExportPrice {
  price: number;
  numFmt: string;
  unitLabel: string;
}

export interface CategorySectionGroup<T> {
  categoryKey: string;
  categoryName: string;
  items: T[];
}

export type ExcelImageExt = 'jpeg' | 'png' | 'gif';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const IMAGE_FETCH_TIMEOUT_MS = 8000;
const IMAGE_CONCURRENCY = 6;

/**
 * Default category order matching Seth And Sons DryFruits catalog hierarchy.
 * Custom categories created by Admin appear alphabetically after these.
 */
const DEFAULT_CATEGORY_ORDER = [
  'cat_almonds',
  'cat_cashews',
  'cat_pistachios',
  'cat_walnuts',
  'cat_raisins',
  'cat_figs',
  'cat_berries_seeds',
  'cat_dates_honey',
  'cat_oils',
  'cat_spices',
  'cat_mix',
  'cat_hampers',
  'cat_other',
];

/**
 * Injects Cloudinary transformation params so remote images return as lightweight,
 * ExcelJS-compatible JPEGs even when originally uploaded as WebP/AVIF or large PNGs.
 */
export function resolveCloudinaryExcelUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'res.cloudinary.com' &&
      parsed.pathname.includes('/image/upload/')
    ) {
      const marker = '/image/upload/';
      const idx = parsed.pathname.indexOf(marker);
      const before = parsed.pathname.slice(0, idx + marker.length);
      const after = parsed.pathname.slice(idx + marker.length);
      // Skip if already transformed with f_jpg / f_png
      if (!/(^|\/)(?:[^/]*f_(?:jpg|jpeg|png)[^/]*)(\/|$)/i.test(after)) {
        // Keep version/publicId segments intact and add crisp square JPEG thumbnail transform
        parsed.pathname = `${before}c_fill,w_180,h_180,q_80,f_jpg/${after}`;
      }
      return parsed.toString();
    }
  } catch {
    // Non-URL strings are handled elsewhere
  }
  return trimmed;
}

/**
 * Detects ExcelJS-compatible raster format strictly by magic bytes so WebP/SVG/HTML
 * payloads are never passed into workbook.addImage().
 */
export function detectImageExtension(buf: Buffer): ExcelImageExt | null {
  if (!buf || buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'png';
  }
  // GIF: GIF87a or GIF89a
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38 &&
    (buf[4] === 0x37 || buf[4] === 0x39) &&
    buf[5] === 0x61
  ) {
    return 'gif';
  }
  return null;
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) return true;
  if (lower === 'localhost' || lower.endsWith('.local') || lower.endsWith('.internal')) return true;
  const ipVer = net.isIP(lower);
  if (ipVer === 4) {
    const parts = lower.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
  }
  if (ipVer === 6) {
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) {
      return true;
    }
  }
  return false;
}

async function loadSingleImageCandidate(rawUrl: string): Promise<{ buffer: Buffer; extension: ExcelImageExt } | null> {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;

  // 1. Base64 Data URI
  const dataMatch = /^data:(image\/(?:png|jpeg|jpg|gif));base64,([A-Za-z0-9+/=\s]+)$/i.exec(trimmed);
  if (dataMatch) {
    try {
      const buf = Buffer.from(dataMatch[2].replace(/\s+/g, ''), 'base64');
      if (buf.length === 0 || buf.length > MAX_IMAGE_BYTES) return null;
      const ext = detectImageExtension(buf);
      if (!ext) return null;
      return { buffer: buf, extension: ext };
    } catch {
      return null;
    }
  }

  // 2. Local public asset path (e.g. /assets/aistudio/foo.jpg)
  if (trimmed.startsWith('/')) {
    const cleanRel = trimmed.split('?')[0].replace(/^\/+/, '');
    const publicRoot = path.resolve(process.cwd(), 'public');
    const fullPath = path.resolve(publicRoot, cleanRel);
    if (!fullPath.startsWith(`${publicRoot}${path.sep}`)) return null;
    if (!fs.existsSync(fullPath)) return null;
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile() || stat.size === 0 || stat.size > MAX_IMAGE_BYTES) return null;
      const buf = fs.readFileSync(fullPath);
      const ext = detectImageExtension(buf);
      if (!ext) return null;
      return { buffer: buf, extension: ext };
    } catch {
      return null;
    }
  }

  // 3. Remote HTTPS/HTTP URL (with Cloudinary JPEG thumbnail optimization)
  const optimizedUrl = resolveCloudinaryExcelUrl(trimmed);
  let parsed: URL;
  try {
    parsed = new URL(optimizedUrl);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  if (isBlockedHostname(parsed.hostname)) return null;

  try {
    const res = await fetch(parsed.toString(), {
      signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS),
      redirect: 'follow',
    });
    if (!res.ok) return null;
    const contentLength = Number(res.headers.get('content-length') || '0');
    if (contentLength > MAX_IMAGE_BYTES) return null;
    const ab = await res.arrayBuffer();
    if (ab.byteLength === 0 || ab.byteLength > MAX_IMAGE_BYTES) return null;
    const buf = Buffer.from(ab);
    const ext = detectImageExtension(buf);
    if (!ext) return null;
    return { buffer: buf, extension: ext };
  } catch {
    return null;
  }
}

/**
 * Loads a product image (or its fallbackImage) as an ExcelJS-compatible Buffer.
 * Never throws so a single broken image never breaks the spreadsheet download.
 */
export async function resolveProductImageBuffer(
  primaryUrl?: string | null,
  fallbackUrl?: string | null
): Promise<{ buffer: Buffer; extension: ExcelImageExt } | null> {
  const tried = new Set<string>();
  for (const candidate of [primaryUrl, fallbackUrl]) {
    const c = (candidate || '').trim();
    if (!c || tried.has(c)) continue;
    tried.add(c);
    const loaded = await loadSingleImageCandidate(c);
    if (loaded) return loaded;
  }
  return null;
}

/**
 * Resolves the exact price to display for a product in the Surat or Non-Surat Excel price list.
 * - For `kg` products: strictly normalized to per-1kg price (prefers explicit 1kg variant price).
 * - For `gram` products with a 1kg variant: uses the 1kg variant price; otherwise preserves unit label (e.g. `/ g`, `/ 100g`).
 * - For `ml` / `piece` products: preserves pack unit suffix (` / 100ml`, ` / pc`) while keeping the cell numeric.
 */
export function resolveCatalogPriceForExport(
  product: ProductExportRow,
  variants: ProductVariantExportRow[],
  tier: PriceListTier
): ResolvedExportPrice {
  const isSurat = tier === 'SURAT';
  const unit = String(product.unit || 'kg').toLowerCase();
  const marginPct = isSurat ? SURAT_MARGIN_PERCENT : OTHER_CITY_MARGIN_PERCENT;
  const activeVariants = variants.filter(v => v.active !== false);

  const pickVariantTierPrice = (v: ProductVariantExportRow): number | null => {
    const raw = isSurat ? v.suratPrice : v.sellingPrice;
    if (raw != null && Number(raw) > 0) return Number(raw);
    return null;
  };

  // Prefer an explicit 1kg variant if present for kg or gram products
  if (unit === 'kg' || unit === 'gram') {
    const oneKgVariant = activeVariants.find(v => parseWeightGrams(String(v.weightLabel || '')) === 1000);
    if (oneKgVariant) {
      const vp = pickVariantTierPrice(oneKgVariant);
      if (vp !== null) {
        return {
          price: roundCurrency(vp),
          numFmt: '"₹"#,##0.##',
          unitLabel: 'kg',
        };
      }
    }
  }

  const baseCost = getProductBaseCost(product as any);
  const prodWeight =
    parseWeightGrams(product.weightLabel || (unit === 'gram' ? '1g' : unit === 'ml' ? '100ml' : '1kg')) ||
    (unit === 'gram' ? 1 : unit === 'ml' ? 100 : 1000);

  const rawTierPrice = isSurat
    ? product.suratPrice != null && Number(product.suratPrice) > 0
      ? Number(product.suratPrice)
      : calculateDynamicSellingPrice(baseCost, marginPct, prodWeight)
    : product.price != null && Number(product.price) > 0
      ? Number(product.price)
      : calculateDynamicSellingPrice(baseCost, marginPct, prodWeight);

  if (unit === 'kg') {
    const perKg = prodWeight > 0 && prodWeight !== 1000 ? (rawTierPrice / prodWeight) * 1000 : rawTierPrice;
    return {
      price: roundCurrency(perKg),
      numFmt: '"₹"#,##0.##',
      unitLabel: 'kg',
    };
  }

  if (unit === 'gram') {
    const wl = (product.weightLabel || '').trim();
    const label = !wl || /^1\s*(?:g|gm|gram)$/i.test(wl) ? 'g' : wl;
    return {
      price: roundCurrency(rawTierPrice),
      numFmt: `"₹"#,##0.##" / ${label.replace(/"/g, '')}"`,
      unitLabel: label,
    };
  }

  if (unit === 'ml') {
    const wl = (product.weightLabel || '').trim();
    const label = wl || '100ml';
    return {
      price: roundCurrency(rawTierPrice),
      numFmt: `"₹"#,##0.##" / ${label.replace(/"/g, '')}"`,
      unitLabel: label,
    };
  }

  return {
    price: roundCurrency(rawTierPrice),
    numFmt: '"₹"#,##0.##" / pc"',
    unitLabel: 'pc',
  };
}

function roundCurrency(val: number): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Number(num.toFixed(2));
}

function formatFallbackCategoryName(raw: string): string {
  const cleaned = raw.trim();
  if (!cleaned) return 'Other Products';
  if (cleaned === 'nuts') return 'Nuts & Kernels';
  if (cleaned === 'dried-fruits') return 'Dried Fruits';
  if (cleaned === 'saffron') return 'Saffron & Specialty Reserves';
  return cleaned
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/**
 * Groups products into distinct category sections, preserving canonical catalog order
 * (e.g. Almonds, Cashews, Pistachios, ...) and sorting items alphabetically inside each section.
 */
export function groupProductsByCategory<T extends ProductExportRow>(
  products: T[],
  categories: CategoryExportRow[]
): Array<CategorySectionGroup<T>> {
  const catNameMap = new Map<string, string>();
  for (const c of categories) {
    if (c.id && c.name) catNameMap.set(String(c.id), String(c.name).trim());
  }

  const orderIndex = new Map<string, number>();
  DEFAULT_CATEGORY_ORDER.forEach((id, idx) => orderIndex.set(id, idx));

  const groupsMap = new Map<string, CategorySectionGroup<T>>();
  for (const p of products) {
    const key = p.categoryId ? String(p.categoryId) : `grp_${String(p.category || 'other').toLowerCase()}`;
    const name =
      (p.categoryId ? catNameMap.get(String(p.categoryId)) : undefined) ||
      formatFallbackCategoryName(String(p.category || 'Other Products'));

    let group = groupsMap.get(key);
    if (!group) {
      group = { categoryKey: key, categoryName: name, items: [] };
      groupsMap.set(key, group);
    }
    group.items.push(p);
  }

  const groups = Array.from(groupsMap.values());
  groups.sort((a, b) => {
    const ai = orderIndex.has(a.categoryKey) ? orderIndex.get(a.categoryKey)! : 999;
    const bi = orderIndex.has(b.categoryKey) ? orderIndex.get(b.categoryKey)! : 999;
    if (ai !== bi) return ai - bi;
    return a.categoryName.localeCompare(b.categoryName, 'en', { sensitivity: 'base' });
  });

  for (const g of groups) {
    g.items.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'en', { sensitivity: 'base' }));
  }

  return groups;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIdx = 0;
  const run = async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= items.length) break;
      results[idx] = await worker(items[idx], idx);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () => run()));
  return results;
}

export interface GenerateProductCatalogExcelOptions {
  products: ProductExportRow[];
  variants: ProductVariantExportRow[];
  categories: CategoryExportRow[];
  tier: PriceListTier;
  businessName?: string;
  contactPhone?: string;
  generatedAt?: Date;
  imageLoader?: (
    primaryUrl?: string | null,
    fallbackUrl?: string | null
  ) => Promise<{ buffer: Buffer; extension: ExcelImageExt } | null>;
}

const DEFAULT_EXCEL_CONTACT_PHONE = '+91 9824491931';

/**
 * Generates a styled, category-sectioned Excel price list (.xlsx) for Surat or Non-Surat.
 * Columns strictly follow: Product | Price (per kg) | Image.
 * Intentionally excludes purchase costs, margins, profits, and internal stock numbers.
 */
export async function generateProductCatalogExcelBuffer(
  opts: GenerateProductCatalogExcelOptions
): Promise<Buffer> {
  const {
    products,
    variants,
    categories,
    tier,
    businessName = 'Seth And Sons DryFruits',
    contactPhone = DEFAULT_EXCEL_CONTACT_PHONE,
    generatedAt = new Date(),
    imageLoader = resolveProductImageBuffer,
  } = opts;

  const isSurat = tier === 'SURAT';
  const tierLabel = isSurat ? 'Surat' : 'Non-Surat';
  const dateFormatted = generatedAt.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  // Group variants by productId for O(1) lookups
  const variantsByProduct = new Map<string, ProductVariantExportRow[]>();
  for (const v of variants) {
    const pid = String(v.productId);
    const list = variantsByProduct.get(pid);
    if (list) list.push(v);
    else variantsByProduct.set(pid, [v]);
  }

  const sections = groupProductsByCategory(products, categories);

  // Pre-fetch/load product images in parallel with bounded concurrency
  const imageCache = new Map<string, { buffer: Buffer; extension: ExcelImageExt } | null>();
  await mapWithConcurrency(products, IMAGE_CONCURRENCY, async p => {
    const loaded = await imageLoader(p.image, p.fallbackImage);
    imageCache.set(String(p.id), loaded);
    return loaded;
  });

  const wb = new ExcelJS.Workbook();
  wb.creator = businessName;
  wb.created = generatedAt;
  wb.modified = generatedAt;

  const sheet = wb.addWorksheet(`${tierLabel} Price List`.slice(0, 31), {
    views: [{ state: 'frozen', ySplit: 3, showGridLines: false }],
    pageSetup: {
      paperSize: 9, // A4
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.25, footer: 0.25 },
    },
  });

  sheet.columns = [
    { key: 'product', width: 42 },
    { key: 'price', width: 22 },
    { key: 'image', width: 18 },
  ];

  // Brand Title Banner (Row 1)
  sheet.mergeCells('A1:C1');
  const titleCell = sheet.getCell('A1');
  titleCell.value = businessName.toUpperCase();
  titleCell.font = { name: 'Georgia', size: 17, bold: true, color: { argb: 'FFC8A96B' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF183D32' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(1).height = 34;

  // Contact Phone Banner directly below title (Row 2)
  sheet.mergeCells('A2:C2');
  const phoneCell = sheet.getCell('A2');
  phoneCell.value = contactPhone.trim();
  phoneCell.font = { name: 'Calibri', size: 12, bold: true, color: { argb: 'FFF8F6F0' } };
  phoneCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF183D32' } };
  phoneCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(2).height = 22;

  // Subtitle / Tier Banner (Row 3)
  sheet.mergeCells('A3:C3');
  const subCell = sheet.getCell('A3');
  subCell.value = `${tierLabel.toUpperCase()} PRICE LIST (PER KG)  •  ${products.length} Product${
    products.length === 1 ? '' : 's'
  }  •  ${sections.length} Categor${sections.length === 1 ? 'y' : 'ies'}  •  Generated ${dateFormatted}`;
  subCell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFF8F6F0' } };
  subCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF245746' } };
  subCell.alignment = { vertical: 'middle', horizontal: 'center' };
  subCell.border = { bottom: { style: 'medium', color: { argb: 'FFC8A96B' } } };
  sheet.getRow(3).height = 24;

  let currentRow = 4;

  const thinBorder: Partial<ExcelJS.Border> = { style: 'thin', color: { argb: 'FFE2DACB' } };
  const goldBorder: Partial<ExcelJS.Border> = { style: 'medium', color: { argb: 'FFC8A96B' } };

  if (sections.length === 0) {
    sheet.getRow(currentRow).height = 14;
    currentRow += 1;
    sheet.mergeCells(`A${currentRow}:C${currentRow}`);
    const emptyCell = sheet.getCell(`A${currentRow}`);
    emptyCell.value = 'No products match the selected filter criteria.';
    emptyCell.font = { name: 'Calibri', size: 11, italic: true, color: { argb: 'FF70746B' } };
    emptyCell.alignment = { vertical: 'middle', horizontal: 'center' };
    sheet.getRow(currentRow).height = 34;
  }

  for (const section of sections) {
    // Spacer row before each category section
    sheet.getRow(currentRow).height = 14;
    currentRow += 1;

    // Category Section Banner (e.g. "CASHEWS (KAJU)  —  3 Products")
    sheet.mergeCells(`A${currentRow}:C${currentRow}`);
    const secCell = sheet.getCell(`A${currentRow}`);
    const countLabel = `${section.items.length} Product${section.items.length === 1 ? '' : 's'}`;
    secCell.value = `${section.categoryName.toUpperCase()}   (${countLabel})`;
    secCell.font = { name: 'Georgia', size: 12, bold: true, color: { argb: 'FF183D32' } };
    secCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFAF3E3' } };
    secCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    secCell.border = {
      top: goldBorder,
      bottom: { style: 'thin', color: { argb: 'FFC8A96B' } },
      left: thinBorder,
      right: thinBorder,
    };
    sheet.getRow(currentRow).height = 28;
    currentRow += 1;

    // Column Header Row under the category section: Product | Price (per kg) | Image
    const headerRow = sheet.getRow(currentRow);
    headerRow.height = 22;
    const headers = ['Product', `Price (per kg) — ${tierLabel}`, 'Image'];
    headers.forEach((h, idx) => {
      const cell = headerRow.getCell(idx + 1);
      cell.value = h;
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF183D32' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFECE7DA' } };
      cell.alignment = {
        vertical: 'middle',
        horizontal: idx === 0 ? 'left' : 'center',
        indent: idx === 0 ? 1 : 0,
      };
      cell.border = {
        top: thinBorder,
        bottom: { style: 'thin', color: { argb: 'FF183D32' } },
        left: thinBorder,
        right: thinBorder,
      };
    });
    currentRow += 1;

    // Product Rows under this Category Section
    section.items.forEach((prod, itemIdx) => {
      const row = sheet.getRow(currentRow);
      row.height = 72; // ~96px to comfortably frame an 80x80px embedded product image
      const rowBg = itemIdx % 2 === 0 ? 'FFFFFFFF' : 'FFFAF8F3';

      // Col A: Product Name
      const nameCell = row.getCell(1);
      nameCell.value = String(prod.name || '').trim();
      nameCell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF183D32' } };
      nameCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowBg } };
      nameCell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: 1 };
      nameCell.border = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };

      // Col B: Price (per kg) — real numeric cell with INR format
      const prodVariants = variantsByProduct.get(String(prod.id)) || [];
      const resolved = resolveCatalogPriceForExport(prod, prodVariants, tier);
      const priceCell = row.getCell(2);
      priceCell.value = resolved.price;
      priceCell.numFmt = resolved.numFmt;
      priceCell.font = {
        name: 'Calibri',
        size: 11,
        bold: true,
        color: { argb: isSurat ? 'FF8F6C2B' : 'FF183D32' },
      };
      priceCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowBg } };
      priceCell.alignment = { vertical: 'middle', horizontal: 'center' };
      priceCell.border = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };

      // Col C: Product Image
      const imgCell = row.getCell(3);
      imgCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: rowBg } };
      imgCell.alignment = { vertical: 'middle', horizontal: 'center' };
      imgCell.border = { top: thinBorder, bottom: thinBorder, left: thinBorder, right: thinBorder };

      const imgAsset = imageCache.get(String(prod.id));
      if (imgAsset) {
        const imageId = wb.addImage({
          buffer: imgAsset.buffer as unknown as ExcelJS.Buffer,
          extension: imgAsset.extension,
        });
        sheet.addImage(imageId, {
          tl: { col: 2.18, row: currentRow - 1 + 0.08 },
          ext: { width: 80, height: 80 },
          editAs: 'oneCell',
        });
      } else {
        imgCell.value = 'No image';
        imgCell.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF9A9E96' } };
      }

      currentRow += 1;
    });
  }

  // Subtle footer note
  sheet.getRow(currentRow).height = 10;
  currentRow += 1;
  sheet.mergeCells(`A${currentRow}:C${currentRow}`);
  const footerCell = sheet.getCell(`A${currentRow}`);
  footerCell.value = `Prices shown are ${tierLabel} selling rates per kg (specialty items noted with their pack unit). Subject to market harvest availability.`;
  footerCell.font = { name: 'Calibri', size: 9, italic: true, color: { argb: 'FF70746B' } };
  footerCell.alignment = { vertical: 'middle', horizontal: 'center' };
  sheet.getRow(currentRow).height = 20;

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}
