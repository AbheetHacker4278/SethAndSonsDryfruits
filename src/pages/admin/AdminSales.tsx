import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BarChart3,
  Download,
  Eye,
  Filter,
  IndianRupee,
  Percent,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import AdminLayout from '../../components/AdminLayout';
import { AdminPdfViewerModal } from '../../components/admin/AdminPdfViewerModal';
import { AdminCard, EmptyState, LoadingSkeleton, ToastBanner } from '../../components/admin/AdminUI';
import DailyPnlSection, { type DailyPnlMetrics } from '../../components/admin/sales/DailyPnlSection';
import DailyBreakdownsSection, {
  type DailyCustomerOrderRow,
  type DailyProductSaleRow,
  type DailyRegionalSaleRow,
} from '../../components/admin/sales/DailyBreakdownsSection';
import HistoricalPnlCalendarSection, {
  type CompareDatesPayload,
  type HistoricalPnlPayload,
} from '../../components/admin/sales/HistoricalPnlCalendarSection';
import { apiRequest, ApiError, toApiUrl } from '../../services/api';
import { formatINR } from '../../utils/priceCalculator';

type OverviewScopePreset = 'all_time' | 'this_month' | 'last_30' | 'last_7' | 'today' | 'custom';

interface SalesFiltersState {
  scope: 'all_time' | 'period';
  rangePreset: OverviewScopePreset;
  date: string;
  from: string;
  to: string;
  fulfillmentSource: string;
  paymentStatus: string;
  orderStatus: string;
  productId: string;
  category: string;
  customerQuery: string;
  city: string;
  state: string;
  region: string;
}

interface DailyPnlApiResponse {
  timezone: string;
  selectedDate: string;
  previousDate: string;
  nextDate: string;
  overviewRange: {
    scope?: 'all_time' | 'period';
    from: string;
    to: string;
    previousFrom: string;
    previousTo: string;
    revenueComparisonPct: number | null;
  };
  overallSummary: DailyPnlMetrics;
  overviewSummary: DailyPnlMetrics;
  previousPeriodSummary: DailyPnlMetrics;
  dailyPnl: DailyPnlMetrics;
  previousDayPnl: DailyPnlMetrics;
  dayExpenseItems: Array<{
    id: string;
    title: string;
    category: string;
    vendor: string;
    paymentMode: string;
    amount: number;
    expenseDate: string;
  }>;
  dayOrderLossItems?: Array<{
    orderId: string;
    orderNumber: string;
    customerName: string;
    amount: number;
    notes: string;
    createdAt: string;
  }>;
  productSales: DailyProductSaleRow[];
  customerOrders: DailyCustomerOrderRow[];
  regionalSales: DailyRegionalSaleRow[];
  filterOptions: {
    products: Array<{ id: string; name: string }>;
    categories: string[];
    cities: string[];
    states: string[];
    regions: string[];
  };
}

function getTodayIstDate(): string {
  const istMs = Date.now() + 330 * 60 * 1000;
  return new Date(istMs).toISOString().slice(0, 10);
}

function getMonthStartIstDate(today: string): string {
  return `${today.slice(0, 7)}-01`;
}

function shiftIstDate(dateKey: string, deltaDays: number): string {
  const ms = Date.parse(`${dateKey}T00:00:00.000Z`);
  return Number.isNaN(ms) ? dateKey : new Date(ms + deltaDays * 86_400_000).toISOString().slice(0, 10);
}

const EXP_COLORS = ['#183D32', '#245746', '#C8A96B', '#6B8F71', '#888B83', '#9E3D33'];

export default function AdminSales() {
  const todayIst = useMemo(() => getTodayIstDate(), []);

  const makeDefaultFilters = useCallback(
    (): SalesFiltersState => ({
      scope: 'all_time',
      rangePreset: 'all_time',
      date: todayIst,
      from: '',
      to: '',
      fulfillmentSource: 'all',
      paymentStatus: 'all',
      orderStatus: 'all',
      productId: 'all',
      category: 'all',
      customerQuery: '',
      city: 'all',
      state: 'all',
      region: 'all',
    }),
    [todayIst]
  );

  const applyRangePreset = (preset: OverviewScopePreset) => {
    let from = '';
    let to = '';
    let scope: 'all_time' | 'period' = 'period';
    if (preset === 'all_time') {
      scope = 'all_time';
    } else if (preset === 'this_month') {
      from = getMonthStartIstDate(todayIst);
      to = todayIst;
    } else if (preset === 'last_30') {
      from = shiftIstDate(todayIst, -29);
      to = todayIst;
    } else if (preset === 'last_7') {
      from = shiftIstDate(todayIst, -6);
      to = todayIst;
    } else if (preset === 'today') {
      from = todayIst;
      to = todayIst;
    } else {
      from = draftFilters.from || getMonthStartIstDate(todayIst);
      to = draftFilters.to || todayIst;
    }

    const patch: Partial<SalesFiltersState> = { scope, rangePreset: preset, from, to };
    setDraftFilters(prev => ({ ...prev, ...patch }));
    if (preset !== 'custom') {
      setAppliedFilters(prev => ({ ...prev, ...patch }));
    }
  };

  const [draftFilters, setDraftFilters] = useState<SalesFiltersState>(makeDefaultFilters);
  const [appliedFilters, setAppliedFilters] = useState<SalesFiltersState>(makeDefaultFilters);
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('monthly');
  const [calendarMonth, setCalendarMonth] = useState(() => todayIst.slice(0, 7));
  const [historicalSearch, setHistoricalSearch] = useState('');

  const [dailyData, setDailyData] = useState<DailyPnlApiResponse | null>(null);
  const [historicalData, setHistoricalData] = useState<HistoricalPnlPayload | null>(null);
  const [analytics, setAnalytics] = useState<any>(null);

  const [loading, setLoading] = useState(true);
  const [historicalLoading, setHistoricalLoading] = useState(true);
  const [fullDailyModalOpen, setFullDailyModalOpen] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [pdfPreview, setPdfPreview] = useState<{
    title: string;
    subtitle: string;
    src: string;
  } | null>(null);

  const buildSalesQueryString = useCallback(
    (f: SalesFiltersState, extra?: Record<string, string>) => {
      const qs = new URLSearchParams();
      qs.set('scope', f.scope);
      if (f.date) qs.set('date', f.date);
      if (f.scope === 'period' && f.from) qs.set('from', f.from);
      if (f.scope === 'period' && f.to) qs.set('to', f.to);
      if (f.fulfillmentSource !== 'all') qs.set('fulfillmentSource', f.fulfillmentSource);
      if (f.paymentStatus !== 'all') qs.set('paymentStatus', f.paymentStatus);
      if (f.orderStatus !== 'all') qs.set('orderStatus', f.orderStatus);
      if (f.productId !== 'all') qs.set('productId', f.productId);
      if (f.category !== 'all') qs.set('category', f.category);
      if (f.customerQuery.trim()) qs.set('customerQuery', f.customerQuery.trim());
      if (f.city !== 'all') qs.set('city', f.city);
      if (f.state !== 'all') qs.set('state', f.state);
      if (f.region !== 'all') qs.set('region', f.region);
      if (extra) {
        for (const [k, v] of Object.entries(extra)) {
          if (v) qs.set(k, v);
        }
      }
      return qs.toString();
    },
    []
  );

  const loadSalesAndCharts = useCallback(async () => {
    setLoading(true);
    try {
      const qs = buildSalesQueryString(appliedFilters);
      const [dailyRes, anaRes] = await Promise.all([
        apiRequest<DailyPnlApiResponse>(`/api/admin/sales/daily-pnl?${qs}`),
        apiRequest<any>(`/api/admin/dashboard/analytics?period=${period}`).catch(() => null),
      ]);
      setDailyData(dailyRes);
      setAnalytics(anaRes);
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load Sales & Daily P&L telemetry.',
      });
    } finally {
      setLoading(false);
    }
  }, [appliedFilters, buildSalesQueryString, period]);

  const loadHistorical = useCallback(async () => {
    setHistoricalLoading(true);
    try {
      const qs = buildSalesQueryString(appliedFilters, {
        month: calendarMonth,
        search: historicalSearch.trim(),
      });
      const histRes = await apiRequest<HistoricalPnlPayload>(
        `/api/admin/sales/historical-pnl?${qs}`
      );
      setHistoricalData(histRes);
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load historical P&L calendar.',
      });
    } finally {
      setHistoricalLoading(false);
    }
  }, [appliedFilters, buildSalesQueryString, calendarMonth, historicalSearch]);

  useEffect(() => {
    void loadSalesAndCharts();
  }, [loadSalesAndCharts]);

  useEffect(() => {
    void loadHistorical();
  }, [loadHistorical]);

  // Debounced live search for Customer/Order input cleanly synced
  const customerMountRef = useRef(true);
  useEffect(() => {
    if (customerMountRef.current) {
      customerMountRef.current = false;
      return;
    }
    const t = window.setTimeout(() => {
      setAppliedFilters(prev =>
        prev.customerQuery === draftFilters.customerQuery
          ? prev
          : { ...prev, customerQuery: draftFilters.customerQuery }
      );
    }, 300);
    return () => window.clearTimeout(t);
  }, [draftFilters.customerQuery]);

  const handleSelectDate = (nextDate: string) => {
    setDraftFilters(prev => ({ ...prev, date: nextDate }));
    setAppliedFilters(prev => ({ ...prev, date: nextDate }));
    if (nextDate.slice(0, 7) !== calendarMonth) {
      setCalendarMonth(nextDate.slice(0, 7));
    }
  };

  const handleCompareDates = async (dateA: string, dateB: string) => {
    const qs = buildSalesQueryString(appliedFilters, { dateA, dateB });
    return apiRequest<CompareDatesPayload>(`/api/admin/sales/compare-days?${qs}`);
  };

  const salesExportUrl = (
    exportType: 'daily_pnl' | 'historical_pnl' | 'daily_products' | 'daily_customers' | 'daily_regions',
    format: 'pdf' | 'csv' | 'xlsx'
  ) => {
    const qs = buildSalesQueryString(appliedFilters, {
      exportType,
      format,
      month: calendarMonth,
    });
    return toApiUrl(`/api/admin/sales/export?${qs}`);
  };

  const legacyPnlExportUrl = (format: 'pdf' | 'xlsx' | 'csv') => {
    const qs = new URLSearchParams({ type: 'profit_loss', format });
    if (appliedFilters.scope === 'period' && appliedFilters.from) qs.set('from', appliedFilters.from);
    if (appliedFilters.scope === 'period' && appliedFilters.to) qs.set('to', appliedFilters.to);
    return toApiUrl(`/api/admin/reports/export?${qs.toString()}`);
  };

  const summary = dailyData?.overviewSummary || null;
  const overallSummary = dailyData?.overallSummary || null;
  const isAllTime = appliedFilters.scope === 'all_time';
  const revCompPct = dailyData?.overviewRange.revenueComparisonPct ?? null;

  return (
    <AdminLayout
      title="Sales, Revenue & Daily P&L"
      subtitle="Audited accrual P&L dashboard with actual COGS, non-duplicated operating expenses, daily breakdowns, and historical calendar intelligence."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setPdfPreview({
                title: `Daily P&L Statement (${appliedFilters.date})`,
                subtitle: 'Single-day accounting summary (Asia/Kolkata)',
                src: salesExportUrl('daily_pnl', 'pdf'),
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#E9E4D9] text-xs font-medium text-[#183D32] hover:bg-[#F8F6F0] cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5 text-[#C8A96B]" />
            <span>View Daily P&amp;L PDF</span>
          </button>
          <a
            href={legacyPnlExportUrl('pdf')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#E9E4D9] text-xs font-medium text-[#183D32] hover:bg-[#F8F6F0]"
          >
            <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
            <span>Period P&amp;L PDF</span>
          </a>
          <a
            href={legacyPnlExportUrl('xlsx')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#183D32] text-white text-xs font-medium hover:bg-[#245746]"
          >
            <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
            <span>Export Excel</span>
          </a>
          <button
            type="button"
            onClick={() => {
              void loadSalesAndCharts();
              void loadHistorical();
            }}
            className="p-2 rounded-xl border border-[#E9E4D9] bg-white text-[#5C6058] hover:text-[#183D32] cursor-pointer"
            title="Refresh Telemetry"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

        {/* Advanced Filtering System (Section 10) */}
        <AdminCard padding="p-4">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#183D32] mr-1">
                  <Filter className="w-3.5 h-3.5 text-[#C8A96B]" />
                  <span>Financial Overview Scope:</span>
                </div>
                <div className="inline-flex flex-wrap items-center gap-1 bg-[#F8F6F0] border border-[#E9E4D9] rounded-xl p-1 text-xs">
                  {(
                    [
                      { id: 'all_time', label: 'Overall (All Time)' },
                      { id: 'this_month', label: 'This Month' },
                      { id: 'last_30', label: 'Last 30 Days' },
                      { id: 'last_7', label: 'Last 7 Days' },
                      { id: 'today', label: 'Today' },
                      { id: 'custom', label: 'Custom Range' },
                    ] as const
                  ).map(opt => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => applyRangePreset(opt.id)}
                      className={`px-2.5 py-1 rounded-lg font-medium cursor-pointer transition-colors duration-200 ${
                        draftFilters.rangePreset === opt.id
                          ? 'bg-[#183D32] text-white'
                          : 'text-[#5C6058] hover:text-[#183D32]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="inline-flex items-center gap-1 bg-[#F8F6F0] border border-[#E9E4D9] rounded-xl p-1 text-xs">
                {(['daily', 'weekly', 'monthly', 'yearly'] as const).map(p => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPeriod(p)}
                    className={`px-3 py-1 rounded-lg capitalize font-medium cursor-pointer transition-colors duration-200 ${
                      period === p
                        ? 'bg-[#183D32] text-white'
                        : 'text-[#5C6058] hover:text-[#183D32]'
                    }`}
                  >
                    {p}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs">
              <div>
                <label className="block text-[11px] font-medium text-[#6F746C] mb-1">Overview From</label>
                <input
                  type="date"
                  value={draftFilters.from}
                  onChange={e =>
                    setDraftFilters(p => ({
                      ...p,
                      scope: 'period',
                      rangePreset: 'custom',
                      from: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-[#252923] focus:outline-none focus:border-[#183D32]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6F746C] mb-1">Overview To</label>
                <input
                  type="date"
                  value={draftFilters.to}
                  onChange={e =>
                    setDraftFilters(p => ({
                      ...p,
                      scope: 'period',
                      rangePreset: 'custom',
                      to: e.target.value,
                    }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-[#252923] focus:outline-none focus:border-[#183D32]"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6F746C] mb-1">Order Source</label>
                <select
                  value={draftFilters.fulfillmentSource}
                  onChange={e =>
                    setDraftFilters(p => ({ ...p, fulfillmentSource: e.target.value }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-[#252923]"
                >
                  <option value="all">All Sources (Surat + Non-Surat)</option>
                  <option value="SURAT">Surat Only</option>
                  <option value="NON_SURAT">Non-Surat Only</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6F746C] mb-1">Payment Status</label>
                <select
                  value={draftFilters.paymentStatus}
                  onChange={e => setDraftFilters(p => ({ ...p, paymentStatus: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-[#252923]"
                >
                  <option value="all">All Payments</option>
                  <option value="paid">Paid</option>
                  <option value="pending">Pending</option>
                  <option value="cod">COD</option>
                  <option value="failed">Failed</option>
                  <option value="refunded">Refunded</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6F746C] mb-1">Order Status</label>
                <select
                  value={draftFilters.orderStatus}
                  onChange={e => setDraftFilters(p => ({ ...p, orderStatus: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-[#252923]"
                >
                  <option value="all">All Statuses</option>
                  <option value="placed">Pending</option>
                  <option value="confirmed">Confirmed</option>
                  <option value="processing">Processing</option>
                  <option value="packed">Packed</option>
                  <option value="dispatched">Shipped</option>
                  <option value="out_for_delivery">Out for Delivery</option>
                  <option value="delivered">Delivered</option>
                  <option value="cancelled">Cancelled</option>
                  <option value="returned">Returned</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs items-end">
              <div>
                <label className="block text-[11px] font-medium text-[#6F746C] mb-1">Product</label>
                <select
                  value={draftFilters.productId}
                  onChange={e => setDraftFilters(p => ({ ...p, productId: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-[#252923]"
                >
                  <option value="all">All Products</option>
                  {(dailyData?.filterOptions.products || []).map(pr => (
                    <option key={pr.id} value={pr.id}>
                      {pr.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6F746C] mb-1">Category</label>
                <select
                  value={draftFilters.category}
                  onChange={e => setDraftFilters(p => ({ ...p, category: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-[#252923]"
                >
                  <option value="all">All Categories</option>
                  {(dailyData?.filterOptions.categories || []).map(cat => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6F746C] mb-1">City</label>
                <select
                  value={draftFilters.city}
                  onChange={e => setDraftFilters(p => ({ ...p, city: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-[#252923]"
                >
                  <option value="all">All Cities</option>
                  {(dailyData?.filterOptions.cities || []).map(c => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6F746C] mb-1">State / Region</label>
                <select
                  value={draftFilters.region}
                  onChange={e => setDraftFilters(p => ({ ...p, region: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-[#252923]"
                >
                  <option value="all">All Regions</option>
                  {(dailyData?.filterOptions.regions || []).map(reg => (
                    <option key={reg} value={reg}>
                      {reg}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6F746C] mb-1">
                  Customer / Order Search
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#888B83] absolute left-2.5 top-2.5" />
                  <input
                    type="text"
                    value={draftFilters.customerQuery}
                    onChange={e => setDraftFilters(p => ({ ...p, customerQuery: e.target.value }))}
                    placeholder="Name, Order ID, Phone..."
                    className="w-full pl-8 pr-3 py-2 rounded-lg border border-[#E9E4D9] bg-[#F8F6F0] text-[#252923]"
                  />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const def = makeDefaultFilters();
                    setDraftFilters(def);
                    setAppliedFilters(def);
                    setCalendarMonth(todayIst.slice(0, 7));
                  }}
                  className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg border border-[#E9E4D9] bg-white text-[#5C6058] hover:text-[#183D32] font-medium cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
                <button
                  type="button"
                  onClick={() => setAppliedFilters({ ...draftFilters })}
                  className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white font-semibold cursor-pointer"
                >
                  <Filter className="w-3.5 h-3.5 text-[#C8A96B]" />
                  <span>Apply Filters</span>
                </button>
              </div>
            </div>
          </div>
        </AdminCard>

        {loading || !summary ? (
          <LoadingSkeleton rows={6} />
        ) : (
          <>
            {/* Section Header + Overall All-Time Summary Reference Bar when viewing a sub-period */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                    {isAllTime
                      ? 'Overall Business Financials (All Time)'
                      : `Period Financials (${dailyData?.overviewRange.from || appliedFilters.from} to ${dailyData?.overviewRange.to || appliedFilters.to})`}
                  </h2>
                  <p className="text-xs text-[#6F746C]">
                    {isAllTime
                      ? 'Cumulative Revenue, COGS, Expenses, Gross Profit, Net Profit / Loss, and Profit Margin across all business records.'
                      : 'Filtered overview window below. Cumulative All-Time lifetime totals remain pinned for instant reference.'}
                  </p>
                </div>
                {!isAllTime && (
                  <button
                    type="button"
                    onClick={() => applyRangePreset('all_time')}
                    className="px-3 py-1.5 rounded-lg bg-[#FAF3E3] border border-[#C8A96B] text-xs font-semibold text-[#183D32] hover:bg-[#f2e6c8] cursor-pointer"
                  >
                    View Overall All-Time
                  </button>
                )}
              </div>

              {!isAllTime && overallSummary && (
                <div className="rounded-2xl border border-[#E9E4D9] bg-[#FAF7EF] px-4 py-3 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs tabular-nums">
                  <div>
                    <div className="text-[11px] text-[#6F746C]">Overall Revenue</div>
                    <div className="font-bold text-[#183D32]">{formatINR(overallSummary.netSales)}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#6F746C]">Overall COGS</div>
                    <div className="font-bold text-[#252923]">{formatINR(overallSummary.cogs)}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#6F746C]">Overall Expenses</div>
                    <div className="font-bold text-[#9E3D33]">{formatINR(overallSummary.totalExpenses)}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#6F746C]">Overall Gross Profit</div>
                    <div className="font-bold text-[#183D32]">{formatINR(overallSummary.grossProfit)}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#6F746C]">Overall Net Profit</div>
                    <div
                      className={`font-bold ${
                        overallSummary.netProfit >= 0 ? 'text-[#183D32]' : 'text-[#9E3D33]'
                      }`}
                    >
                      {formatINR(overallSummary.netProfit)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#6F746C]">Overall Margin</div>
                    <div className="font-bold text-[#183D32]">
                      {overallSummary.profitMarginPct !== null
                        ? `${overallSummary.profitMarginPct}%`
                        : 'N/A'}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* A.1 Top 6 Financial Summary Cards (Overall All-Time by default, or Selected Range) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
              {/* 1. Total Revenue */}
              <AdminCard padding="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="w-9 h-9 rounded-full bg-[#183D32] text-[#C8A96B] flex items-center justify-center shrink-0">
                    <IndianRupee className="w-4 h-4" />
                  </div>
                  {revCompPct !== null && (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${
                        revCompPct >= 0
                          ? 'bg-[#E7F3EE] text-[#183D32]'
                          : 'bg-[#FCECEB] text-[#9E3D33]'
                      }`}
                    >
                      {revCompPct >= 0 ? `+${revCompPct}%` : `${revCompPct}%`}
                    </span>
                  )}
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#6F746C]">Total Revenue (Net)</div>
                  <div className="text-xl font-bold text-[#183D32] tabular-nums mt-0.5">
                    {formatINR(summary.netSales)}
                  </div>
                  <div className="text-[11px] text-[#888B83] mt-0.5">
                    Gross {formatINR(summary.grossSales)} · {summary.activeOrdersCount} orders
                    {Number(summary.manualOrderLosses || 0) > 0 && (
                      <span className="text-[#9E3D33] font-medium">
                        {' '}· Loss -{formatINR(Number(summary.manualOrderLosses))}
                      </span>
                    )}
                  </div>
                </div>
              </AdminCard>

              {/* 2. Cost of Goods Sold */}
              <AdminCard padding="p-4">
                <div className="flex items-start justify-between gap-2">
                  <div className="w-9 h-9 rounded-full bg-[#FAF3E3] text-[#8F6C2B] flex items-center justify-center shrink-0">
                    <Receipt className="w-4 h-4" />
                  </div>
                  {summary.incompleteData.hasMissingCostData && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-[#FAF3E3] text-[#8F6C2B] border border-[#E5DEC9]">
                      Incomplete Cost
                    </span>
                  )}
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#6F746C]">Cost of Goods Sold</div>
                  <div className="text-xl font-bold text-[#252923] tabular-nums mt-0.5">
                    {formatINR(summary.cogs)}
                  </div>
                  <div className="text-[11px] text-[#888B83] mt-0.5">
                    Purchase POs memo: {formatINR(summary.purchaseCosts)}
                  </div>
                </div>
              </AdminCard>

              {/* 3. Total Expenses (OpEx + Shipping + Packaging without double counting) */}
              <AdminCard padding="p-4">
                <div className="w-9 h-9 rounded-full bg-[#FCECEB] text-[#9E3D33] flex items-center justify-center shrink-0">
                  <Receipt className="w-4 h-4" />
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#6F746C]">Total Expenses</div>
                  <div className="text-xl font-bold text-[#9E3D33] tabular-nums mt-0.5">
                    {formatINR(summary.totalExpenses)}
                  </div>
                  <div className="text-[11px] text-[#888B83] mt-0.5">
                    OpEx {formatINR(summary.operatingExpenses)} · Ship {formatINR(summary.shippingExpenses)} · Pkg{' '}
                    {formatINR(summary.packagingExpenses)}
                  </div>
                </div>
              </AdminCard>

              {/* 4. Gross Profit */}
              <AdminCard padding="p-4">
                <div className="w-9 h-9 rounded-full bg-[#245746] text-[#F8F6F0] flex items-center justify-center shrink-0">
                  <TrendingUp className="w-4 h-4" />
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#6F746C]">Gross Profit</div>
                  <div
                    className={`text-xl font-bold tabular-nums mt-0.5 ${
                      summary.grossProfit >= 0 ? 'text-[#183D32]' : 'text-[#9E3D33]'
                    }`}
                  >
                    {formatINR(summary.grossProfit)}
                  </div>
                  <div className="text-[11px] text-[#888B83] mt-0.5">
                    Gross Margin {summary.grossMarginPct !== null ? `${summary.grossMarginPct}%` : '—'}
                  </div>
                </div>
              </AdminCard>

              {/* 5. Net Profit / Loss */}
              <AdminCard
                padding="p-4"
                className={
                  summary.netProfit >= 0
                    ? 'bg-[#E7F3EE] border-[#B7DEC9]'
                    : 'bg-[#FCECEB] border-[#F2C3BE]'
                }
              >
                <div
                  className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                    summary.netProfit >= 0
                      ? 'bg-[#183D32] text-[#F8F6F0]'
                      : 'bg-[#9E3D33] text-white'
                  }`}
                >
                  {summary.netProfit >= 0 ? (
                    <TrendingUp className="w-4 h-4" />
                  ) : (
                    <TrendingDown className="w-4 h-4" />
                  )}
                </div>
                <div className="mt-3">
                  <div className={summary.netProfit >= 0 ? 'text-xs text-[#245746]' : 'text-xs text-[#9E3D33]'}>
                    Net Profit / Loss
                  </div>
                  <div
                    className={`text-xl font-bold tabular-nums mt-0.5 ${
                      summary.netProfit >= 0 ? 'text-[#183D32]' : 'text-[#9E3D33]'
                    }`}
                  >
                    {formatINR(summary.netProfit)}
                  </div>
                  <div className="text-[11px] text-[#5C6058] mt-0.5">
                    Discounts -{formatINR(summary.totalDiscounts)} · Refunds -{formatINR(summary.totalRefunds)}
                  </div>
                </div>
              </AdminCard>

              {/* 6. Profit Margin % */}
              <AdminCard padding="p-4">
                <div className="w-9 h-9 rounded-full bg-[#F8F6F0] border border-[#E9E4D9] text-[#183D32] flex items-center justify-center shrink-0">
                  <Percent className="w-4 h-4 text-[#C8A96B]" />
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#6F746C]">Profit Margin</div>
                  <div
                    className={`text-xl font-bold tabular-nums mt-0.5 ${
                      summary.profitMarginPct === null
                        ? 'text-[#5C6058]'
                        : summary.profitMarginPct >= 0
                          ? 'text-[#183D32]'
                          : 'text-[#9E3D33]'
                    }`}
                  >
                    {summary.profitMarginPct !== null ? `${summary.profitMarginPct}%` : 'N/A'}
                  </div>
                  <div className="text-[11px] text-[#888B83] mt-0.5">
                    GST Tax Collected: {formatINR(summary.gstCollected)}
                  </div>
                </div>
              </AdminCard>
            </div>

            {/* A.2 Daily P&L Chart, Navigator & Full Report Modal */}
            {dailyData && (
              <DailyPnlSection
                selectedDate={dailyData.selectedDate}
                todayDate={todayIst}
                previousDate={dailyData.previousDate}
                nextDate={dailyData.nextDate}
                dailyPnl={dailyData.dailyPnl}
                previousDayPnl={dailyData.previousDayPnl}
                dayExpenseItems={dailyData.dayExpenseItems}
                dayOrderLossItems={dailyData.dayOrderLossItems || []}
                fullReportModalOpen={fullDailyModalOpen}
                onToggleFullReportModal={setFullDailyModalOpen}
                onSelectDate={handleSelectDate}
                exportDailyPdfUrl={salesExportUrl('daily_pnl', 'pdf')}
                onPreviewDailyPdf={() =>
                  setPdfPreview({
                    title: `Daily P&L Statement (${dailyData.selectedDate})`,
                    subtitle: `Audited daily P&L (${dailyData.timezone})`,
                    src: salesExportUrl('daily_pnl', 'pdf'),
                  })
                }
              />
            )}

            {/* A.6 Historical Daily P&L Calendar & Two-Day Comparison */}
            <HistoricalPnlCalendarSection
              historical={historicalData}
              loading={historicalLoading}
              month={calendarMonth}
              selectedDate={dailyData?.selectedDate || appliedFilters.date}
              search={historicalSearch}
              onSearchChange={setHistoricalSearch}
              onMonthChange={setCalendarMonth}
              onSelectDate={handleSelectDate}
              onCompareDates={handleCompareDates}
              exportHistoricalPdfUrl={salesExportUrl('historical_pnl', 'pdf')}
              onPreviewHistoricalPdf={() =>
                setPdfPreview({
                  title: `Historical P&L Report (${calendarMonth})`,
                  subtitle: 'Daily revenue, COGS, operating expenses, and net profit summary',
                  src: salesExportUrl('historical_pnl', 'pdf'),
                })
              }
              onExportHistoricalCsv={() => {
                window.location.href = salesExportUrl('historical_pnl', 'csv');
              }}
            />

            {/* A.3 Product-Wise Daily Sales, A.4 Customers & Orders, A.5 Regional Breakdown */}
            {dailyData && (
              <DailyBreakdownsSection
                selectedDate={dailyData.selectedDate}
                productSales={dailyData.productSales}
                customerOrders={dailyData.customerOrders}
                regionalSales={dailyData.regionalSales}
                onExportCsv={expType => {
                  window.location.href = salesExportUrl(expType, 'csv');
                }}
              />
            )}

            {/* Preserved Multi-Period Revenue Trends & Operating Expenses Breakdown */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <AdminCard className="lg:col-span-7">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                      Revenue vs Gross Margin Trend
                    </h2>
                    <p className="text-xs text-[#888B83] capitalize">
                      {period} order revenue &amp; actual gross profit curve
                    </p>
                  </div>
                  <Link to="/admin/reports" className="text-xs font-semibold text-[#245746] hover:underline">
                    Full Reports →
                  </Link>
                </div>
                {analytics?.charts?.revenueSeries?.length ? (
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={analytics.charts.revenueSeries}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E9E4D9" />
                        <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#888B83' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#888B83' }} />
                        <Tooltip
                          contentStyle={{
                            backgroundColor: '#FFFFFF',
                            borderColor: '#E9E4D9',
                            borderRadius: '12px',
                            fontSize: '12px',
                          }}
                        />
                        <Area
                          type="monotone"
                          dataKey="revenue"
                          name="Revenue (₹)"
                          stroke="#183D32"
                          strokeWidth={2.5}
                          fill="#183D32"
                          fillOpacity={0.12}
                        />
                        <Area
                          type="monotone"
                          dataKey="profit"
                          name="Gross Margin (₹)"
                          stroke="#C8A96B"
                          strokeWidth={2}
                          fillOpacity={0}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                ) : (
                  <EmptyState
                    icon={BarChart3}
                    title="No revenue points yet"
                    description="Completed orders will automatically plot revenue and gross margin curves."
                  />
                )}
              </AdminCard>

              <AdminCard className="lg:col-span-5">
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                      Operating Expenses Breakdown
                    </h2>
                    <p className="text-xs text-[#888B83]">
                      {isAllTime
                        ? 'All-Time Cumulative Cost Centers'
                        : `Selected range (${dailyData?.overviewRange.from} to ${dailyData?.overviewRange.to})`}
                    </p>
                  </div>
                  <Link to="/admin/expenses" className="text-xs font-semibold text-[#245746] hover:underline">
                    Manage →
                  </Link>
                </div>
                {summary.expensesByCategory.length === 0 ? (
                  <EmptyState
                    icon={Receipt}
                    title="No expenses recorded"
                    description="Log Rent, Packaging, Staff Salary, or Shipping expenses to track net margins."
                  />
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                    <div className="h-48">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={summary.expensesByCategory}
                            dataKey="total"
                            nameKey="category"
                            cx="50%"
                            cy="50%"
                            innerRadius={38}
                            outerRadius={68}
                            paddingAngle={3}
                          >
                            {summary.expensesByCategory.map((_, i) => (
                              <Cell key={i} fill={EXP_COLORS[i % EXP_COLORS.length]} />
                            ))}
                          </Pie>
                          <Tooltip formatter={(v: any) => formatINR(Number(v || 0))} />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="space-y-2 text-xs">
                      {summary.expensesByCategory.map((item, i) => (
                        <div key={item.category} className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: EXP_COLORS[i % EXP_COLORS.length] }}
                            />
                            <span className="truncate text-[#252923] font-medium">{item.category}</span>
                          </div>
                          <span className="font-semibold text-[#183D32] tabular-nums">
                            {formatINR(item.total)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </AdminCard>
            </div>

            {/* Category Revenue Split */}
            <AdminCard>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div>
                  <h3 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                    Category Revenue Split
                  </h3>
                  <p className="text-xs text-[#888B83]">Top performing dry-fruit collections</p>
                </div>
                <Link
                  to="/admin/product-performance"
                  className="text-xs font-semibold text-[#245746] hover:underline"
                >
                  Open Product Performance Analytics →
                </Link>
              </div>
              {analytics?.charts?.categoryRevenue?.length ? (
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={analytics.charts.categoryRevenue}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E9E4D9" />
                      <XAxis dataKey="category" tick={{ fontSize: 10, fill: '#888B83' }} />
                      <YAxis tick={{ fontSize: 10, fill: '#888B83' }} />
                      <Tooltip formatter={(v: any) => formatINR(Number(v || 0))} />
                      <Bar dataKey="revenue" name="Revenue (₹)" fill="#245746" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <EmptyState
                  icon={BarChart3}
                  title="No category sales"
                  description="Category totals populate automatically from placed orders."
                />
              )}
            </AdminCard>
          </>
        )}
      </div>

      <AdminPdfViewerModal
        open={Boolean(pdfPreview)}
        title={pdfPreview?.title || 'Profit & Loss Statement (PDF)'}
        subtitle={pdfPreview?.subtitle || 'Audited P&L summary'}
        src={pdfPreview?.src || legacyPnlExportUrl('pdf')}
        onClose={() => setPdfPreview(null)}
      />
    </AdminLayout>
  );
}
