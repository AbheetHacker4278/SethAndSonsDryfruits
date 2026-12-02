import { z } from 'zod';
import { isSuratCity } from '../../shared/catalogSeed.ts';
import type { MongoDatabase } from '../db/mongo.ts';

export const ADMIN_ORDER_DATE_PRESETS = [
  'all',
  'today',
  'yesterday',
  'last_7',
  'last_30',
  'this_month',
  'prev_month',
  'custom',
] as const;

export const ADMIN_ORDER_SORTS = [
  'newest',
  'oldest',
  'amount_desc',
  'amount_asc',
  'updated',
  'pending_first',
] as const;

export const ADMIN_ORDER_LOCATION_TYPES = [
  'all',
  'surat',
  'gujarat_other',
  'other_states',
] as const;

export const ADMIN_ORDER_CUSTOMER_TYPES = ['all', 'existing', 'first_time'] as const;

export type AdminOrderDatePreset = (typeof ADMIN_ORDER_DATE_PRESETS)[number];
export type AdminOrderSort = (typeof ADMIN_ORDER_SORTS)[number];

export const adminOrdersQuerySchema = z.object({
  fulfillmentSource: z
    .string()
    .trim()
    .optional()
    .transform(v => {
      const upper = String(v || '').toUpperCase();
      return upper === 'SURAT' || upper === 'NON_SURAT' ? upper : 'all';
    }),
  status: z.string().trim().optional().default('all'),
  paymentStatus: z.string().trim().optional().default('all'),
  datePreset: z
    .string()
    .trim()
    .optional()
    .transform(v =>
      (ADMIN_ORDER_DATE_PRESETS as readonly string[]).includes(String(v || ''))
        ? (v as AdminOrderDatePreset)
        : 'all'
    ),
  dateFrom: z.string().trim().optional().default(''),
  dateTo: z.string().trim().optional().default(''),
  courier: z.string().trim().optional().default('all'),
  locationType: z
    .string()
    .trim()
    .optional()
    .transform(v =>
      (ADMIN_ORDER_LOCATION_TYPES as readonly string[]).includes(String(v || ''))
        ? (v as (typeof ADMIN_ORDER_LOCATION_TYPES)[number])
        : 'all'
    ),
  locationQuery: z.string().trim().max(120).optional().default(''),
  customerType: z
    .string()
    .trim()
    .optional()
    .transform(v =>
      (ADMIN_ORDER_CUSTOMER_TYPES as readonly string[]).includes(String(v || ''))
        ? (v as (typeof ADMIN_ORDER_CUSTOMER_TYPES)[number])
        : 'all'
    ),
  q: z.string().trim().max(120).optional().default(''),
  sortBy: z
    .string()
    .trim()
    .optional()
    .transform(v =>
      (ADMIN_ORDER_SORTS as readonly string[]).includes(String(v || ''))
        ? (v as AdminOrderSort)
        : 'newest'
    ),
  page: z.coerce.number().int().min(1).optional().default(1),
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

export type ParsedAdminOrdersQuery = z.infer<typeof adminOrdersQuerySchema>;

function parseJsonSafe(raw: unknown): Record<string, any> {
  if (!raw) return {};
  if (typeof raw === 'object') return raw as Record<string, any>;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  return {};
}

export function resolveDateBounds(
  preset: AdminOrderDatePreset,
  dateFromRaw: string,
  dateToRaw: string,
  nowDate = new Date()
): {
  currentFrom: string | null;
  currentTo: string | null;
  prevFrom: string | null;
  prevTo: string | null;
} {
  const startOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
  const endOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);

  const todayStart = startOfDay(nowDate);
  const todayEnd = endOfDay(nowDate);

  if (preset === 'today') {
    const yStart = new Date(todayStart.getTime() - 86400_000);
    const yEnd = new Date(todayStart.getTime() - 1);
    return {
      currentFrom: todayStart.toISOString(),
      currentTo: todayEnd.toISOString(),
      prevFrom: yStart.toISOString(),
      prevTo: yEnd.toISOString(),
    };
  }

  if (preset === 'yesterday') {
    const yStart = new Date(todayStart.getTime() - 86400_000);
    const yEnd = new Date(todayStart.getTime() - 1);
    const prevStart = new Date(yStart.getTime() - 86400_000);
    const prevEnd = new Date(yStart.getTime() - 1);
    return {
      currentFrom: yStart.toISOString(),
      currentTo: yEnd.toISOString(),
      prevFrom: prevStart.toISOString(),
      prevTo: prevEnd.toISOString(),
    };
  }

  if (preset === 'last_7') {
    const currStart = new Date(todayStart.getTime() - 6 * 86400_000);
    const prevStart = new Date(currStart.getTime() - 7 * 86400_000);
    const prevEnd = new Date(currStart.getTime() - 1);
    return {
      currentFrom: currStart.toISOString(),
      currentTo: todayEnd.toISOString(),
      prevFrom: prevStart.toISOString(),
      prevTo: prevEnd.toISOString(),
    };
  }

  if (preset === 'last_30') {
    const currStart = new Date(todayStart.getTime() - 29 * 86400_000);
    const prevStart = new Date(currStart.getTime() - 30 * 86400_000);
    const prevEnd = new Date(currStart.getTime() - 1);
    return {
      currentFrom: currStart.toISOString(),
      currentTo: todayEnd.toISOString(),
      prevFrom: prevStart.toISOString(),
      prevTo: prevEnd.toISOString(),
    };
  }

  if (preset === 'this_month') {
    const currStart = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1, 0, 0, 0, 0);
    const prevMonthStart = new Date(nowDate.getFullYear(), nowDate.getMonth() - 1, 1, 0, 0, 0, 0);
    const prevMonthEnd = new Date(currStart.getTime() - 1);
    return {
      currentFrom: currStart.toISOString(),
      currentTo: todayEnd.toISOString(),
      prevFrom: prevMonthStart.toISOString(),
      prevTo: prevMonthEnd.toISOString(),
    };
  }

  if (preset === 'prev_month') {
    const currStart = new Date(nowDate.getFullYear(), nowDate.getMonth() - 1, 1, 0, 0, 0, 0);
    const currEnd = new Date(nowDate.getFullYear(), nowDate.getMonth(), 0, 23, 59, 59, 999);
    const twoMonthsAgoStart = new Date(nowDate.getFullYear(), nowDate.getMonth() - 2, 1, 0, 0, 0, 0);
    const twoMonthsAgoEnd = new Date(currStart.getTime() - 1);
    return {
      currentFrom: currStart.toISOString(),
      currentTo: currEnd.toISOString(),
      prevFrom: twoMonthsAgoStart.toISOString(),
      prevTo: twoMonthsAgoEnd.toISOString(),
    };
  }

  if (preset === 'custom' && (dateFromRaw || dateToRaw)) {
    const fromMs = dateFromRaw ? Date.parse(`${dateFromRaw.slice(0, 10)}T00:00:00.000Z`) : NaN;
    const toMs = dateToRaw ? Date.parse(`${dateToRaw.slice(0, 10)}T23:59:59.999Z`) : NaN;
    const currentFrom = !Number.isNaN(fromMs) ? new Date(fromMs).toISOString() : null;
    const currentTo = !Number.isNaN(toMs) ? new Date(toMs).toISOString() : null;
    if (!Number.isNaN(fromMs) && !Number.isNaN(toMs) && toMs >= fromMs) {
      const spanMs = Math.max(86400_000, toMs - fromMs + 1);
      return {
        currentFrom,
        currentTo,
        prevFrom: new Date(fromMs - spanMs).toISOString(),
        prevTo: new Date(fromMs - 1).toISOString(),
      };
    }
    return { currentFrom, currentTo, prevFrom: null, prevTo: null };
  }

  return { currentFrom: null, currentTo: null, prevFrom: null, prevTo: null };
}

function resolveStatusMatchValues(statusFilter: string): string[] | null {
  const s = String(statusFilter || 'all').trim().toLowerCase();
  if (!s || s === 'all') return null;
  if (s === 'placed' || s === 'pending') return ['placed', 'pending'];
  if (s === 'dispatched' || s === 'shipped') return ['dispatched', 'shipped'];
  return [s];
}

function getEffectiveOrderRevenue(row: Record<string, any>): number {
  const st = String(row.status || '').toLowerCase();
  if (st === 'cancelled' || st === 'returned') return 0;
  return Math.max(0, Number(row.totalAmount || 0) - Number(row.refundAmount || 0));
}

function isOrderPendingAction(status: string): boolean {
  return ['placed', 'pending', 'confirmed', 'processing', 'packed'].includes(
    String(status || '').toLowerCase()
  );
}

function classifyLocationMatch(
  addrObj: Record<string, any>,
  shippingCityRaw: string,
  locationType: (typeof ADMIN_ORDER_LOCATION_TYPES)[number],
  locationQuery: string
): boolean {
  const city = String(addrObj.city || shippingCityRaw || '').trim();
  const state = String(addrObj.state || '').trim();
  const pincode = String(addrObj.pincode || '').trim();

  if (locationType !== 'all') {
    const surat = isSuratCity(city);
    if (locationType === 'surat' && !surat) return false;
    if (locationType === 'gujarat_other') {
      if (surat || state.toLowerCase() !== 'gujarat') return false;
    }
    if (locationType === 'other_states') {
      if (surat || state.toLowerCase() === 'gujarat') return false;
    }
  }

  if (locationQuery) {
    const q = locationQuery.toLowerCase();
    const hay = `${city} ${state} ${pincode} ${addrObj.deliveryAddress || ''}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }

  return true;
}

const KNOWN_COURIERS_LOWER = new Set([
  'delhivery',
  'blue dart',
  'dtdc',
  'india post',
  'xpressbees',
  'ekart',
]);

function matchesCourierFilter(shipment: Record<string, any> | null, courierFilter: string): boolean {
  if (!courierFilter || courierFilter === 'all') return true;
  if (courierFilter === 'unassigned') return !shipment?.courierPartner;
  if (!shipment?.courierPartner) return false;
  const partner = String(shipment.courierPartner).trim().toLowerCase();
  const target = courierFilter.trim().toLowerCase();
  if (target === 'other') {
    return !KNOWN_COURIERS_LOWER.has(partner);
  }
  return partner === target;
}

function computeOrderAnalyticsSummary(rows: Array<Record<string, any>>) {
  let deliveredOrders = 0;
  let pendingOrders = 0;
  let totalRevenue = 0;
  let paidCount = 0;
  let pendingPaymentCount = 0;
  let failedOrCancelledCount = 0;
  let suratCount = 0;
  let nonSuratCount = 0;
  let suratRevenue = 0;
  let nonSuratRevenue = 0;

  for (const r of rows) {
    const st = String(r.status || '').toLowerCase();
    const pst = String(r.paymentStatus || '').toLowerCase();
    const isNonSurat = String(r.fulfillmentSource || 'SURAT').toUpperCase() === 'NON_SURAT';
    const rev = getEffectiveOrderRevenue(r);

    if (st === 'delivered') deliveredOrders += 1;
    if (isOrderPendingAction(st)) pendingOrders += 1;
    totalRevenue += rev;

    if (pst === 'paid') paidCount += 1;
    else if (pst === 'pending' || pst === 'cod') pendingPaymentCount += 1;

    if (pst === 'failed' || st === 'cancelled') {
      failedOrCancelledCount += 1;
    }

    if (isNonSurat) {
      nonSuratCount += 1;
      nonSuratRevenue += rev;
    } else {
      suratCount += 1;
      suratRevenue += rev;
    }
  }

  return {
    totalOrders: rows.length,
    deliveredOrders,
    pendingOrders,
    totalRevenue: Math.round(totalRevenue),
    paidCount,
    pendingPaymentCount,
    failedOrCancelledCount,
    breakdown: {
      surat: { count: suratCount, revenue: Math.round(suratRevenue) },
      nonSurat: { count: nonSuratCount, revenue: Math.round(nonSuratRevenue) },
    },
  };
}

function buildDailySparklines(rows: Array<Record<string, any>>, nowDate = new Date()) {
  const buckets = new Map<
    string,
    { total: number; delivered: number; pending: number; revenue: number }
  >();
  const dayKeys: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    dayKeys.push(key);
    buckets.set(key, { total: 0, delivered: 0, pending: 0, revenue: 0 });
  }

  for (const r of rows) {
    const dayKey = String(r.createdAt || '').slice(0, 10);
    const b = buckets.get(dayKey);
    if (!b) continue;
    b.total += 1;
    if (String(r.status || '').toLowerCase() === 'delivered') b.delivered += 1;
    if (isOrderPendingAction(String(r.status || ''))) b.pending += 1;
    b.revenue += getEffectiveOrderRevenue(r);
  }

  return {
    total: dayKeys.map(k => buckets.get(k)!.total),
    delivered: dayKeys.map(k => buckets.get(k)!.delivered),
    pending: dayKeys.map(k => buckets.get(k)!.pending),
    revenue: dayKeys.map(k => Math.round(buckets.get(k)!.revenue)),
  };
}

function computePctChange(curr: number, prev: number): number | null {
  if (prev <= 0) return null;
  return Math.round(((curr - prev) / prev) * 1000) / 10;
}

export async function queryAdminOrders(
  db: MongoDatabase,
  parsed: ParsedAdminOrdersQuery
) {
  const mongoFilter: Record<string, unknown> = {};
  const allowedStatuses = resolveStatusMatchValues(parsed.status);
  if (allowedStatuses) {
    mongoFilter.status = allowedStatuses.length === 1 ? allowedStatuses[0] : { $in: allowedStatuses };
  }

  if (parsed.paymentStatus && parsed.paymentStatus !== 'all') {
    mongoFilter.paymentStatus = parsed.paymentStatus.toLowerCase();
  }

  if (parsed.fulfillmentSource === 'SURAT' || parsed.fulfillmentSource === 'NON_SURAT') {
    mongoFilter.fulfillmentSource = parsed.fulfillmentSource;
  }

  const dateBounds = resolveDateBounds(parsed.datePreset, parsed.dateFrom, parsed.dateTo);
  if (dateBounds.currentFrom || dateBounds.currentTo) {
    const range: Record<string, string> = {};
    if (dateBounds.currentFrom) range.$gte = dateBounds.currentFrom;
    if (dateBounds.currentTo) range.$lte = dateBounds.currentTo;
    mongoFilter.createdAt = range;
  }

  // Build analytics baseline filter (only date & source constraints, reflecting tab + date window accurately)
  const analyticsFilter: Record<string, unknown> = {};
  if (parsed.fulfillmentSource === 'SURAT' || parsed.fulfillmentSource === 'NON_SURAT') {
    analyticsFilter.fulfillmentSource = parsed.fulfillmentSource;
  }
  if (mongoFilter.createdAt) {
    analyticsFilter.createdAt = mongoFilter.createdAt;
  }

  // Previous-period filter for reliable % trend calculation when date range is active
  const prevPeriodFilter: Record<string, unknown> | null =
    dateBounds.prevFrom && dateBounds.prevTo
      ? {
          ...(parsed.fulfillmentSource === 'SURAT' || parsed.fulfillmentSource === 'NON_SURAT'
            ? { fulfillmentSource: parsed.fulfillmentSource }
            : {}),
          createdAt: { $gte: dateBounds.prevFrom, $lte: dateBounds.prevTo },
        }
      : null;

  const [
    candidateRows,
    analyticsRows,
    prevAnalyticsRows,
    allTabRows,
    customerOrderCountsAgg,
    pendingNonSuratRequestsCount,
  ] = await Promise.all([
    db.models.Order.find(mongoFilter, { _id: 0 }).sort({ createdAt: -1 }).lean<Record<string, any>[]>(),
    db.models.Order.find(analyticsFilter, {
      status: 1,
      paymentStatus: 1,
      fulfillmentSource: 1,
      totalAmount: 1,
      refundAmount: 1,
      createdAt: 1,
      _id: 0,
    }).lean(),
    prevPeriodFilter
      ? db.models.Order.find(prevPeriodFilter, {
          status: 1,
          paymentStatus: 1,
          fulfillmentSource: 1,
          totalAmount: 1,
          refundAmount: 1,
          createdAt: 1,
          _id: 0,
        }).lean()
      : Promise.resolve([]),
    db.models.Order.find(
      dateBounds.currentFrom || dateBounds.currentTo
        ? {
            createdAt: {
              ...(dateBounds.currentFrom ? { $gte: dateBounds.currentFrom } : {}),
              ...(dateBounds.currentTo ? { $lte: dateBounds.currentTo } : {}),
            },
          }
        : {},
      { fulfillmentSource: 1, _id: 0 }
    ).lean(),
    db.models.Order.aggregate([
      { $match: { status: { $ne: 'cancelled' } } },
      { $group: { _id: '$customerId', count: { $sum: 1 } } },
    ]),
    db.models.NonSuratOrderRequest.countDocuments({
      status: { $nin: ['CONVERTED_TO_ORDER', 'REJECTED', 'CANCELLED', 'EXPIRED'] },
    }),
  ]);

  const customerOrderCountMap = new Map<string, number>(
    customerOrderCountsAgg.map(entry => [String(entry._id), Number(entry.count || 0)])
  );

  // Batch fetch items, shipments, status history & email logs cleanly (4 queries instead of 4*N)
  const orderIds = candidateRows.map(r => String(r.id));
  const [allItems, allShipments, allHistories, allEmailLogs] = orderIds.length
    ? await Promise.all([
        db.models.OrderItem.find({ orderId: { $in: orderIds } }, { _id: 0 }).lean(),
        db.models.OrderShipment.find({ orderId: { $in: orderIds } }, { _id: 0 }).lean(),
        db.models.OrderStatusHistory.find({ orderId: { $in: orderIds } }, { _id: 0 })
          .sort({ timestamp: 1 })
          .lean(),
        db.models.EmailLog.find(
          { relatedOrderId: { $in: orderIds } },
          {
            id: 1,
            relatedOrderId: 1,
            emailType: 1,
            recipient: 1,
            status: 1,
            providerMessageId: 1,
            previewUrl: 1,
            errorMessage: 1,
            sentAt: 1,
            createdAt: 1,
            _id: 0,
          }
        )
          .sort({ createdAt: -1 })
          .lean(),
      ])
    : [[], [], [], []];

  const itemsByOrder = new Map<string, any[]>();
  for (const it of allItems) {
    const oid = String(it.orderId);
    if (!itemsByOrder.has(oid)) itemsByOrder.set(oid, []);
    itemsByOrder.get(oid)!.push(it);
  }
  const shipmentByOrder = new Map<string, any>(
    allShipments.map(s => [String(s.orderId), s])
  );
  const historyByOrder = new Map<string, any[]>();
  for (const h of allHistories) {
    const oid = String(h.orderId);
    if (!historyByOrder.has(oid)) historyByOrder.set(oid, []);
    historyByOrder.get(oid)!.push(h);
  }
  const logsByOrder = new Map<string, any[]>();
  for (const l of allEmailLogs) {
    const oid = String((l as any).relatedOrderId);
    if (!logsByOrder.has(oid)) logsByOrder.set(oid, []);
    logsByOrder.get(oid)!.push(l);
  }

  const hydratedAll: Record<string, any>[] = candidateRows.map((r: Record<string, any>) => {
    const oid = String(r.id);
    const deliveryAddressObj = parseJsonSafe(r.deliveryAddress);
    const customerObj = parseJsonSafe(r.customerSnapshot);
    const items = itemsByOrder.get(oid) || [];
    const shipment = shipmentByOrder.get(oid) || null;
    const statusHistory = historyByOrder.get(oid) || [];
    const emailLogs = logsByOrder.get(oid) || [];
    const orderCountForCust = customerOrderCountMap.get(String(r.customerId)) || 1;
    const customerType: 'existing' | 'first_time' =
      orderCountForCust >= 2 ? 'existing' : 'first_time';

    return {
      ...r,
      deliveryAddressObj,
      customerObj,
      items,
      shipment,
      statusHistory,
      emailLogs,
      customerType,
      customerTotalOrders: orderCountForCust,
    };
  });

  // Apply secondary & cross-collection filters (courier, location, customerType, search q)
  const searchNeedle = parsed.q.toLowerCase();
  const filtered = hydratedAll.filter(ord => {
    if (!matchesCourierFilter(ord.shipment, parsed.courier)) return false;
    if (
      !classifyLocationMatch(
        ord.deliveryAddressObj,
        String(ord.shippingCity || ''),
        parsed.locationType,
        parsed.locationQuery
      )
    ) {
      return false;
    }
    if (parsed.customerType !== 'all' && ord.customerType !== parsed.customerType) {
      return false;
    }
    if (searchNeedle) {
      const productText = ord.items.map((it: any) => it.productName || '').join(' ');
      const haystack = [
        ord.orderNumber,
        ord.customerObj?.name,
        ord.customerObj?.phone,
        ord.customerObj?.email,
        ord.deliveryAddressObj?.fullName,
        ord.deliveryAddressObj?.mobileNumber,
        ord.deliveryAddressObj?.city,
        ord.deliveryAddressObj?.state,
        ord.shipment?.trackingNumber,
        ord.shipment?.courierPartner,
        productText,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!haystack.includes(searchNeedle)) return false;
    }
    return true;
  });

  // Deterministic sorting
  const sorted = [...filtered].sort((a: any, b: any) => {
    switch (parsed.sortBy) {
      case 'oldest':
        return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
      case 'amount_desc':
        return Number(b.totalAmount || 0) - Number(a.totalAmount || 0);
      case 'amount_asc':
        return Number(a.totalAmount || 0) - Number(b.totalAmount || 0);
      case 'updated':
        return String(b.updatedAt || b.createdAt || '').localeCompare(
          String(a.updatedAt || a.createdAt || '')
        );
      case 'pending_first': {
        const aP = isOrderPendingAction(a.status) ? 0 : 1;
        const bP = isOrderPendingAction(b.status) ? 0 : 1;
        if (aP !== bP) return aP - bP;
        return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
      }
      case 'newest':
      default:
        return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    }
  });

  const total = sorted.length;
  const page = parsed.page || 1;
  const limit = parsed.limit || 0;
  const pagedOrders =
    limit > 0 ? sorted.slice((page - 1) * limit, (page - 1) * limit + limit) : sorted;

  // Analytics computed strictly from actual DB records matching tab + date window
  const currentSummary = computeOrderAnalyticsSummary(analyticsRows);
  const prevSummary = prevAnalyticsRows.length
    ? computeOrderAnalyticsSummary(prevAnalyticsRows)
    : null;

  const tabCounts = {
    all: allTabRows.length,
    surat: allTabRows.filter(
      r => String(r.fulfillmentSource || 'SURAT').toUpperCase() !== 'NON_SURAT'
    ).length,
    nonSurat: allTabRows.filter(
      r => String(r.fulfillmentSource || '').toUpperCase() === 'NON_SURAT'
    ).length,
  };

  return {
    orders: pagedOrders,
    allMatchingOrdersForExport: sorted,
    pagination: {
      page,
      limit: limit || total,
      total,
      totalPages: limit > 0 ? Math.max(1, Math.ceil(total / limit)) : 1,
    },
    analytics: {
      ...currentSummary,
      tabCounts,
      pendingNonSuratRequestsCount,
      trends: prevSummary
        ? {
            totalOrdersPct: computePctChange(currentSummary.totalOrders, prevSummary.totalOrders),
            deliveredPct: computePctChange(
              currentSummary.deliveredOrders,
              prevSummary.deliveredOrders
            ),
            pendingPct: computePctChange(currentSummary.pendingOrders, prevSummary.pendingOrders),
            revenuePct: computePctChange(currentSummary.totalRevenue, prevSummary.totalRevenue),
          }
        : {
            totalOrdersPct: null,
            deliveredPct: null,
            pendingPct: null,
            revenuePct: null,
          },
      sparklines: buildDailySparklines(analyticsRows),
    },
  };
}
