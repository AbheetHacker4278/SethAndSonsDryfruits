import { isSuratCity, parsePackPieces, parseWeightGrams } from '../../shared/catalogSeed.ts';
import type { MongoDatabase } from '../db/mongo.ts';
import type { ReportTableData } from '../services/exportService.ts';

export const BUSINESS_TIMEZONE = 'Asia/Kolkata';
const IST_OFFSET_MS = 330 * 60 * 1000;

export function toIstDateKey(value: string | Date | null | undefined): string {
  if (!value) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    const ms = Date.parse(trimmed);
    if (Number.isNaN(ms)) return trimmed.slice(0, 10);
    return new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 10);
  }
  return new Date(value.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

export function toIstMonthKey(value: string | Date | null | undefined): string {
  return toIstDateKey(value).slice(0, 7);
}

export function getTodayIstDateKey(now = new Date()): string {
  return toIstDateKey(now);
}

export function addDaysToDateKey(dateKey: string, deltaDays: number): string {
  const baseMs = Date.parse(`${dateKey}T00:00:00.000Z`);
  if (Number.isNaN(baseMs)) return dateKey;
  return new Date(baseMs + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

export function istDateRangeToUtcIso(
  fromDateKey: string,
  toDateKey: string
): { startIso: string; endIso: string } {
  const startMs = Date.parse(`${fromDateKey}T00:00:00.000+05:30`);
  const endMs = Date.parse(`${toDateKey}T23:59:59.999+05:30`);
  return {
    startIso: Number.isNaN(startMs) ? `${fromDateKey}T00:00:00.000Z` : new Date(startMs).toISOString(),
    endIso: Number.isNaN(endMs) ? `${toDateKey}T23:59:59.999Z` : new Date(endMs).toISOString(),
  };
}

export function parseJsonSafe<T = Record<string, any>>(raw: unknown, fallback: T = {} as T): T {
  if (!raw) return fallback;
  if (typeof raw === 'object') return raw as T;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
}

export function normalizeCityLabel(cityRaw?: string | null): string {
  const clean = String(cityRaw || '').trim();
  if (!clean) return 'Unspecified City';
  return clean.replace(/\s+/g, ' ');
}

export function normalizeStateLabel(stateRaw?: string | null, cityRaw?: string | null): string {
  const st = String(stateRaw || '').trim();
  if (st) return st.replace(/\s+/g, ' ');
  if (isSuratCity(cityRaw)) return 'Gujarat';
  return 'Unspecified State';
}

export function deriveSalesRegion(
  stateRaw?: string | null,
  cityRaw?: string | null,
  fulfillmentSource?: string | null
): {
  city: string;
  state: string;
  regionLabel: string;
  isSurat: boolean;
} {
  const city = normalizeCityLabel(cityRaw);
  const state = normalizeStateLabel(stateRaw, cityRaw);
  const suratByCity = isSuratCity(cityRaw);
  const suratBySource = String(fulfillmentSource || '').toUpperCase() === 'SURAT' && city === 'Unspecified City';
  const isSurat = suratByCity || suratBySource;

  let regionLabel = state;
  if (isSurat) {
    regionLabel = 'Surat';
  } else if (state.toLowerCase() === 'gujarat') {
    regionLabel = 'Other Gujarat Cities';
  } else if (state === 'Unspecified State') {
    regionLabel = 'Other / Unspecified Region';
  }

  return { city, state, regionLabel, isSurat };
}

export function sanitizeCsvCell(raw: unknown): string {
  let s = String(raw ?? '').replace(/\r?\n/g, ' ').trim();
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (s.includes(',') || s.includes('"')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function computeItemMeasureMetrics(
  item: Record<string, any>,
  product?: Record<string, any> | null
): {
  variantLabel: string;
  isCustomGram: boolean;
  unitsSold: number;
  weightGrams: number;
  volumeMl: number;
  piecesCount: number;
  displayWeight: string;
} {
  const qty = Number(item.quantity || 0);
  const unit = String(item.unit || product?.unit || 'kg').toLowerCase();
  const rawWeightLabel = String(item.weightLabel || '').trim();
  const stockQty = item.stockQuantity !== null && item.stockQuantity !== undefined
    ? Number(item.stockQuantity)
    : null;

  let variantLabel = rawWeightLabel;
  if (!variantLabel) {
    if (unit === 'kg') variantLabel = '1kg (Standard)';
    else if (unit === 'gram') variantLabel = String(product?.weightLabel || 'Custom Grams');
    else if (unit === 'ml') variantLabel = String(product?.weightLabel || 'Standard Bottle');
    else variantLabel = '1 Piece';
  }

  const lowerVar = variantLabel.toLowerCase();
  const isCustomGram =
    (!item.variantId && Boolean(rawWeightLabel) && !['100g', '250g', '500g', '1kg', '2kg'].includes(lowerVar.replace(/\s+/g, ''))) ||
    lowerVar.includes('custom');

  let weightGrams = 0;
  let volumeMl = 0;
  let piecesCount = 0;

  if (unit === 'piece') {
    const perPack = rawWeightLabel ? parsePackPieces(rawWeightLabel) : 1;
    piecesCount = Number((qty * perPack).toFixed(2));
  } else if (unit === 'ml') {
    const mlPerPack = parseWeightGrams(rawWeightLabel) ?? (parseWeightGrams(String(product?.weightLabel || '100ml')) || 100);
    volumeMl = Number((qty * mlPerPack).toFixed(2));
  } else {
    const parsedGrams = rawWeightLabel ? parseWeightGrams(rawWeightLabel) : null;
    if (parsedGrams && parsedGrams > 0) {
      weightGrams = Number((qty * parsedGrams).toFixed(2));
    } else if (stockQty !== null && Number.isFinite(stockQty) && stockQty > 0) {
      weightGrams = unit === 'kg' ? Number((stockQty * 1000).toFixed(2)) : Number(stockQty.toFixed(2));
    } else if (unit === 'kg') {
      weightGrams = Number((qty * 1000).toFixed(2));
    } else {
      const fallbackProdG = parseWeightGrams(String(product?.weightLabel || '1g')) || 1;
      weightGrams = Number((qty * fallbackProdG).toFixed(2));
    }
  }

  return {
    variantLabel,
    isCustomGram,
    unitsSold: Number(qty.toFixed(2)),
    weightGrams,
    volumeMl,
    piecesCount,
    displayWeight: formatMeasureDisplay(weightGrams, volumeMl, piecesCount),
  };
}

export function formatMeasureDisplay(weightGrams: number, volumeMl = 0, piecesCount = 0): string {
  const parts: string[] = [];
  if (weightGrams > 0) {
    if (weightGrams >= 1000) {
      parts.push(`${Number((weightGrams / 1000).toFixed(2))} kg`);
    } else {
      parts.push(`${Math.round(weightGrams)} g`);
    }
  }
  if (volumeMl > 0) {
    if (volumeMl >= 1000) {
      parts.push(`${Number((volumeMl / 1000).toFixed(2))} L`);
    } else {
      parts.push(`${Math.round(volumeMl)} ml`);
    }
  }
  if (piecesCount > 0) {
    parts.push(`${Number(piecesCount.toFixed(2))} pcs`);
  }
  return parts.length ? parts.join(' + ') : '—';
}

export interface SalesPnlFilterInput {
  scope?: 'all_time' | 'period';
  date?: string;
  from?: string;
  to?: string;
  month?: string; // YYYY-MM for calendar
  fulfillmentSource?: string; // all | SURAT | NON_SURAT
  paymentStatus?: string; // all | paid | pending | cod | failed | refunded
  orderStatus?: string; // all | placed | confirmed | processing | packed | dispatched | out_for_delivery | delivered | cancelled | returned
  productId?: string;
  category?: string;
  customerQuery?: string;
  city?: string;
  state?: string;
  region?: string;
}

interface OrderComputedInfo {
  order: Record<string, any>;
  istDate: string;
  addrObj: Record<string, any>;
  custObj: Record<string, any>;
  geo: { city: string; state: string; regionLabel: string; isSurat: boolean };
  items: Record<string, any>[];
  isCancelledOrReturned: boolean;
  grossSales: number;
  discounts: number;
  refunds: number;
  netSales: number;
  gstCollected: number;
  shippingChargedToCustomer: number;
  cogs: number;
  pnlLossAmount: number;
  pnlLossNotes: string;
  cogsMissing: boolean;
  missingCostProductNames: string[];
  unitsSold: number;
  totalWeightGrams: number;
  totalVolumeMl: number;
  totalPieces: number;
  subsequentRefundDate: string | null;
}

export function resolveOrderItemCost(
  item: Record<string, any>,
  product?: Record<string, any> | null,
  variant?: Record<string, any> | null
): { cost: number; missing: boolean } {
  const qty = Math.max(0, Number(item.quantity || 0));
  if (qty <= 0) return { cost: 0, missing: false };

  const storedUnitCost = Number(item.purchasePrice || 0);
  if (storedUnitCost > 0) {
    return { cost: storedUnitCost * qty, missing: false };
  }

  const varCost = Number(variant?.purchasePrice || 0);
  if (varCost > 0) {
    return { cost: varCost * qty, missing: false };
  }

  const prodCost = Number(product?.purchasePrice || 0);
  if (prodCost > 0) {
    const unit = String(item.unit || product?.unit || 'kg').toLowerCase();
    const grams = parseWeightGrams(String(item.weightLabel || ''));
    if (unit === 'kg' && grams && grams > 0) {
      return { cost: prodCost * (grams / 1000) * qty, missing: false };
    }
    return { cost: prodCost * qty, missing: false };
  }

  return { cost: 0, missing: true };
}

function matchesOrderFilters(
  info: OrderComputedInfo,
  filters: SalesPnlFilterInput,
  productsMap: Map<string, Record<string, any>>,
  catNamesMap: Map<string, string>
): boolean {
  const fSource = String(filters.fulfillmentSource || 'all').toUpperCase();
  if (fSource === 'SURAT' || fSource === 'NON_SURAT') {
    const ordSource = String(info.order.fulfillmentSource || 'SURAT').toUpperCase();
    if (ordSource !== fSource) return false;
  }

  const pStatus = String(filters.paymentStatus || 'all').toLowerCase();
  if (pStatus !== 'all' && String(info.order.paymentStatus || '').toLowerCase() !== pStatus) {
    return false;
  }

  const oStatus = String(filters.orderStatus || 'all').toLowerCase();
  if (oStatus !== 'all') {
    const curSt = String(info.order.status || '').toLowerCase();
    if (oStatus === 'placed' || oStatus === 'pending') {
      if (curSt !== 'placed' && curSt !== 'pending') return false;
    } else if (oStatus === 'dispatched' || oStatus === 'shipped') {
      if (curSt !== 'dispatched' && curSt !== 'shipped') return false;
    } else if (curSt !== oStatus) {
      return false;
    }
  }

  if (filters.productId && filters.productId !== 'all') {
    const hasProd = info.items.some(it => String(it.productId) === filters.productId);
    if (!hasProd) return false;
  }

  if (filters.category && filters.category !== 'all') {
    const targetCat = filters.category.trim().toLowerCase();
    const hasCat = info.items.some(it => {
      const prod = productsMap.get(String(it.productId));
      const catId = String(prod?.categoryId || '');
      const resolvedName = (catId && catNamesMap.get(catId)) || String(it.category || prod?.category || '');
      return (
        catId.toLowerCase() === targetCat ||
        resolvedName.toLowerCase() === targetCat ||
        String(it.category || '').toLowerCase() === targetCat
      );
    });
    if (!hasCat) return false;
  }

  if (filters.city && filters.city !== 'all') {
    if (info.geo.city.toLowerCase() !== filters.city.trim().toLowerCase()) return false;
  }

  if (filters.state && filters.state !== 'all') {
    if (info.geo.state.toLowerCase() !== filters.state.trim().toLowerCase()) return false;
  }

  if (filters.region && filters.region !== 'all') {
    if (info.geo.regionLabel.toLowerCase() !== filters.region.trim().toLowerCase()) return false;
  }

  const q = String(filters.customerQuery || '').trim().toLowerCase();
  if (q) {
    const hay = [
      info.order.orderNumber,
      info.custObj.name,
      info.custObj.email,
      info.custObj.phone,
      info.addrObj.fullName,
      info.addrObj.mobileNumber,
      info.geo.city,
      info.geo.state,
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    if (!hay.includes(q)) return false;
  }

  return true;
}

function buildExpenseBreakdown(expenseRows: Array<Record<string, any>>) {
  let shippingExpenses = 0;
  let packagingExpenses = 0;
  let otherOperatingExpenses = 0;
  const catMap = new Map<string, number>();

  for (const e of expenseRows) {
    const cat = String(e.category || 'Miscellaneous').trim() || 'Miscellaneous';
    const amt = Number(e.amount || 0);
    const lower = cat.toLowerCase();

    if (lower === 'shipping' || lower.includes('freight') || lower.includes('courier')) {
      shippingExpenses += amt;
    } else if (lower === 'packaging') {
      packagingExpenses += amt;
    } else {
      otherOperatingExpenses += amt;
    }

    catMap.set(cat, (catMap.get(cat) || 0) + amt);
  }

  const totalExpenses = shippingExpenses + packagingExpenses + otherOperatingExpenses;
  const expensesByCategory = Array.from(catMap.entries())
    .map(([category, total]) => ({ category, total: Math.round(total * 100) / 100 }))
    .sort((a, b) => b.total - a.total);

  return {
    shippingExpenses: Math.round(shippingExpenses),
    packagingExpenses: Math.round(packagingExpenses),
    otherOperatingExpenses: Math.round(otherOperatingExpenses),
    totalExpenses: Math.round(totalExpenses),
    expensesByCategory,
    recordsCount: expenseRows.length,
  };
}

async function fetchHydratedOrdersAndCatalog(
  db: MongoDatabase,
  startIso?: string,
  endIso?: string
) {
  const orderQuery: Record<string, unknown> = {};
  if (startIso || endIso) {
    const range: Record<string, string> = {};
    if (startIso) range.$gte = startIso;
    if (endIso) range.$lte = endIso;
    orderQuery.createdAt = range;
  }

  const [rawOrders, productsList, categoriesList, variantsList] = await Promise.all([
    db.models.Order.find(orderQuery, { _id: 0 }).sort({ createdAt: -1 }).lean<Record<string, any>[]>(),
    db.models.Product.find({}, { _id: 0 }).lean<Record<string, any>[]>(),
    db.models.Category.find({}, { id: 1, name: 1, _id: 0 }).lean<Record<string, any>[]>(),
    db.models.ProductVariant.find({}, { _id: 0 }).lean<Record<string, any>[]>(),
  ]);

  const orderIds = rawOrders.map(o => String(o.id));
  const itemsList = orderIds.length
    ? await db.models.OrderItem.find({ orderId: { $in: orderIds } }, { _id: 0 }).lean<Record<string, any>[]>()
    : [];

  const productsMap = new Map(productsList.map(p => [String(p.id), p]));
  const catNamesMap = new Map(categoriesList.map(c => [String(c.id), String(c.name)]));
  const variantsMap = new Map(variantsList.map(v => [String(v.id), v]));

  const itemsByOrder = new Map<string, Record<string, any>[]>();
  for (const it of itemsList) {
    const oid = String(it.orderId);
    if (!itemsByOrder.has(oid)) itemsByOrder.set(oid, []);
    itemsByOrder.get(oid)!.push(it);
  }

  const computedOrders: OrderComputedInfo[] = rawOrders.map(o => {
    const oid = String(o.id);
    const items = itemsByOrder.get(oid) || [];
    const addrObj = parseJsonSafe(o.deliveryAddress);
    const custObj = parseJsonSafe(o.customerSnapshot);
    const geo = deriveSalesRegion(
      addrObj.state,
      addrObj.city || o.shippingCity,
      o.fulfillmentSource
    );
    const statusLower = String(o.status || '').toLowerCase();
    const isCancelledOrReturned = statusLower === 'cancelled' || statusLower === 'returned';
    const istDate = toIstDateKey(o.createdAt);

    let unitsSold = 0;
    let totalWeightGrams = 0;
    let totalVolumeMl = 0;
    let totalPieces = 0;
    let derivedCogs = 0;
    let hasMissingItemCost = false;
    const missingCostProductNames: string[] = [];

    for (const it of items) {
      const prod = productsMap.get(String(it.productId)) || null;
      const variant = it.variantId ? variantsMap.get(String(it.variantId)) || null : null;
      const meas = computeItemMeasureMetrics(it, prod);
      unitsSold += meas.unitsSold;
      totalWeightGrams += meas.weightGrams;
      totalVolumeMl += meas.volumeMl;
      totalPieces += meas.piecesCount;

      const cRes = resolveOrderItemCost(it, prod, variant);
      derivedCogs += cRes.cost;
      if (cRes.missing) {
        hasMissingItemCost = true;
        if (it.productName && !missingCostProductNames.includes(String(it.productName))) {
          missingCostProductNames.push(String(it.productName));
        }
      }
    }

    const storedOrderCogs = Number(o.costOfGoods || 0);
    const orderCogs = isCancelledOrReturned
      ? 0
      : storedOrderCogs > 0
        ? storedOrderCogs
        : Math.round(derivedCogs);

    const cogsMissing = !isCancelledOrReturned && storedOrderCogs <= 0 && (hasMissingItemCost || (items.length === 0 && orderCogs <= 0));

    const grossSales = isCancelledOrReturned
      ? 0
      : Number(o.subtotal || 0) + Number(o.shippingCharge || 0);
    const discounts = isCancelledOrReturned ? 0 : Number(o.discountAmount || 0);
    const refunds = Number(o.refundAmount || 0);
    const netSales = Math.max(0, grossSales - discounts - refunds);
    const gstCollected = isCancelledOrReturned ? 0 : Number(o.taxAmount || 0);
    const pnlLossAmount = isCancelledOrReturned
      ? 0
      : Math.max(0, Number(o.pnlLossAmount || 0));
    const pnlLossNotes = String(o.pnlLossNotes || '').trim();

    const refDateKey = o.refundDate ? toIstDateKey(o.refundDate) : null;
    const subsequentRefundDate = refDateKey && refDateKey !== istDate ? refDateKey : null;

    return {
      order: o,
      istDate,
      addrObj,
      custObj,
      geo,
      items,
      isCancelledOrReturned,
      grossSales,
      discounts,
      refunds,
      netSales,
      gstCollected,
      shippingChargedToCustomer: isCancelledOrReturned ? 0 : Number(o.shippingCharge || 0),
      cogs: Math.round(orderCogs),
      pnlLossAmount: Math.round(pnlLossAmount),
      pnlLossNotes,
      cogsMissing,
      missingCostProductNames,
      unitsSold: Number(unitsSold.toFixed(2)),
      totalWeightGrams: Number(totalWeightGrams.toFixed(2)),
      totalVolumeMl: Number(totalVolumeMl.toFixed(2)),
      totalPieces: Number(totalPieces.toFixed(2)),
      subsequentRefundDate,
    };
  });

  return {
    computedOrders,
    productsList,
    productsMap,
    catNamesMap,
    variantsMap,
  };
}

function aggregateSummaryMetrics(
  orders: OrderComputedInfo[],
  expenseRows: Array<Record<string, any>>,
  purchasesRows: Array<Record<string, any>>,
  hasNarrowItemFilter: boolean
) {
  let grossSales = 0;
  let totalDiscounts = 0;
  let totalRefunds = 0;
  let gstCollected = 0;
  let shippingChargedToCustomers = 0;
  let cogs = 0;
  let manualOrderLosses = 0;
  let manualOrderLossCount = 0;
  let activeOrdersCount = 0;
  let cancelledOrReturnedCount = 0;
  let totalUnitsSold = 0;
  let totalWeightGrams = 0;
  let totalVolumeMl = 0;
  let totalPieces = 0;
  let incompleteCogsOrdersCount = 0;
  const missingCostProducts = new Set<string>();
  const subsequentRefundAdjustedOrders: Array<{ orderNumber: string; refundAmount: number; refundDate: string }> = [];

  for (const info of orders) {
    if (info.isCancelledOrReturned) {
      cancelledOrReturnedCount += 1;
      totalRefunds += info.refunds;
    } else {
      activeOrdersCount += 1;
      grossSales += info.grossSales;
      totalDiscounts += info.discounts;
      totalRefunds += info.refunds;
      gstCollected += info.gstCollected;
      shippingChargedToCustomers += info.shippingChargedToCustomer;
      cogs += info.cogs;
      if (info.pnlLossAmount > 0) {
        manualOrderLosses += info.pnlLossAmount;
        manualOrderLossCount += 1;
      }
      totalUnitsSold += info.unitsSold;
      totalWeightGrams += info.totalWeightGrams;
      totalVolumeMl += info.totalVolumeMl;
      totalPieces += info.totalPieces;
      if (info.cogsMissing) {
        incompleteCogsOrdersCount += 1;
        info.missingCostProductNames.forEach(n => missingCostProducts.add(n));
      }
    }
    if (info.subsequentRefundDate && info.refunds > 0) {
      subsequentRefundAdjustedOrders.push({
        orderNumber: String(info.order.orderNumber),
        refundAmount: Math.round(info.refunds),
        refundDate: info.subsequentRefundDate,
      });
    }
  }

  const netSales = Math.max(0, grossSales - totalDiscounts - totalRefunds);
  const exp = buildExpenseBreakdown(expenseRows);
  const roundedManualLosses = Math.round(manualOrderLosses);
  const combinedExpensesByCategory =
    roundedManualLosses > 0
      ? [
          ...exp.expensesByCategory,
          { category: 'Order Losses (Manual)', total: roundedManualLosses },
        ].sort((a, b) => b.total - a.total)
      : exp.expensesByCategory;
  const combinedTotalExpenses = exp.totalExpenses + roundedManualLosses;
  const purchaseCosts = Math.round(
    purchasesRows.reduce((s, p) => s + Number(p.totalAmount || 0), 0)
  );
  const grossProfit = netSales - cogs;
  const netProfit = grossProfit - combinedTotalExpenses;
  const profitMarginPct = netSales > 0 ? Math.round((netProfit / netSales) * 1000) / 10 : null;
  const grossMarginPct = netSales > 0 ? Math.round((grossProfit / netSales) * 1000) / 10 : null;

  return {
    totalOrders: orders.length,
    activeOrdersCount,
    cancelledOrReturnedCount,
    totalUnitsSold: Number(totalUnitsSold.toFixed(2)),
    totalWeightGrams: Number(totalWeightGrams.toFixed(2)),
    totalWeightDisplay: formatMeasureDisplay(totalWeightGrams, totalVolumeMl, totalPieces),
    grossSales: Math.round(grossSales),
    totalDiscounts: Math.round(totalDiscounts),
    totalRefunds: Math.round(totalRefunds),
    netSales: Math.round(netSales),
    gstCollected: Math.round(gstCollected),
    shippingChargedToCustomers: Math.round(shippingChargedToCustomers),
    cogs: Math.round(cogs),
    grossProfit: Math.round(grossProfit),
    totalExpenses: combinedTotalExpenses,
    operatingExpenses: exp.otherOperatingExpenses,
    shippingExpenses: exp.shippingExpenses,
    packagingExpenses: exp.packagingExpenses,
    manualOrderLosses: roundedManualLosses,
    manualOrderLossCount,
    expensesByCategory: combinedExpensesByCategory,
    purchaseCosts,
    netProfit: Math.round(netProfit),
    profitMarginPct,
    grossMarginPct,
    hasNarrowItemFilter,
    incompleteData: {
      hasMissingCostData: incompleteCogsOrdersCount > 0,
      incompleteCogsOrdersCount,
      missingCostProducts: Array.from(missingCostProducts),
      subsequentRefundAdjustedCount: subsequentRefundAdjustedOrders.length,
      subsequentRefundAdjustedOrders,
    },
  };
}

function filterToFocusedProductItem(
  item: Record<string, any>,
  filters: SalesPnlFilterInput,
  productsMap: Map<string, Record<string, any>>,
  catNamesMap: Map<string, string>
): boolean {
  if (filters.productId && filters.productId !== 'all' && String(item.productId) !== filters.productId) {
    return false;
  }
  if (filters.category && filters.category !== 'all') {
    const prod = productsMap.get(String(item.productId));
    const catId = String(prod?.categoryId || '');
    const catName = (catId && catNamesMap.get(catId)) || String(item.category || prod?.category || '');
    const target = filters.category.trim().toLowerCase();
    if (
      catId.toLowerCase() !== target &&
      catName.toLowerCase() !== target &&
      String(item.category || '').toLowerCase() !== target
    ) {
      return false;
    }
  }
  return true;
}

export async function getDailyPnlReport(
  db: MongoDatabase,
  rawFilters: SalesPnlFilterInput
) {
  const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(String(rawFilters.date || ''))
    ? String(rawFilters.date)
    : getTodayIstDateKey();

  const overviewFrom = /^\d{4}-\d{2}-\d{2}$/.test(String(rawFilters.from || ''))
    ? String(rawFilters.from)
    : targetDate;
  const overviewTo = /^\d{4}-\d{2}-\d{2}$/.test(String(rawFilters.to || ''))
    ? String(rawFilters.to)
    : targetDate;

  const spanDays = Math.max(
    1,
    Math.round((Date.parse(`${overviewTo}T00:00:00Z`) - Date.parse(`${overviewFrom}T00:00:00Z`)) / 86_400_000) + 1
  );
  const prevOverviewTo = addDaysToDateKey(overviewFrom, -1);
  const prevOverviewFrom = addDaysToDateKey(overviewFrom, -spanDays);

  // Pull full history once cleanly so Overall (all-time) KPIs + scoped period + selected date P&L stay consistent without extra DB roundtrips
  const [hydrated, expensesRows, purchasesRows] = await Promise.all([
    fetchHydratedOrdersAndCatalog(db),
    db.models.Expense.find({}, { _id: 0 }).lean<Record<string, any>[]>(),
    db.models.Purchase.find(
      { status: { $ne: 'cancelled' } },
      { purchaseDate: 1, totalAmount: 1, _id: 0 }
    ).lean<Record<string, any>[]>(),
  ]);

  const { computedOrders, productsList, productsMap, catNamesMap, variantsMap } = hydrated;

  const filteredAllOrders = computedOrders.filter(info =>
    matchesOrderFilters(info, rawFilters, productsMap, catNamesMap)
  );

  const hasNarrowItemFilter = Boolean(
    (rawFilters.productId && rawFilters.productId !== 'all') ||
      (rawFilters.category && rawFilters.category !== 'all') ||
      String(rawFilters.customerQuery || '').trim()
  );

  const inRange = (d: string, a: string, b: string) => d >= a && d <= b;

  // Overall (All-Time Cumulative) metrics across every matching order/expense/purchase in DB
  const overallSummary = aggregateSummaryMetrics(
    filteredAllOrders,
    expensesRows,
    purchasesRows,
    hasNarrowItemFilter
  );

  const dayOrders = filteredAllOrders.filter(o => o.istDate === targetDate);
  const dayExpenses = expensesRows.filter(e => String(e.expenseDate || '').slice(0, 10) === targetDate);
  const dayPurchases = purchasesRows.filter(p => String(p.purchaseDate || '').slice(0, 10) === targetDate);
  const dailySummary = aggregateSummaryMetrics(dayOrders, dayExpenses, dayPurchases, hasNarrowItemFilter);

  const prevDayKey = addDaysToDateKey(targetDate, -1);
  const prevDayOrders = filteredAllOrders.filter(o => o.istDate === prevDayKey);
  const prevDayExpenses = expensesRows.filter(e => String(e.expenseDate || '').slice(0, 10) === prevDayKey);
  const prevDayPurchases = purchasesRows.filter(p => String(p.purchaseDate || '').slice(0, 10) === prevDayKey);
  const previousDaySummary = aggregateSummaryMetrics(prevDayOrders, prevDayExpenses, prevDayPurchases, hasNarrowItemFilter);

  const isAllTimeScope = rawFilters.scope === 'all_time';
  const periodOrders = isAllTimeScope
    ? filteredAllOrders
    : filteredAllOrders.filter(o => inRange(o.istDate, overviewFrom, overviewTo));
  const periodExpenses = isAllTimeScope
    ? expensesRows
    : expensesRows.filter(e => inRange(String(e.expenseDate || '').slice(0, 10), overviewFrom, overviewTo));
  const periodPurchases = isAllTimeScope
    ? purchasesRows
    : purchasesRows.filter(p => inRange(String(p.purchaseDate || '').slice(0, 10), overviewFrom, overviewTo));
  const periodSummary = isAllTimeScope
    ? overallSummary
    : aggregateSummaryMetrics(periodOrders, periodExpenses, periodPurchases, hasNarrowItemFilter);

  const prevPeriodOrders = isAllTimeScope
    ? []
    : filteredAllOrders.filter(o => inRange(o.istDate, prevOverviewFrom, prevOverviewTo));
  const prevPeriodExpenses = isAllTimeScope
    ? []
    : expensesRows.filter(e =>
        inRange(String(e.expenseDate || '').slice(0, 10), prevOverviewFrom, prevOverviewTo)
      );
  const prevPeriodPurchases = isAllTimeScope
    ? []
    : purchasesRows.filter(p =>
        inRange(String(p.purchaseDate || '').slice(0, 10), prevOverviewFrom, prevOverviewTo)
      );
  const previousPeriodSummary = aggregateSummaryMetrics(
    prevPeriodOrders,
    prevPeriodExpenses,
    prevPeriodPurchases,
    hasNarrowItemFilter
  );

  const revDeltaPct =
    !isAllTimeScope && previousPeriodSummary.netSales > 0
      ? Math.round(((periodSummary.netSales - previousPeriodSummary.netSales) / previousPeriodSummary.netSales) * 1000) / 10
      : null;

  // Product-wise daily sales (broken down by Product + Variant so 250g/500g/custom stay distinct)
  const prodDailyMap = new Map<
    string,
    {
      key: string;
      productId: string;
      productName: string;
      productImage: string;
      category: string;
      variant: string;
      isCustomGram: boolean;
      unitsSold: number;
      weightGrams: number;
      volumeMl: number;
      piecesCount: number;
      revenue: number;
      cogs: number;
      grossProfit: number;
      costMissing: boolean;
      orderIds: Set<string>;
      regions: Set<string>;
      ordersList: Array<{
        orderNumber: string;
        customerName: string;
        region: string;
        city: string;
        fulfillmentSource: string;
        quantity: number;
        weightDisplay: string;
        revenue: number;
        createdAt: string;
      }>;
    }
  >();

  // Customer-wise daily sales (one entry per order, preserving multi-item list without double-counting totals)
  const customerOrdersForDay: Array<{
    orderId: string;
    orderNumber: string;
    createdAt: string;
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    city: string;
    state: string;
    region: string;
    fulfillmentSource: string;
    paymentStatus: string;
    orderStatus: string;
    orderAmount: number;
    pnlLossAmount: number;
    pnlLossNotes: string;
    refundAmount: number;
    items: Array<{
      productId: string;
      productName: string;
      variant: string;
      quantity: number;
      weightDisplay: string;
      subtotal: number;
    }>;
  }> = [];

  // Regional daily sales dynamically grouped from actual customer shipping addresses
  const regionMap = new Map<
    string,
    {
      region: string;
      state: string;
      cities: Set<string>;
      customerKeys: Set<string>;
      ordersCount: number;
      unitsSold: number;
      revenue: number;
    }
  >();

  for (const info of dayOrders) {
    const o = info.order;
    const custName = String(info.custObj.name || info.addrObj.fullName || 'Patron');
    const custEmail = String(info.custObj.email || info.addrObj.email || '');
    const custPhone = String(info.custObj.phone || info.addrObj.mobileNumber || '');

    customerOrdersForDay.push({
      orderId: String(o.id),
      orderNumber: String(o.orderNumber),
      createdAt: String(o.createdAt),
      customerName: custName,
      customerEmail: custEmail,
      customerPhone: custPhone,
      city: info.geo.city,
      state: info.geo.state,
      region: info.geo.regionLabel,
      fulfillmentSource: String(o.fulfillmentSource || 'SURAT'),
      paymentStatus: String(o.paymentStatus || 'pending'),
      orderStatus: String(o.status || 'placed'),
      orderAmount: Math.round(Number(o.totalAmount || 0)),
      pnlLossAmount: Math.round(Number(o.pnlLossAmount || 0)),
      pnlLossNotes: String(o.pnlLossNotes || '').trim(),
      refundAmount: Math.round(Number(o.refundAmount || 0)),
      items: info.items.map(it => {
        const prod = productsMap.get(String(it.productId)) || null;
        const m = computeItemMeasureMetrics(it, prod);
        return {
          productId: String(it.productId),
          productName: String(it.productName),
          variant: m.variantLabel,
          quantity: m.unitsSold,
          weightDisplay: m.displayWeight,
          subtotal: Math.round(Number(it.subtotal || 0)),
        };
      }),
    });

    if (info.isCancelledOrReturned) continue;

    // Geography aggregation (active orders only, using order-level totals once per order)
    const regKey = info.geo.regionLabel;
    const regEntry = regionMap.get(regKey) || {
      region: info.geo.regionLabel,
      state: info.geo.state,
      cities: new Set<string>(),
      customerKeys: new Set<string>(),
      ordersCount: 0,
      unitsSold: 0,
      revenue: 0,
    };
    if (info.geo.city !== 'Unspecified City') regEntry.cities.add(info.geo.city);
    regEntry.customerKeys.add(String(o.customerId || custEmail || custName));
    regEntry.ordersCount += 1;
    regEntry.unitsSold += info.unitsSold;
    regEntry.revenue += info.netSales;
    regionMap.set(regKey, regEntry);

    for (const it of info.items) {
      if (!filterToFocusedProductItem(it, rawFilters, productsMap, catNamesMap)) continue;
      const prod = productsMap.get(String(it.productId)) || null;
      const variant = it.variantId ? variantsMap.get(String(it.variantId)) || null : null;
      const meas = computeItemMeasureMetrics(it, prod);
      const costRes = resolveOrderItemCost(it, prod, variant);
      const catId = String(prod?.categoryId || '');
      const catLabel = (catId && catNamesMap.get(catId)) || String(it.category || prod?.category || 'Uncategorized');

      const pKey = `${it.productId}::${meas.variantLabel}`;
      const existing = prodDailyMap.get(pKey) || {
        key: pKey,
        productId: String(it.productId),
        productName: String(it.productName || prod?.name || 'Product'),
        productImage: String(it.productImage || prod?.image || ''),
        category: catLabel,
        variant: meas.variantLabel,
        isCustomGram: meas.isCustomGram,
        unitsSold: 0,
        weightGrams: 0,
        volumeMl: 0,
        piecesCount: 0,
        revenue: 0,
        cogs: 0,
        grossProfit: 0,
        costMissing: false,
        orderIds: new Set<string>(),
        regions: new Set<string>(),
        ordersList: [],
      };

      const itemRev = Number(it.subtotal || 0);
      existing.unitsSold = Number((existing.unitsSold + meas.unitsSold).toFixed(2));
      existing.weightGrams = Number((existing.weightGrams + meas.weightGrams).toFixed(2));
      existing.volumeMl = Number((existing.volumeMl + meas.volumeMl).toFixed(2));
      existing.piecesCount = Number((existing.piecesCount + meas.piecesCount).toFixed(2));
      existing.revenue += itemRev;
      existing.cogs += costRes.cost;
      existing.costMissing = existing.costMissing || costRes.missing;
      existing.grossProfit = existing.revenue - existing.cogs;
      existing.orderIds.add(String(o.id));
      existing.regions.add(info.geo.regionLabel);
      existing.ordersList.push({
        orderNumber: String(o.orderNumber),
        customerName: custName,
        region: info.geo.regionLabel,
        city: info.geo.city,
        fulfillmentSource: String(o.fulfillmentSource || 'SURAT'),
        quantity: meas.unitsSold,
        weightDisplay: meas.displayWeight,
        revenue: Math.round(itemRev),
        createdAt: String(o.createdAt),
      });

      prodDailyMap.set(pKey, existing);
    }
  }

  const productSales = Array.from(prodDailyMap.values())
    .map(p => ({
      key: p.key,
      productId: p.productId,
      productName: p.productName,
      productImage: p.productImage,
      category: p.category,
      variant: p.variant,
      isCustomGram: p.isCustomGram,
      unitsSold: p.unitsSold,
      totalWeightGrams: p.weightGrams,
      totalWeightDisplay: formatMeasureDisplay(p.weightGrams, p.volumeMl, p.piecesCount),
      revenue: Math.round(p.revenue),
      cogs: Math.round(p.cogs),
      grossProfit: Math.round(p.grossProfit),
      costMissing: p.costMissing,
      ordersCount: p.orderIds.size,
      regions: Array.from(p.regions),
      contributingOrders: p.ordersList,
    }))
    .sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold);

  const regionalSales = Array.from(regionMap.values())
    .map(r => ({
      region: r.region,
      state: r.state,
      citiesCount: r.cities.size,
      customersCount: r.customerKeys.size,
      ordersCount: r.ordersCount,
      unitsSold: Number(r.unitsSold.toFixed(2)),
      totalRevenue: Math.round(r.revenue),
      averageOrderValue: r.ordersCount > 0 ? Math.round(r.revenue / r.ordersCount) : 0,
    }))
    .sort((a, b) => b.totalRevenue - a.totalRevenue);

  // Expenses & manual order losses itemized for the selected date (Full Daily P&L Report transparency)
  const dayExpenseItems = dayExpenses.map(e => ({
    id: String(e.id),
    title: String(e.title),
    category: String(e.category || 'Miscellaneous'),
    vendor: String(e.vendor || ''),
    paymentMode: String(e.paymentMode || 'UPI'),
    amount: Math.round(Number(e.amount || 0)),
    expenseDate: String(e.expenseDate || ''),
  }));

  const dayOrderLossItems = dayOrders
    .filter(info => !info.isCancelledOrReturned && info.pnlLossAmount > 0)
    .map(info => ({
      orderId: String(info.order.id),
      orderNumber: String(info.order.orderNumber),
      customerName: String(info.custObj.name || info.addrObj.fullName || 'Patron'),
      amount: info.pnlLossAmount,
      notes: info.pnlLossNotes || 'Manual order P&L loss',
      createdAt: String(info.order.createdAt),
    }));

  // Extract distinct filter dropdown options from catalog & orders cleanly
  const filterOptions = {
    products: productsList
      .map(p => ({ id: String(p.id), name: String(p.name) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    categories: Array.from(
      new Set([
        ...categoriesListSafeNames(catNamesMap),
        ...productsList.map(p => String(p.category || '')).filter(Boolean),
      ])
    ).sort(),
    cities: Array.from(new Set(computedOrders.map(o => o.geo.city).filter(c => c !== 'Unspecified City'))).sort(),
    states: Array.from(new Set(computedOrders.map(o => o.geo.state).filter(s => s !== 'Unspecified State'))).sort(),
    regions: Array.from(new Set(computedOrders.map(o => o.geo.regionLabel))).sort(),
  };

  return {
    timezone: BUSINESS_TIMEZONE,
    selectedDate: targetDate,
    previousDate: prevDayKey,
    nextDate: addDaysToDateKey(targetDate, 1),
    overviewRange: {
      scope: isAllTimeScope ? 'all_time' : 'period',
      from: isAllTimeScope ? '' : overviewFrom,
      to: isAllTimeScope ? '' : overviewTo,
      previousFrom: prevOverviewFrom,
      previousTo: prevOverviewTo,
      revenueComparisonPct: revDeltaPct,
    },
    overallSummary,
    overviewSummary: periodSummary,
    previousPeriodSummary,
    dailyPnl: dailySummary,
    previousDayPnl: previousDaySummary,
    dayExpenseItems,
    dayOrderLossItems,
    productSales,
    customerOrders: customerOrdersForDay,
    regionalSales,
    filterOptions,
  };
}

function categoriesListSafeNames(catNamesMap: Map<string, string>): string[] {
  return Array.from(catNamesMap.values()).filter(Boolean);
}

export async function getHistoricalPnlReport(
  db: MongoDatabase,
  rawFilters: SalesPnlFilterInput & { search?: string }
) {
  const todayKey = getTodayIstDateKey();
  const targetMonth = /^\d{4}-\d{2}$/.test(String(rawFilters.month || ''))
    ? String(rawFilters.month)
    : todayKey.slice(0, 7);

  const [yrStr, moStr] = targetMonth.split('-');
  const yr = Number(yrStr);
  const mo = Number(moStr); // 1-12
  const monthStartKey = `${targetMonth}-01`;
  const daysInMonth = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
  const monthEndKey = `${targetMonth}-${String(daysInMonth).padStart(2, '0')}`;

  const rangeFrom = /^\d{4}-\d{2}-\d{2}$/.test(String(rawFilters.from || ''))
    ? String(rawFilters.from)
    : monthStartKey;
  const rangeTo = /^\d{4}-\d{2}-\d{2}$/.test(String(rawFilters.to || ''))
    ? String(rawFilters.to)
    : monthEndKey;

  const fetchFrom = rangeFrom < monthStartKey ? rangeFrom : monthStartKey;
  const fetchTo = rangeTo > monthEndKey ? rangeTo : monthEndKey;
  const { startIso, endIso } = istDateRangeToUtcIso(fetchFrom, fetchTo);

  const [hydrated, expensesRows, purchasesRows] = await Promise.all([
    fetchHydratedOrdersAndCatalog(db, startIso, endIso),
    db.models.Expense.find(
      { expenseDate: { $gte: fetchFrom, $lte: fetchTo } },
      { _id: 0 }
    ).lean<Record<string, any>[]>(),
    db.models.Purchase.find(
      {
        status: { $ne: 'cancelled' },
        purchaseDate: { $gte: fetchFrom, $lte: fetchTo },
      },
      { purchaseDate: 1, totalAmount: 1, _id: 0 }
    ).lean<Record<string, any>[]>(),
  ]);

  const filteredOrders = hydrated.computedOrders.filter(info =>
    matchesOrderFilters(info, rawFilters, hydrated.productsMap, hydrated.catNamesMap)
  );
  const hasNarrowItemFilter = Boolean(
    (rawFilters.productId && rawFilters.productId !== 'all') ||
      (rawFilters.category && rawFilters.category !== 'all') ||
      String(rawFilters.customerQuery || '').trim()
  );

  // Build day-by-day summary map for the table range [rangeFrom .. rangeTo]
  const computeDayEntry = (dateKey: string) => {
    const dOrders = filteredOrders.filter(o => o.istDate === dateKey);
    const dExp = expensesRows.filter(e => String(e.expenseDate || '').slice(0, 10) === dateKey);
    const dPur = purchasesRows.filter(p => String(p.purchaseDate || '').slice(0, 10) === dateKey);
    const agg = aggregateSummaryMetrics(dOrders, dExp, dPur, hasNarrowItemFilter);

    let indicator: 'profit' | 'loss' | 'no_sales' | 'incomplete' = 'no_sales';
    if (agg.incompleteData.hasMissingCostData) {
      indicator = 'incomplete';
    } else if (agg.activeOrdersCount > 0 || agg.totalExpenses > 0) {
      indicator = agg.netProfit >= 0 ? 'profit' : 'loss';
    }

    return {
      date: dateKey,
      ordersCount: agg.totalOrders,
      activeOrdersCount: agg.activeOrdersCount,
      unitsSold: agg.totalUnitsSold,
      grossSales: agg.grossSales,
      discounts: agg.totalDiscounts,
      refunds: agg.totalRefunds,
      netSales: agg.netSales,
      cogs: agg.cogs,
      grossProfit: agg.grossProfit,
      expenses: agg.totalExpenses,
      netProfit: agg.netProfit,
      profitMarginPct: agg.profitMarginPct,
      indicator,
      hasMissingCostData: agg.incompleteData.hasMissingCostData,
    };
  };

  // Monthly Calendar Days [01 .. daysInMonth]
  const calendarDays = [];
  for (let dayNum = 1; dayNum <= daysInMonth; dayNum += 1) {
    const dKey = `${targetMonth}-${String(dayNum).padStart(2, '0')}`;
    calendarDays.push(computeDayEntry(dKey));
  }

  // Monthly Summary Totals
  const monthlyOrders = filteredOrders.filter(
    o => o.istDate >= monthStartKey && o.istDate <= monthEndKey
  );
  const monthlyExpenses = expensesRows.filter(
    e => String(e.expenseDate || '').slice(0, 10) >= monthStartKey && String(e.expenseDate || '').slice(0, 10) <= monthEndKey
  );
  const monthlyPurchases = purchasesRows.filter(
    p => String(p.purchaseDate || '').slice(0, 10) >= monthStartKey && String(p.purchaseDate || '').slice(0, 10) <= monthEndKey
  );
  const monthlySummary = aggregateSummaryMetrics(
    monthlyOrders,
    monthlyExpenses,
    monthlyPurchases,
    hasNarrowItemFilter
  );

  // Table rows across [rangeFrom .. rangeTo], keeping days with sales or expenses (and optional search filter)
  const dailyRows: ReturnType<typeof computeDayEntry>[] = [];
  let cursor = rangeTo;
  let guard = 0;
  while (cursor >= rangeFrom && guard < 400) {
    guard += 1;
    const entry = computeDayEntry(cursor);
    if (entry.ordersCount > 0 || entry.expenses > 0) {
      dailyRows.push(entry);
    }
    cursor = addDaysToDateKey(cursor, -1);
  }

  const search = String(rawFilters.search || '').trim().toLowerCase();
  const searchedRows = search
    ? dailyRows.filter(
        r =>
          r.date.includes(search) ||
          r.indicator.includes(search) ||
          String(r.netProfit).includes(search)
      )
    : dailyRows;

  return {
    timezone: BUSINESS_TIMEZONE,
    month: targetMonth,
    range: { from: rangeFrom, to: rangeTo },
    monthlySummary: {
      ...monthlySummary,
      profitableDays: calendarDays.filter(d => d.indicator === 'profit').length,
      lossDays: calendarDays.filter(d => d.indicator === 'loss').length,
      incompleteDays: calendarDays.filter(d => d.indicator === 'incomplete').length,
      activeTradingDays: calendarDays.filter(d => d.ordersCount > 0).length,
    },
    calendarDays,
    rows: searchedRows,
  };
}

export async function compareTwoDatesPnl(
  db: MongoDatabase,
  dateA: string,
  dateB: string,
  filters: SalesPnlFilterInput
) {
  const [repA, repB] = await Promise.all([
    getDailyPnlReport(db, { ...filters, date: dateA, from: dateA, to: dateA }),
    getDailyPnlReport(db, { ...filters, date: dateB, from: dateB, to: dateB }),
  ]);

  const pctDiff = (a: number, b: number): number | null => {
    if (b === 0) return null;
    return Math.round(((a - b) / Math.abs(b)) * 1000) / 10;
  };

  return {
    timezone: BUSINESS_TIMEZONE,
    dateA: {
      date: repA.selectedDate,
      pnl: repA.dailyPnl,
      topProducts: repA.productSales.slice(0, 5),
    },
    dateB: {
      date: repB.selectedDate,
      pnl: repB.dailyPnl,
      topProducts: repB.productSales.slice(0, 5),
    },
    variance: {
      revenueDiff: repA.dailyPnl.netSales - repB.dailyPnl.netSales,
      revenueDiffPct: pctDiff(repA.dailyPnl.netSales, repB.dailyPnl.netSales),
      cogsDiff: repA.dailyPnl.cogs - repB.dailyPnl.cogs,
      expensesDiff: repA.dailyPnl.totalExpenses - repB.dailyPnl.totalExpenses,
      netProfitDiff: repA.dailyPnl.netProfit - repB.dailyPnl.netProfit,
      netProfitDiffPct: pctDiff(repA.dailyPnl.netProfit, repB.dailyPnl.netProfit),
      ordersDiff: repA.dailyPnl.activeOrdersCount - repB.dailyPnl.activeOrdersCount,
    },
  };
}

export async function buildSalesExportPayload(
  db: MongoDatabase,
  exportType: 'daily_pnl' | 'historical_pnl' | 'daily_products' | 'daily_customers' | 'daily_regions',
  filters: SalesPnlFilterInput
): Promise<{ report: ReportTableData; csvString: string; filenameBase: string }> {
  if (exportType === 'historical_pnl') {
    const hist = await getHistoricalPnlReport(db, filters);
    const report: ReportTableData = {
      title: `Historical Daily Profit & Loss (${hist.range.from} to ${hist.range.to})`,
      subtitle: `Generated ${getTodayIstDateKey()} (${BUSINESS_TIMEZONE}) · Actual Database Ledger`,
      columns: [
        { header: 'Date (IST)', key: 'date', width: 14 },
        { header: 'Orders', key: 'ordersCount', width: 10 },
        { header: 'Units', key: 'unitsSold', width: 10 },
        { header: 'Net Sales (INR)', key: 'netSales', width: 16 },
        { header: 'COGS (INR)', key: 'cogs', width: 14 },
        { header: 'Expenses (INR)', key: 'expenses', width: 14 },
        { header: 'Net Profit/Loss (INR)', key: 'netProfit', width: 18 },
        { header: 'Status', key: 'indicator', width: 14 },
      ],
      rows: hist.rows.map(r => ({
        date: r.date,
        ordersCount: r.ordersCount,
        unitsSold: r.unitsSold,
        netSales: r.netSales,
        cogs: r.cogs,
        expenses: r.expenses,
        netProfit: r.netProfit,
        indicator: r.indicator.toUpperCase(),
      })),
      summary: [
        { label: 'Total Period Net Sales', value: `INR ${hist.monthlySummary.netSales}` },
        { label: 'Total COGS', value: `INR ${hist.monthlySummary.cogs}` },
        { label: 'Total Operating Expenses', value: `INR ${hist.monthlySummary.totalExpenses}` },
        { label: 'Net Profit / Loss', value: `INR ${hist.monthlySummary.netProfit}` },
      ],
    };
    const csvString = buildSafeCsv(report);
    return { report, csvString, filenameBase: `seth-and-sons-historical-pnl-${hist.range.from}` };
  }

  const daily = await getDailyPnlReport(db, filters);
  const d = daily.dailyPnl;

  if (exportType === 'daily_products') {
    const report: ReportTableData = {
      title: `Product-Wise Daily Sales (${daily.selectedDate})`,
      subtitle: `Generated ${getTodayIstDateKey()} (${BUSINESS_TIMEZONE})`,
      columns: [
        { header: 'Product', key: 'productName', width: 28 },
        { header: 'Variant', key: 'variant', width: 16 },
        { header: 'Units Sold', key: 'unitsSold', width: 12 },
        { header: 'Total Weight', key: 'totalWeightDisplay', width: 14 },
        { header: 'Revenue (INR)', key: 'revenue', width: 16 },
        { header: 'COGS (INR)', key: 'cogs', width: 14 },
        { header: 'Gross Profit (INR)', key: 'grossProfit', width: 16 },
        { header: 'Orders', key: 'ordersCount', width: 10 },
      ],
      rows: daily.productSales.map(p => ({
        productName: p.productName,
        variant: p.variant,
        unitsSold: p.unitsSold,
        totalWeightDisplay: p.totalWeightDisplay,
        revenue: p.revenue,
        cogs: p.costMissing ? 'Incomplete' : p.cogs,
        grossProfit: p.costMissing ? 'Incomplete' : p.grossProfit,
        ordersCount: p.ordersCount,
      })),
    };
    return { report, csvString: buildSafeCsv(report), filenameBase: `seth-and-sons-daily-products-${daily.selectedDate}` };
  }

  if (exportType === 'daily_customers') {
    const report: ReportTableData = {
      title: `Customer-Wise Daily Sales (${daily.selectedDate})`,
      subtitle: `Generated ${getTodayIstDateKey()} (${BUSINESS_TIMEZONE}) · Minimized customer contact fields`,
      columns: [
        { header: 'Order ID', key: 'orderNumber', width: 18 },
        { header: 'Customer Name', key: 'customerName', width: 22 },
        { header: 'Products & Weights', key: 'itemsSummary', width: 34 },
        { header: 'City', key: 'city', width: 14 },
        { header: 'State', key: 'state', width: 14 },
        { header: 'Region', key: 'region', width: 16 },
        { header: 'Source', key: 'fulfillmentSource', width: 12 },
        { header: 'Payment', key: 'paymentStatus', width: 12 },
        { header: 'Order Amount (INR)', key: 'orderAmount', width: 16 },
      ],
      rows: daily.customerOrders.map(c => ({
        orderNumber: c.orderNumber,
        customerName: c.customerName,
        itemsSummary: c.items.map(i => `${i.productName} (${i.variant}) x${i.quantity}`).join('; '),
        city: c.city,
        state: c.state,
        region: c.region,
        fulfillmentSource: c.fulfillmentSource,
        paymentStatus: c.paymentStatus,
        orderAmount: c.orderAmount,
      })),
    };
    return { report, csvString: buildSafeCsv(report), filenameBase: `seth-and-sons-daily-customers-${daily.selectedDate}` };
  }

  if (exportType === 'daily_regions') {
    const report: ReportTableData = {
      title: `Region-Wise Daily Sales (${daily.selectedDate})`,
      subtitle: `Generated ${getTodayIstDateKey()} (${BUSINESS_TIMEZONE})`,
      columns: [
        { header: 'Region / State', key: 'region', width: 24 },
        { header: 'Customers', key: 'customersCount', width: 12 },
        { header: 'Orders', key: 'ordersCount', width: 12 },
        { header: 'Units Sold', key: 'unitsSold', width: 12 },
        { header: 'Revenue (INR)', key: 'totalRevenue', width: 16 },
        { header: 'AOV (INR)', key: 'averageOrderValue', width: 14 },
      ],
      rows: daily.regionalSales.map(r => ({
        region: r.region,
        customersCount: r.customersCount,
        ordersCount: r.ordersCount,
        unitsSold: r.unitsSold,
        totalRevenue: r.totalRevenue,
        averageOrderValue: r.averageOrderValue,
      })),
    };
    return { report, csvString: buildSafeCsv(report), filenameBase: `seth-and-sons-daily-regions-${daily.selectedDate}` };
  }

  // Default: Daily P&L Report
  const report: ReportTableData = {
    title: `Daily Profit & Loss Report (${daily.selectedDate})`,
    subtitle: `Generated ${getTodayIstDateKey()} (${BUSINESS_TIMEZONE}) · Active Orders: ${d.activeOrdersCount}`,
    columns: [
      { header: 'Ledger Line Item', key: 'item', width: 40 },
      { header: 'Amount / Value', key: 'amount', width: 22 },
    ],
    rows: [
      { item: 'Total Orders (Placed / Active)', amount: `${d.totalOrders} (${d.activeOrdersCount} active)` },
      { item: 'Total Units Sold & Weight', amount: `${d.totalUnitsSold} units (${d.totalWeightDisplay})` },
      { item: 'Gross Sales (Products + Customer Shipping)', amount: d.grossSales },
      { item: 'Less: Customer Discounts', amount: -d.totalDiscounts },
      { item: 'Less: Refunds & Returns', amount: -d.totalRefunds },
      { item: 'Net Sales (Revenue Excl. Tax)', amount: d.netSales },
      { item: 'Less: Cost of Goods Sold (COGS)', amount: -d.cogs },
      { item: 'Gross Profit', amount: d.grossProfit },
      { item: 'Less: Operating Expenses (excl. Shipping & Packaging)', amount: -d.operatingExpenses },
      { item: 'Less: Shipping Expenses (Expense Ledger)', amount: -d.shippingExpenses },
      { item: 'Less: Packaging Expenses (Expense Ledger)', amount: -d.packagingExpenses },
      { item: 'Less: Manual Order Losses (with Notes)', amount: -(d.manualOrderLosses || 0) },
      { item: 'Net Profit / Loss', amount: d.netProfit },
      { item: 'Net Profit Margin (%)', amount: d.profitMarginPct !== null ? `${d.profitMarginPct}%` : 'N/A' },
      { item: 'Memo: GST Collected', amount: d.gstCollected },
      { item: 'Memo: Stock Purchase Outflow (POs)', amount: d.purchaseCosts },
    ],
    summary: [
      { label: 'Net Sales', value: `INR ${d.netSales}` },
      { label: 'COGS', value: `INR ${d.cogs}` },
      { label: 'Total Expenses', value: `INR ${d.totalExpenses}` },
      { label: 'Net Profit / Loss', value: `INR ${d.netProfit}` },
    ],
  };
  return { report, csvString: buildSafeCsv(report), filenameBase: `seth-and-sons-daily-pnl-${daily.selectedDate}` };
}

function buildSafeCsv(report: ReportTableData): string {
  const lines = [
    report.columns.map(c => sanitizeCsvCell(c.header)).join(','),
    ...report.rows.map(r => report.columns.map(c => sanitizeCsvCell(r[c.key] ?? '')).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}
