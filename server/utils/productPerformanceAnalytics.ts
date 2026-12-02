import type { MongoDatabase } from '../db/mongo.ts';
import type { ReportTableData } from '../services/exportService.ts';
import {
  addDaysToDateKey,
  BUSINESS_TIMEZONE,
  computeItemMeasureMetrics,
  deriveSalesRegion,
  formatMeasureDisplay,
  getTodayIstDateKey,
  istDateRangeToUtcIso,
  parseJsonSafe,
  sanitizeCsvCell,
  toIstDateKey,
} from './salesPnlAnalytics.ts';
import { parseWeightGrams } from '../../shared/catalogSeed.ts';

export type ProductPerfPeriod = 'weekly' | 'monthly' | 'yearly' | 'custom';

export interface ProductPerformanceFilterInput {
  period?: ProductPerfPeriod;
  periodPreset?: 'current' | 'previous' | 'custom';
  weekDate?: string; // Any YYYY-MM-DD inside target week (Mon-Sun IST)
  month?: string; // YYYY-MM
  year?: string; // YYYY
  from?: string;
  to?: string;
  productId?: string;
  category?: string;
  variant?: string;
  city?: string;
  state?: string;
  region?: string;
  fulfillmentSource?: string; // all | SURAT | NON_SURAT
  q?: string;
  sortBy?: 'revenue' | 'units' | 'grossProfit' | 'weight';
  page?: number;
  limit?: number;
}

export function resolvePeriodWindow(input: ProductPerformanceFilterInput): {
  period: ProductPerfPeriod;
  from: string;
  to: string;
  prevFrom: string;
  prevTo: string;
  label: string;
} {
  const today = getTodayIstDateKey();
  const period: ProductPerfPeriod =
    input.period === 'weekly' ||
    input.period === 'monthly' ||
    input.period === 'yearly' ||
    input.period === 'custom'
      ? input.period
      : 'monthly';

  if (period === 'custom' && input.from && input.to && /^\d{4}-\d{2}-\d{2}$/.test(input.from) && /^\d{4}-\d{2}-\d{2}$/.test(input.to)) {
    const f = input.from <= input.to ? input.from : input.to;
    const t = input.to >= input.from ? input.to : input.from;
    const span = Math.max(1, Math.round((Date.parse(`${t}T00:00:00Z`) - Date.parse(`${f}T00:00:00Z`)) / 86_400_000) + 1);
    const prevTo = addDaysToDateKey(f, -1);
    const prevFrom = addDaysToDateKey(f, -span);
    return {
      period,
      from: f,
      to: t,
      prevFrom,
      prevTo,
      label: `${f} to ${t}`,
    };
  }

  if (period === 'weekly') {
    const anchor =
      input.weekDate && /^\d{4}-\d{2}-\d{2}$/.test(input.weekDate) ? input.weekDate : today;
    const anchorDate = new Date(`${anchor}T00:00:00Z`);
    // Monday-based business week (Mon=1 .. Sun=0 -> shift 6)
    const isoDayOffset = (anchorDate.getUTCDay() + 6) % 7;
    let monday = addDaysToDateKey(anchor, -isoDayOffset);
    if (input.periodPreset === 'previous' && !input.weekDate) {
      monday = addDaysToDateKey(monday, -7);
    }
    const sunday = addDaysToDateKey(monday, 6);
    const prevMonday = addDaysToDateKey(monday, -7);
    const prevSunday = addDaysToDateKey(monday, -1);
    return {
      period,
      from: monday,
      to: sunday,
      prevFrom: prevMonday,
      prevTo: prevSunday,
      label: `Week ${monday} – ${sunday}`,
    };
  }

  if (period === 'yearly') {
    const currentYr = Number(today.slice(0, 4));
    let yr = input.year && /^\d{4}$/.test(input.year) ? Number(input.year) : currentYr;
    if (input.periodPreset === 'previous' && !input.year) {
      yr = currentYr - 1;
    }
    const from = `${yr}-01-01`;
    const to = `${yr}-12-31`;
    return {
      period,
      from,
      to,
      prevFrom: `${yr - 1}-01-01`,
      prevTo: `${yr - 1}-12-31`,
      label: `Year ${yr}`,
    };
  }

  // Monthly (default)
  let monthKey = today.slice(0, 7);
  if (input.month && /^\d{4}-\d{2}$/.test(input.month)) {
    monthKey = input.month;
  } else if (input.periodPreset === 'previous') {
    const [y, m] = monthKey.split('-').map(Number);
    const prevD = new Date(Date.UTC(y, m - 2, 1));
    monthKey = prevD.toISOString().slice(0, 7);
  }
  const [yr, mo] = monthKey.split('-').map(Number);
  const lastDay = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
  const prevMonthDate = new Date(Date.UTC(yr, mo - 2, 1));
  const prevMonthKey = prevMonthDate.toISOString().slice(0, 7);
  const prevLastDay = new Date(
    Date.UTC(prevMonthDate.getUTCFullYear(), prevMonthDate.getUTCMonth() + 1, 0)
  ).getUTCDate();

  return {
    period: 'monthly',
    from: `${monthKey}-01`,
    to: `${monthKey}-${String(lastDay).padStart(2, '0')}`,
    prevFrom: `${prevMonthKey}-01`,
    prevTo: `${prevMonthKey}-${String(prevLastDay).padStart(2, '0')}`,
    label: `Month ${monthKey}`,
  };
}

function resolveLineItemCost(
  item: Record<string, any>,
  product?: Record<string, any> | null,
  variant?: Record<string, any> | null
): { cost: number; missing: boolean } {
  const qty = Math.max(0, Number(item.quantity || 0));
  if (qty <= 0) return { cost: 0, missing: false };
  const stored = Number(item.purchasePrice || 0);
  if (stored > 0) return { cost: stored * qty, missing: false };
  const varCost = Number(variant?.purchasePrice || 0);
  if (varCost > 0) return { cost: varCost * qty, missing: false };
  const prodCost = Number(product?.purchasePrice || 0);
  if (prodCost > 0) {
    const unit = String(item.unit || product?.unit || 'kg').toLowerCase();
    const g = parseWeightGrams(String(item.weightLabel || ''));
    if (unit === 'kg' && g && g > 0) return { cost: prodCost * (g / 1000) * qty, missing: false };
    return { cost: prodCost * qty, missing: false };
  }
  return { cost: 0, missing: true };
}

interface HydratedSaleItem {
  orderId: string;
  orderNumber: string;
  istDate: string;
  createdAt: string;
  fulfillmentSource: string;
  customerName: string;
  city: string;
  state: string;
  regionLabel: string;
  productId: string;
  productName: string;
  productImage: string;
  category: string;
  categoryId: string;
  variantLabel: string;
  isCustomGram: boolean;
  unitsSold: number;
  weightGrams: number;
  volumeMl: number;
  piecesCount: number;
  displayWeight: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  costMissing: boolean;
}

async function fetchActiveSalesItemsInRange(
  db: MongoDatabase,
  fromDateKey: string,
  toDateKey: string
) {
  const { startIso, endIso } = istDateRangeToUtcIso(fromDateKey, toDateKey);

  const [orders, productsList, categoriesList, variantsList] = await Promise.all([
    db.models.Order.find(
      {
        status: { $nin: ['cancelled', 'returned'] },
        createdAt: { $gte: startIso, $lte: endIso },
      },
      { _id: 0 }
    )
      .sort({ createdAt: -1 })
      .lean<Record<string, any>[]>(),
    db.models.Product.find({}, { _id: 0 }).lean<Record<string, any>[]>(),
    db.models.Category.find({}, { id: 1, name: 1, _id: 0 }).lean<Record<string, any>[]>(),
    db.models.ProductVariant.find({}, { _id: 0 }).lean<Record<string, any>[]>(),
  ]);

  const orderIds = orders.map(o => String(o.id));
  const rawItems = orderIds.length
    ? await db.models.OrderItem.find({ orderId: { $in: orderIds } }, { _id: 0 }).lean<Record<string, any>[]>()
    : [];

  const orderMap = new Map(orders.map(o => [String(o.id), o]));
  const prodMap = new Map(productsList.map(p => [String(p.id), p]));
  const catNamesMap = new Map(categoriesList.map(c => [String(c.id), String(c.name)]));
  const varMap = new Map(variantsList.map(v => [String(v.id), v]));

  const lineItems: HydratedSaleItem[] = [];

  for (const it of rawItems) {
    const o = orderMap.get(String(it.orderId));
    if (!o) continue;
    const istDate = toIstDateKey(o.createdAt);
    if (istDate < fromDateKey || istDate > toDateKey) continue;

    const prod = prodMap.get(String(it.productId)) || null;
    const variant = it.variantId ? varMap.get(String(it.variantId)) || null : null;
    const addrObj = parseJsonSafe(o.deliveryAddress);
    const custObj = parseJsonSafe(o.customerSnapshot);
    const geo = deriveSalesRegion(
      addrObj.state,
      addrObj.city || o.shippingCity,
      o.fulfillmentSource
    );
    const meas = computeItemMeasureMetrics(it, prod);
    const costRes = resolveLineItemCost(it, prod, variant);
    const catId = String(prod?.categoryId || '');
    const catLabel = (catId && catNamesMap.get(catId)) || String(it.category || prod?.category || 'Uncategorized');
    const rev = Number(it.subtotal || 0);

    lineItems.push({
      orderId: String(o.id),
      orderNumber: String(o.orderNumber),
      istDate,
      createdAt: String(o.createdAt),
      fulfillmentSource: String(o.fulfillmentSource || 'SURAT'),
      customerName: String(custObj.name || addrObj.fullName || 'Patron'),
      city: geo.city,
      state: geo.state,
      regionLabel: geo.regionLabel,
      productId: String(it.productId),
      productName: String(it.productName || prod?.name || 'Product'),
      productImage: String(it.productImage || prod?.image || ''),
      category: catLabel,
      categoryId: catId,
      variantLabel: meas.variantLabel,
      isCustomGram: meas.isCustomGram,
      unitsSold: meas.unitsSold,
      weightGrams: meas.weightGrams,
      volumeMl: meas.volumeMl,
      piecesCount: meas.piecesCount,
      displayWeight: meas.displayWeight,
      revenue: rev,
      cogs: Math.round(costRes.cost),
      grossProfit: Math.round(rev - costRes.cost),
      costMissing: costRes.missing,
    });
  }

  return {
    lineItems,
    productsList,
    prodMap,
    catNamesMap,
    variantsList,
  };
}

function matchesItemFilters(item: HydratedSaleItem, f: ProductPerformanceFilterInput): boolean {
  const fs = String(f.fulfillmentSource || 'all').toUpperCase();
  if ((fs === 'SURAT' || fs === 'NON_SURAT') && item.fulfillmentSource.toUpperCase() !== fs) {
    return false;
  }
  if (f.productId && f.productId !== 'all' && item.productId !== f.productId) {
    return false;
  }
  if (f.category && f.category !== 'all') {
    const t = f.category.trim().toLowerCase();
    if (item.category.toLowerCase() !== t && item.categoryId.toLowerCase() !== t) return false;
  }
  if (f.variant && f.variant !== 'all') {
    if (f.variant === 'custom_grams') {
      if (!item.isCustomGram) return false;
    } else if (item.variantLabel.toLowerCase() !== f.variant.trim().toLowerCase()) {
      return false;
    }
  }
  if (f.city && f.city !== 'all' && item.city.toLowerCase() !== f.city.trim().toLowerCase()) {
    return false;
  }
  if (f.state && f.state !== 'all' && item.state.toLowerCase() !== f.state.trim().toLowerCase()) {
    return false;
  }
  if (f.region && f.region !== 'all' && item.regionLabel.toLowerCase() !== f.region.trim().toLowerCase()) {
    return false;
  }
  const q = String(f.q || '').trim().toLowerCase();
  if (q) {
    const hay = `${item.productName} ${item.category} ${item.variantLabel} ${item.city} ${item.state} ${item.regionLabel}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

export async function getProductPerformanceReport(
  db: MongoDatabase,
  rawFilters: ProductPerformanceFilterInput
) {
  const windowInfo = resolvePeriodWindow(rawFilters);
  const fetchStart = windowInfo.prevFrom < windowInfo.from ? windowInfo.prevFrom : windowInfo.from;
  const fetchEnd = windowInfo.to > windowInfo.prevTo ? windowInfo.to : windowInfo.prevTo;

  const { lineItems, productsList, catNamesMap } = await fetchActiveSalesItemsInRange(
    db,
    fetchStart,
    fetchEnd
  );

  const filteredItemsAll = lineItems.filter(it => matchesItemFilters(it, rawFilters));
  const currentItems = filteredItemsAll.filter(
    it => it.istDate >= windowInfo.from && it.istDate <= windowInfo.to
  );
  const prevItems = filteredItemsAll.filter(
    it => it.istDate >= windowInfo.prevFrom && it.istDate <= windowInfo.prevTo
  );

  // Aggregate previous period per product for % growth calculations
  const prevByProduct = new Map<string, { units: number; revenue: number }>();
  for (const it of prevItems) {
    const p = prevByProduct.get(it.productId) || { units: 0, revenue: 0 };
    p.units += it.unitsSold;
    p.revenue += it.revenue;
    prevByProduct.set(it.productId, p);
  }

  // Product rollup map
  const prodStatsMap = new Map<
    string,
    {
      productId: string;
      productName: string;
      productImage: string;
      category: string;
      unitsSold: number;
      totalWeightGrams: number;
      totalVolumeMl: number;
      totalPieces: number;
      revenue: number;
      cogs: number;
      grossProfit: number;
      costMissing: boolean;
      orderIds: Set<string>;
      variantCounts: Map<string, number>;
      regionRevenue: Map<string, number>;
    }
  >();

  // Variant global rollup
  const globalVariantMap = new Map<
    string,
    {
      variant: string;
      isCustomGram: boolean;
      unitsSold: number;
      totalWeightGrams: number;
      totalVolumeMl: number;
      totalPieces: number;
      revenue: number;
      orderIds: Set<string>;
      productIds: Set<string>;
    }
  >();

  // Product + Variant detailed table
  const prodVariantMap = new Map<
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
      totalWeightGrams: number;
      totalVolumeMl: number;
      totalPieces: number;
      revenue: number;
      cogs: number;
      grossProfit: number;
      costMissing: boolean;
      orderIds: Set<string>;
    }
  >();

  // Region -> Product -> Variant breakdown
  const regionProductMap = new Map<
    string,
    {
      key: string;
      region: string;
      state: string;
      city: string;
      fulfillmentSource: string;
      productId: string;
      productName: string;
      variant: string;
      unitsSold: number;
      totalWeightGrams: number;
      totalVolumeMl: number;
      totalPieces: number;
      revenue: number;
      orderIds: Set<string>;
    }
  >();

  const regionTotalsMap = new Map<
    string,
    {
      region: string;
      unitsSold: number;
      totalWeightGrams: number;
      revenue: number;
      orderIds: Set<string>;
      productRevenue: Map<string, number>;
      variantUnits: Map<string, number>;
    }
  >();

  let totalUnitsSold = 0;
  let totalWeightGrams = 0;
  let totalVolumeMl = 0;
  let totalPieces = 0;
  let totalProductRevenue = 0;
  let totalProductCogs = 0;
  let anyCostMissing = false;

  for (const it of currentItems) {
    totalUnitsSold += it.unitsSold;
    totalWeightGrams += it.weightGrams;
    totalVolumeMl += it.volumeMl;
    totalPieces += it.piecesCount;
    totalProductRevenue += it.revenue;
    totalProductCogs += it.cogs;
    if (it.costMissing) anyCostMissing = true;

    // 1. Product stats
    const ps = prodStatsMap.get(it.productId) || {
      productId: it.productId,
      productName: it.productName,
      productImage: it.productImage,
      category: it.category,
      unitsSold: 0,
      totalWeightGrams: 0,
      totalVolumeMl: 0,
      totalPieces: 0,
      revenue: 0,
      cogs: 0,
      grossProfit: 0,
      costMissing: false,
      orderIds: new Set<string>(),
      variantCounts: new Map<string, number>(),
      regionRevenue: new Map<string, number>(),
    };
    ps.unitsSold = Number((ps.unitsSold + it.unitsSold).toFixed(2));
    ps.totalWeightGrams = Number((ps.totalWeightGrams + it.weightGrams).toFixed(2));
    ps.totalVolumeMl = Number((ps.totalVolumeMl + it.volumeMl).toFixed(2));
    ps.totalPieces = Number((ps.totalPieces + it.piecesCount).toFixed(2));
    ps.revenue += it.revenue;
    ps.cogs += it.cogs;
    ps.grossProfit += it.grossProfit;
    ps.costMissing = ps.costMissing || it.costMissing;
    ps.orderIds.add(it.orderId);
    ps.variantCounts.set(it.variantLabel, (ps.variantCounts.get(it.variantLabel) || 0) + it.unitsSold);
    ps.regionRevenue.set(it.regionLabel, (ps.regionRevenue.get(it.regionLabel) || 0) + it.revenue);
    prodStatsMap.set(it.productId, ps);

    // 2. Global variant stats
    const gv = globalVariantMap.get(it.variantLabel) || {
      variant: it.variantLabel,
      isCustomGram: it.isCustomGram,
      unitsSold: 0,
      totalWeightGrams: 0,
      totalVolumeMl: 0,
      totalPieces: 0,
      revenue: 0,
      orderIds: new Set<string>(),
      productIds: new Set<string>(),
    };
    gv.unitsSold = Number((gv.unitsSold + it.unitsSold).toFixed(2));
    gv.totalWeightGrams = Number((gv.totalWeightGrams + it.weightGrams).toFixed(2));
    gv.totalVolumeMl = Number((gv.totalVolumeMl + it.volumeMl).toFixed(2));
    gv.totalPieces = Number((gv.totalPieces + it.piecesCount).toFixed(2));
    gv.revenue += it.revenue;
    gv.orderIds.add(it.orderId);
    gv.productIds.add(it.productId);
    globalVariantMap.set(it.variantLabel, gv);

    // 3. Product-Variant table
    const pvKey = `${it.productId}::${it.variantLabel}`;
    const pv = prodVariantMap.get(pvKey) || {
      key: pvKey,
      productId: it.productId,
      productName: it.productName,
      productImage: it.productImage,
      category: it.category,
      variant: it.variantLabel,
      isCustomGram: it.isCustomGram,
      unitsSold: 0,
      totalWeightGrams: 0,
      totalVolumeMl: 0,
      totalPieces: 0,
      revenue: 0,
      cogs: 0,
      grossProfit: 0,
      costMissing: false,
      orderIds: new Set<string>(),
    };
    pv.unitsSold = Number((pv.unitsSold + it.unitsSold).toFixed(2));
    pv.totalWeightGrams = Number((pv.totalWeightGrams + it.weightGrams).toFixed(2));
    pv.totalVolumeMl = Number((pv.totalVolumeMl + it.volumeMl).toFixed(2));
    pv.totalPieces = Number((pv.totalPieces + it.piecesCount).toFixed(2));
    pv.revenue += it.revenue;
    pv.cogs += it.cogs;
    pv.grossProfit += it.grossProfit;
    pv.costMissing = pv.costMissing || it.costMissing;
    pv.orderIds.add(it.orderId);
    prodVariantMap.set(pvKey, pv);

    // 4. Region -> Product -> Variant
    const rpKey = `${it.regionLabel}::${it.city}::${it.productId}::${it.variantLabel}`;
    const rp = regionProductMap.get(rpKey) || {
      key: rpKey,
      region: it.regionLabel,
      state: it.state,
      city: it.city,
      fulfillmentSource: it.fulfillmentSource,
      productId: it.productId,
      productName: it.productName,
      variant: it.variantLabel,
      unitsSold: 0,
      totalWeightGrams: 0,
      totalVolumeMl: 0,
      totalPieces: 0,
      revenue: 0,
      orderIds: new Set<string>(),
    };
    rp.unitsSold = Number((rp.unitsSold + it.unitsSold).toFixed(2));
    rp.totalWeightGrams = Number((rp.totalWeightGrams + it.weightGrams).toFixed(2));
    rp.totalVolumeMl = Number((rp.totalVolumeMl + it.volumeMl).toFixed(2));
    rp.totalPieces = Number((rp.totalPieces + it.piecesCount).toFixed(2));
    rp.revenue += it.revenue;
    rp.orderIds.add(it.orderId);
    regionProductMap.set(rpKey, rp);

    // 5. Region totals
    const rt = regionTotalsMap.get(it.regionLabel) || {
      region: it.regionLabel,
      unitsSold: 0,
      totalWeightGrams: 0,
      revenue: 0,
      orderIds: new Set<string>(),
      productRevenue: new Map<string, number>(),
      variantUnits: new Map<string, number>(),
    };
    rt.unitsSold = Number((rt.unitsSold + it.unitsSold).toFixed(2));
    rt.totalWeightGrams = Number((rt.totalWeightGrams + it.weightGrams).toFixed(2));
    rt.revenue += it.revenue;
    rt.orderIds.add(it.orderId);
    rt.productRevenue.set(it.productName, (rt.productRevenue.get(it.productName) || 0) + it.revenue);
    rt.variantUnits.set(it.variantLabel, (rt.variantUnits.get(it.variantLabel) || 0) + it.unitsSold);
    regionTotalsMap.set(it.regionLabel, rt);
  }

  const pctChange = (curr: number, prev: number): number | null => {
    if (prev <= 0) return null;
    return Math.round(((curr - prev) / prev) * 1000) / 10;
  };

  const productList = Array.from(prodStatsMap.values()).map(p => {
    const prev = prevByProduct.get(p.productId) || { units: 0, revenue: 0 };
    const topVar = Array.from(p.variantCounts.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '—';
    const topReg = Array.from(p.regionRevenue.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '—';
    return {
      productId: p.productId,
      productName: p.productName,
      productImage: p.productImage,
      category: p.category,
      unitsSold: p.unitsSold,
      totalWeightGrams: p.totalWeightGrams,
      totalWeightDisplay: formatMeasureDisplay(p.totalWeightGrams, p.totalVolumeMl, p.totalPieces),
      ordersCount: p.orderIds.size,
      revenue: Math.round(p.revenue),
      cogs: Math.round(p.cogs),
      grossProfit: Math.round(p.grossProfit),
      costMissing: p.costMissing,
      avgSellingPrice: p.unitsSold > 0 ? Math.round(p.revenue / p.unitsSold) : 0,
      mostPopularVariant: topVar,
      bestSellingRegion: topReg,
      growthUnitsPct: pctChange(p.unitsSold, prev.units),
      growthRevenuePct: pctChange(p.revenue, prev.revenue),
    };
  });

  // Sort strictly per requested ranking modes
  const bestSellingRanking = [...productList]
    .sort((a, b) => b.unitsSold - a.unitsSold || b.totalWeightGrams - a.totalWeightGrams || b.ordersCount - a.ordersCount)
    .map((p, idx) => ({ ...p, rank: idx + 1 }));

  const highestRevenueRanking = [...productList]
    .sort((a, b) => b.revenue - a.revenue || b.grossProfit - a.grossProfit)
    .map((p, idx) => ({ ...p, rank: idx + 1 }));

  const sortMode = rawFilters.sortBy || 'revenue';
  const sortedProductsTable = [...productList].sort((a, b) => {
    if (sortMode === 'units') return b.unitsSold - a.unitsSold || b.revenue - a.revenue;
    if (sortMode === 'grossProfit') return b.grossProfit - a.grossProfit || b.revenue - a.revenue;
    if (sortMode === 'weight') return b.totalWeightGrams - a.totalWeightGrams || b.unitsSold - a.unitsSold;
    return b.revenue - a.revenue || b.unitsSold - a.unitsSold;
  });

  const variantSummaryRaw = Array.from(globalVariantMap.values())
    .map(v => ({
      variant: v.variant,
      isCustomGram: v.isCustomGram,
      unitsSold: v.unitsSold,
      totalWeightGrams: v.totalWeightGrams,
      totalWeightDisplay: formatMeasureDisplay(v.totalWeightGrams, v.totalVolumeMl, v.totalPieces),
      revenue: Math.round(v.revenue),
      ordersCount: v.orderIds.size,
      productsCount: v.productIds.size,
    }))
    .sort((a, b) => b.unitsSold - a.unitsSold || b.revenue - a.revenue);

  const variantSummary = variantSummaryRaw.map((v, idx) => ({
    ...v,
    isTopVariant: idx === 0 && v.unitsSold > 0,
  }));

  const productVariantRows = Array.from(prodVariantMap.values())
    .map(pv => ({
      key: pv.key,
      productId: pv.productId,
      productName: pv.productName,
      productImage: pv.productImage,
      category: pv.category,
      variant: pv.variant,
      isCustomGram: pv.isCustomGram,
      unitsSold: pv.unitsSold,
      totalWeightGrams: pv.totalWeightGrams,
      totalWeightDisplay: formatMeasureDisplay(pv.totalWeightGrams, pv.totalVolumeMl, pv.totalPieces),
      revenue: Math.round(pv.revenue),
      cogs: Math.round(pv.cogs),
      grossProfit: Math.round(pv.grossProfit),
      costMissing: pv.costMissing,
      ordersCount: pv.orderIds.size,
    }))
    .sort((a, b) => b.unitsSold - a.unitsSold || b.revenue - a.revenue);

  const regionProductRows = Array.from(regionProductMap.values())
    .map(rp => ({
      key: rp.key,
      region: rp.region,
      state: rp.state,
      city: rp.city,
      fulfillmentSource: rp.fulfillmentSource,
      productId: rp.productId,
      productName: rp.productName,
      variant: rp.variant,
      unitsSold: rp.unitsSold,
      totalWeightGrams: rp.totalWeightGrams,
      totalWeightDisplay: formatMeasureDisplay(rp.totalWeightGrams, rp.totalVolumeMl, rp.totalPieces),
      revenue: Math.round(rp.revenue),
      ordersCount: rp.orderIds.size,
    }))
    .sort((a, b) => b.revenue - a.revenue || b.unitsSold - a.unitsSold);

  const regionalSummary = Array.from(regionTotalsMap.values())
    .map(rt => {
      const topProd = Array.from(rt.productRevenue.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '—';
      const topVar = Array.from(rt.variantUnits.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '—';
      return {
        region: rt.region,
        unitsSold: rt.unitsSold,
        totalWeightDisplay: formatMeasureDisplay(rt.totalWeightGrams),
        revenue: Math.round(rt.revenue),
        ordersCount: rt.orderIds.size,
        topProduct: topProd,
        topVariant: topVar,
      };
    })
    .sort((a, b) => b.revenue - a.revenue);

  // Pagination on main productVariantRows / sortedProductsTable cleanly if requested
  const page = Math.max(1, Number(rawFilters.page || 1));
  const limit = Math.max(0, Number(rawFilters.limit || 0));
  const totalRows = regionProductRows.length;
  const pagedRegionRows =
    limit > 0 ? regionProductRows.slice((page - 1) * limit, (page - 1) * limit + limit) : regionProductRows;

  const filterOptions = {
    products: productsList
      .map(p => ({ id: String(p.id), name: String(p.name) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    categories: Array.from(
      new Set([
        ...Array.from(catNamesMap.values()).filter(Boolean),
        ...productsList.map(p => String(p.category || '')).filter(Boolean),
      ])
    ).sort(),
    variants: Array.from(new Set(lineItems.map(i => i.variantLabel))).sort(),
    cities: Array.from(new Set(lineItems.map(i => i.city).filter(c => c !== 'Unspecified City'))).sort(),
    states: Array.from(new Set(lineItems.map(i => i.state).filter(s => s !== 'Unspecified State'))).sort(),
    regions: Array.from(new Set(lineItems.map(i => i.regionLabel))).sort(),
  };

  return {
    timezone: BUSINESS_TIMEZONE,
    window: windowInfo,
    ratingsAvailable: false,
    ratingsNote: 'No customer product review or star-rating collection exists in the database.',
    overview: {
      totalProductsSold: productList.length,
      totalUnitsSold: Number(totalUnitsSold.toFixed(2)),
      totalWeightDisplay: formatMeasureDisplay(totalWeightGrams, totalVolumeMl, totalPieces),
      totalProductRevenue: Math.round(totalProductRevenue),
      totalProductCogs: Math.round(totalProductCogs),
      totalProductGrossProfit: Math.round(totalProductRevenue - totalProductCogs),
      anyCostMissing,
      bestSellingProduct: bestSellingRanking[0]
        ? {
            productId: bestSellingRanking[0].productId,
            productName: bestSellingRanking[0].productName,
            unitsSold: bestSellingRanking[0].unitsSold,
            totalWeightDisplay: bestSellingRanking[0].totalWeightDisplay,
            revenue: bestSellingRanking[0].revenue,
          }
        : null,
      highestRevenueProduct: highestRevenueRanking[0]
        ? {
            productId: highestRevenueRanking[0].productId,
            productName: highestRevenueRanking[0].productName,
            revenue: highestRevenueRanking[0].revenue,
            grossProfit: highestRevenueRanking[0].grossProfit,
            unitsSold: highestRevenueRanking[0].unitsSold,
          }
        : null,
      mostPopularVariant: variantSummary[0]
        ? {
            variant: variantSummary[0].variant,
            unitsSold: variantSummary[0].unitsSold,
            totalWeightDisplay: variantSummary[0].totalWeightDisplay,
            revenue: variantSummary[0].revenue,
          }
        : null,
    },
    bestSellingProducts: bestSellingRanking,
    highestRevenueProducts: highestRevenueRanking,
    productsTable: sortedProductsTable,
    variantSummary,
    productVariantRows,
    regionalSummary,
    regionProductRows: pagedRegionRows,
    allRegionProductRowsCount: totalRows,
    pagination: {
      page,
      limit: limit || totalRows,
      total: totalRows,
      totalPages: limit > 0 ? Math.max(1, Math.ceil(totalRows / limit)) : 1,
    },
    filterOptions,
  };
}

export async function getIndividualProductPerformance(
  db: MongoDatabase,
  productId: string,
  filters: ProductPerformanceFilterInput
) {
  const productDoc = await db.models.Product.findOne({ id: productId }, { _id: 0 }).lean<Record<string, any> | null>();
  if (!productDoc) return null;

  const variantsList = await db.models.ProductVariant.find({ productId }, { _id: 0 }).lean<Record<string, any>[]>();
  const categoriesList = await db.models.Category.find({}, { id: 1, name: 1, _id: 0 }).lean<Record<string, any>[]>();
  const catNamesMap = new Map(categoriesList.map(c => [String(c.id), String(c.name)]));

  const windowInfo = resolvePeriodWindow(filters);
  const today = getTodayIstDateKey();
  // Pull up to 3 years for weekly/monthly/yearly trend charts
  const multiYearStart = `${Number(today.slice(0, 4)) - 2}-01-01`;
  const effectiveStart = windowInfo.from < multiYearStart ? windowInfo.from : multiYearStart;
  const effectiveEnd = today > windowInfo.to ? today : windowInfo.to;

  const { lineItems } = await fetchActiveSalesItemsInRange(db, effectiveStart, effectiveEnd);
  const allProdItems = lineItems.filter(it => it.productId === productId);
  const windowProdItems = allProdItems.filter(
    it =>
      it.istDate >= windowInfo.from &&
      it.istDate <= windowInfo.to &&
      matchesItemFilters(it, { ...filters, productId })
  );

  let unitsSold = 0;
  let totalWeightGrams = 0;
  let totalVolumeMl = 0;
  let totalPieces = 0;
  let revenue = 0;
  let cogs = 0;
  let costMissing = false;
  const orderIds = new Set<string>();

  const varMap = new Map<
    string,
    {
      variant: string;
      isCustomGram: boolean;
      unitsSold: number;
      totalWeightGrams: number;
      totalVolumeMl: number;
      totalPieces: number;
      revenue: number;
      cogs: number;
      grossProfit: number;
      orders: Set<string>;
    }
  >();

  const cityMap = new Map<string, { city: string; state: string; units: number; revenue: number; orders: Set<string> }>();
  const stateMap = new Map<string, { state: string; units: number; revenue: number; orders: Set<string> }>();

  let suratUnits = 0;
  let suratRevenue = 0;
  const suratOrders = new Set<string>();
  let nonSuratUnits = 0;
  let nonSuratRevenue = 0;
  const nonSuratOrders = new Set<string>();

  for (const it of windowProdItems) {
    unitsSold += it.unitsSold;
    totalWeightGrams += it.weightGrams;
    totalVolumeMl += it.volumeMl;
    totalPieces += it.piecesCount;
    revenue += it.revenue;
    cogs += it.cogs;
    costMissing = costMissing || it.costMissing;
    orderIds.add(it.orderId);

    const v = varMap.get(it.variantLabel) || {
      variant: it.variantLabel,
      isCustomGram: it.isCustomGram,
      unitsSold: 0,
      totalWeightGrams: 0,
      totalVolumeMl: 0,
      totalPieces: 0,
      revenue: 0,
      cogs: 0,
      grossProfit: 0,
      orders: new Set<string>(),
    };
    v.unitsSold += it.unitsSold;
    v.totalWeightGrams += it.weightGrams;
    v.totalVolumeMl += it.volumeMl;
    v.totalPieces += it.piecesCount;
    v.revenue += it.revenue;
    v.cogs += it.cogs;
    v.grossProfit += it.grossProfit;
    v.orders.add(it.orderId);
    varMap.set(it.variantLabel, v);

    const cKey = `${it.city}::${it.state}`;
    const cEntry = cityMap.get(cKey) || { city: it.city, state: it.state, units: 0, revenue: 0, orders: new Set<string>() };
    cEntry.units += it.unitsSold;
    cEntry.revenue += it.revenue;
    cEntry.orders.add(it.orderId);
    cityMap.set(cKey, cEntry);

    const sEntry = stateMap.get(it.state) || { state: it.state, units: 0, revenue: 0, orders: new Set<string>() };
    sEntry.units += it.unitsSold;
    sEntry.revenue += it.revenue;
    sEntry.orders.add(it.orderId);
    stateMap.set(it.state, sEntry);

    if (it.fulfillmentSource.toUpperCase() === 'NON_SURAT') {
      nonSuratUnits += it.unitsSold;
      nonSuratRevenue += it.revenue;
      nonSuratOrders.add(it.orderId);
    } else {
      suratUnits += it.unitsSold;
      suratRevenue += it.revenue;
      suratOrders.add(it.orderId);
    }
  }

  // Weekly / Monthly / Yearly time-series from allProdItems
  const weeklyMap = new Map<string, { label: string; units: number; revenue: number }>();
  const monthlyMap = new Map<string, { label: string; units: number; revenue: number }>();
  const yearlyMap = new Map<string, { label: string; units: number; revenue: number }>();

  for (const it of allProdItems) {
    const d = new Date(`${it.istDate}T00:00:00Z`);
    const isoDay = (d.getUTCDay() + 6) % 7;
    const weekStart = addDaysToDateKey(it.istDate, -isoDay);
    const wk = weeklyMap.get(weekStart) || { label: weekStart, units: 0, revenue: 0 };
    wk.units += it.unitsSold;
    wk.revenue += it.revenue;
    weeklyMap.set(weekStart, wk);

    const moKey = it.istDate.slice(0, 7);
    const mo = monthlyMap.get(moKey) || { label: moKey, units: 0, revenue: 0 };
    mo.units += it.unitsSold;
    mo.revenue += it.revenue;
    monthlyMap.set(moKey, mo);

    const yrKey = it.istDate.slice(0, 4);
    const yr = yearlyMap.get(yrKey) || { label: yrKey, units: 0, revenue: 0 };
    yr.units += it.unitsSold;
    yr.revenue += it.revenue;
    yearlyMap.set(yrKey, yr);
  }

  const page = Math.max(1, Number(filters.page || 1));
  const limit = Math.max(1, Number(filters.limit || 15));
  const customerPurchasesAll = windowProdItems.map(it => ({
    orderNumber: it.orderNumber,
    customerName: it.customerName,
    purchaseDate: it.createdAt,
    variant: it.variantLabel,
    quantity: it.unitsSold,
    totalWeightDisplay: it.displayWeight,
    purchaseAmount: Math.round(it.revenue),
    city: it.city,
    state: it.state,
    fulfillmentSource: it.fulfillmentSource,
  }));

  const catName =
    (productDoc.categoryId && catNamesMap.get(String(productDoc.categoryId))) ||
    String(productDoc.category || 'Dry Fruits');

  return {
    timezone: BUSINESS_TIMEZONE,
    window: windowInfo,
    product: {
      id: String(productDoc.id),
      name: String(productDoc.name),
      image: String(productDoc.image || ''),
      category: catName,
      status: String(productDoc.status || 'published'),
      unit: String(productDoc.unit || 'kg'),
      availableVariants: variantsList.map(v => ({
        id: String(v.id),
        weightLabel: String(v.weightLabel),
        sellingPrice: Number(v.sellingPrice || 0),
        stock: Number(v.stock || 0),
        active: Boolean(v.active),
      })),
    },
    salesPerformance: {
      unitsSold: Number(unitsSold.toFixed(2)),
      totalWeightDisplay: formatMeasureDisplay(totalWeightGrams, totalVolumeMl, totalPieces),
      totalWeightGrams: Number(totalWeightGrams.toFixed(2)),
      revenue: Math.round(revenue),
      cogs: Math.round(cogs),
      grossProfit: Math.round(revenue - cogs),
      costMissing,
      avgSellingPrice: unitsSold > 0 ? Math.round(revenue / unitsSold) : 0,
      ordersCount: orderIds.size,
    },
    variantsBreakdown: Array.from(varMap.values())
      .map(v => ({
        variant: v.variant,
        isCustomGram: v.isCustomGram,
        unitsSold: Number(v.unitsSold.toFixed(2)),
        totalWeightDisplay: formatMeasureDisplay(v.totalWeightGrams, v.totalVolumeMl, v.totalPieces),
        revenue: Math.round(v.revenue),
        cogs: Math.round(v.cogs),
        grossProfit: Math.round(v.grossProfit),
        ordersCount: v.orders.size,
      }))
      .sort((a, b) => b.unitsSold - a.unitsSold),
    timeSeries: {
      weekly: Array.from(weeklyMap.values()).sort((a, b) => a.label.localeCompare(b.label)).slice(-12),
      monthly: Array.from(monthlyMap.values()).sort((a, b) => a.label.localeCompare(b.label)).slice(-12),
      yearly: Array.from(yearlyMap.values()).sort((a, b) => a.label.localeCompare(b.label)),
    },
    geography: {
      topCities: Array.from(cityMap.values())
        .map(c => ({ city: c.city, state: c.state, units: Number(c.units.toFixed(2)), revenue: Math.round(c.revenue), orders: c.orders.size }))
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 10),
      topStates: Array.from(stateMap.values())
        .map(s => ({ state: s.state, units: Number(s.units.toFixed(2)), revenue: Math.round(s.revenue), orders: s.orders.size }))
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 10),
      suratVsNonSurat: {
        surat: { units: Number(suratUnits.toFixed(2)), revenue: Math.round(suratRevenue), orders: suratOrders.size },
        nonSurat: { units: Number(nonSuratUnits.toFixed(2)), revenue: Math.round(nonSuratRevenue), orders: nonSuratOrders.size },
      },
    },
    customerPurchases: {
      rows: customerPurchasesAll.slice((page - 1) * limit, (page - 1) * limit + limit),
      pagination: {
        page,
        limit,
        total: customerPurchasesAll.length,
        totalPages: Math.max(1, Math.ceil(customerPurchasesAll.length / limit)),
      },
    },
  };
}

export async function compareProductsPerformance(
  db: MongoDatabase,
  productIds: string[],
  filters: ProductPerformanceFilterInput
) {
  const uniqueIds = Array.from(new Set(productIds.filter(Boolean))).slice(0, 4);
  const windowInfo = resolvePeriodWindow(filters);

  // Pull both selected window + 1-year lookback so weekly/monthly/yearly growth are consistent
  const today = getTodayIstDateKey();
  const wkBounds = resolvePeriodWindow({ period: 'weekly' });
  const moBounds = resolvePeriodWindow({ period: 'monthly' });
  const yrBounds = resolvePeriodWindow({ period: 'yearly' });

  const minDate = [windowInfo.from, wkBounds.prevFrom, moBounds.prevFrom, yrBounds.prevFrom].sort()[0];
  const maxDate = [windowInfo.to, today].sort().reverse()[0];

  const { lineItems, prodMap } = await fetchActiveSalesItemsInRange(db, minDate, maxDate);

  const calcGrowth = (items: HydratedSaleItem[], curF: string, curT: string, prevF: string, prevT: string): number | null => {
    const curRev = items.filter(i => i.istDate >= curF && i.istDate <= curT).reduce((s, i) => s + i.revenue, 0);
    const prevRev = items.filter(i => i.istDate >= prevF && i.istDate <= prevT).reduce((s, i) => s + i.revenue, 0);
    if (prevRev <= 0) return null;
    return Math.round(((curRev - prevRev) / prevRev) * 1000) / 10;
  };

  const comparisons = uniqueIds.map(pid => {
    const allForProd = lineItems.filter(it => it.productId === pid && matchesItemFilters(it, { ...filters, productId: pid }));
    const periodItems = allForProd.filter(it => it.istDate >= windowInfo.from && it.istDate <= windowInfo.to);
    const prod = prodMap.get(pid);

    let unitsSold = 0;
    let totalWeightGrams = 0;
    let totalVolumeMl = 0;
    let totalPieces = 0;
    let revenue = 0;
    let grossProfit = 0;
    const varUnits = new Map<string, number>();
    const regRev = new Map<string, number>();

    for (const it of periodItems) {
      unitsSold += it.unitsSold;
      totalWeightGrams += it.weightGrams;
      totalVolumeMl += it.volumeMl;
      totalPieces += it.piecesCount;
      revenue += it.revenue;
      grossProfit += it.grossProfit;
      varUnits.set(it.variantLabel, (varUnits.get(it.variantLabel) || 0) + it.unitsSold);
      regRev.set(it.regionLabel, (regRev.get(it.regionLabel) || 0) + it.revenue);
    }

    const topVar = Array.from(varUnits.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '—';
    const topReg = Array.from(regRev.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '—';

    return {
      productId: pid,
      productName: String(prod?.name || periodItems[0]?.productName || pid),
      productImage: String(prod?.image || ''),
      unitsSold: Number(unitsSold.toFixed(2)),
      totalWeightGrams: Number(totalWeightGrams.toFixed(2)),
      totalWeightDisplay: formatMeasureDisplay(totalWeightGrams, totalVolumeMl, totalPieces),
      revenue: Math.round(revenue),
      grossProfit: Math.round(grossProfit),
      mostPopularVariant: topVar,
      bestSellingRegion: topReg,
      weeklyGrowthPct: calcGrowth(allForProd, wkBounds.from, wkBounds.to, wkBounds.prevFrom, wkBounds.prevTo),
      monthlyGrowthPct: calcGrowth(allForProd, moBounds.from, moBounds.to, moBounds.prevFrom, moBounds.prevTo),
      yearlyGrowthPct: calcGrowth(allForProd, yrBounds.from, yrBounds.to, yrBounds.prevFrom, yrBounds.prevTo),
    };
  });

  return {
    timezone: BUSINESS_TIMEZONE,
    window: windowInfo,
    products: comparisons,
  };
}

export async function buildProductPerformanceExport(
  db: MongoDatabase,
  scope: 'weekly' | 'monthly' | 'yearly' | 'variants' | 'regions' | 'product_detail',
  filters: ProductPerformanceFilterInput
): Promise<{ report: ReportTableData; csvString: string; filenameBase: string }> {
  if (scope === 'product_detail' && filters.productId && filters.productId !== 'all') {
    const detail = await getIndividualProductPerformance(db, filters.productId, {
      ...filters,
      limit: 500,
    });
    if (detail) {
      const report: ReportTableData = {
        title: `Product Performance Report — ${detail.product.name}`,
        subtitle: `Period: ${detail.window.label} · Generated ${getTodayIstDateKey()} (${BUSINESS_TIMEZONE})`,
        columns: [
          { header: 'Variant', key: 'variant', width: 16 },
          { header: 'Packets Sold', key: 'unitsSold', width: 14 },
          { header: 'Total Weight', key: 'totalWeightDisplay', width: 16 },
          { header: 'Orders', key: 'ordersCount', width: 10 },
          { header: 'Revenue (INR)', key: 'revenue', width: 16 },
          { header: 'Gross Profit (INR)', key: 'grossProfit', width: 16 },
        ],
        rows: detail.variantsBreakdown.map(v => ({
          variant: v.variant,
          unitsSold: v.unitsSold,
          totalWeightDisplay: v.totalWeightDisplay,
          ordersCount: v.ordersCount,
          revenue: v.revenue,
          grossProfit: detail.salesPerformance.costMissing ? 'Incomplete' : v.grossProfit,
        })),
        summary: [
          { label: 'Total Units Sold', value: detail.salesPerformance.unitsSold },
          { label: 'Total Weight Sold', value: detail.salesPerformance.totalWeightDisplay },
          { label: 'Total Revenue', value: `INR ${detail.salesPerformance.revenue}` },
          { label: 'Gross Profit', value: `INR ${detail.salesPerformance.grossProfit}` },
        ],
      };
      return {
        report,
        csvString: buildCsv(report),
        filenameBase: `seth-and-sons-product-${detail.product.id}-${detail.window.from}`,
      };
    }
  }

  const effectiveFilters: ProductPerformanceFilterInput = {
    ...filters,
    limit: 0,
    ...(scope === 'weekly' || scope === 'monthly' || scope === 'yearly' ? { period: scope } : {}),
  };
  const data = await getProductPerformanceReport(db, effectiveFilters);

  if (scope === 'variants') {
    const report: ReportTableData = {
      title: `Product Weight & Variant Sales Analysis (${data.window.label})`,
      subtitle: `Generated ${getTodayIstDateKey()} (${BUSINESS_TIMEZONE})`,
      columns: [
        { header: 'Product', key: 'productName', width: 28 },
        { header: 'Weight / Variant', key: 'variant', width: 18 },
        { header: 'Units Sold', key: 'unitsSold', width: 12 },
        { header: 'Total Weight', key: 'totalWeightDisplay', width: 16 },
        { header: 'Orders', key: 'ordersCount', width: 10 },
        { header: 'Revenue (INR)', key: 'revenue', width: 16 },
      ],
      rows: data.productVariantRows.map(r => ({
        productName: r.productName,
        variant: r.variant,
        unitsSold: r.unitsSold,
        totalWeightDisplay: r.totalWeightDisplay,
        ordersCount: r.ordersCount,
        revenue: r.revenue,
      })),
    };
    return {
      report,
      csvString: buildCsv(report),
      filenameBase: `seth-and-sons-variant-analysis-${data.window.from}`,
    };
  }

  if (scope === 'regions') {
    const report: ReportTableData = {
      title: `Region-Wise Product Performance (${data.window.label})`,
      subtitle: `Generated ${getTodayIstDateKey()} (${BUSINESS_TIMEZONE})`,
      columns: [
        { header: 'Region', key: 'region', width: 20 },
        { header: 'City', key: 'city', width: 16 },
        { header: 'Source', key: 'fulfillmentSource', width: 12 },
        { header: 'Product', key: 'productName', width: 26 },
        { header: 'Variant', key: 'variant', width: 14 },
        { header: 'Units', key: 'unitsSold', width: 10 },
        { header: 'Weight', key: 'totalWeightDisplay', width: 14 },
        { header: 'Revenue (INR)', key: 'revenue', width: 16 },
      ],
      rows: data.regionProductRows.map(r => ({
        region: r.region,
        city: r.city,
        fulfillmentSource: r.fulfillmentSource,
        productName: r.productName,
        variant: r.variant,
        unitsSold: r.unitsSold,
        totalWeightDisplay: r.totalWeightDisplay,
        revenue: r.revenue,
      })),
    };
    return {
      report,
      csvString: buildCsv(report),
      filenameBase: `seth-and-sons-region-products-${data.window.from}`,
    };
  }

  // Weekly / Monthly / Yearly product summary report
  const periodLabel = scope.charAt(0).toUpperCase() + scope.slice(1);
  const report: ReportTableData = {
    title: `${periodLabel} Product Performance Report (${data.window.label})`,
    subtitle: `Generated ${getTodayIstDateKey()} (${BUSINESS_TIMEZONE})`,
    columns: [
      { header: 'Product', key: 'productName', width: 28 },
      { header: 'Category', key: 'category', width: 18 },
      { header: 'Top Variant', key: 'mostPopularVariant', width: 14 },
      { header: 'Units Sold', key: 'unitsSold', width: 12 },
      { header: 'Total Weight', key: 'totalWeightDisplay', width: 14 },
      { header: 'Orders', key: 'ordersCount', width: 10 },
      { header: 'Revenue (INR)', key: 'revenue', width: 16 },
      { header: 'Gross Profit (INR)', key: 'grossProfit', width: 16 },
    ],
    rows: data.highestRevenueProducts.map(p => ({
      productName: p.productName,
      category: p.category,
      mostPopularVariant: p.mostPopularVariant,
      unitsSold: p.unitsSold,
      totalWeightDisplay: p.totalWeightDisplay,
      ordersCount: p.ordersCount,
      revenue: p.revenue,
      grossProfit: p.costMissing ? 'Incomplete' : p.grossProfit,
    })),
    summary: [
      { label: 'Total Products Sold', value: data.overview.totalProductsSold },
      { label: 'Total Units Sold', value: data.overview.totalUnitsSold },
      { label: 'Total Revenue', value: `INR ${data.overview.totalProductRevenue}` },
    ],
  };

  return {
    report,
    csvString: buildCsv(report),
    filenameBase: `seth-and-sons-${scope}-product-performance-${data.window.from}`,
  };
}

function buildCsv(report: ReportTableData): string {
  const lines = [
    report.columns.map(c => sanitizeCsvCell(c.header)).join(','),
    ...report.rows.map(r => report.columns.map(c => sanitizeCsvCell(r[c.key] ?? '')).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}
