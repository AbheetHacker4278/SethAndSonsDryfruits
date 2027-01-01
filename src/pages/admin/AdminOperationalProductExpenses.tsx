import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  Calendar,
  Download,
  IndianRupee,
  Layers,
  Package,
  Percent,
  RefreshCw,
  Search,
  ShoppingBag,
  TrendingDown,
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
import { AdminCard, EmptyState, LoadingSkeleton, StatusBadge, ToastBanner } from '../../components/admin/AdminUI';
import { apiRequest, ApiError } from '../../services/api';
import { formatINR } from '../../utils/priceCalculator';

const CHART_PALETTE = ['#9E3D33', '#183D32', '#C8A96B', '#245746', '#B56357', '#6B8F71', '#7A6340', '#888B83'];

interface OperationalSummary {
  totalLossAmount: number;
  affectedOrdersCount: number;
  avgLossPerOrder: number;
  highestLossAmount: number;
  highestLossOrderNumber: string | null;
  totalActiveRevenue: number;
  lossToRevenuePct: number;
  uniqueReasonsCount: number;
  excludedCancelledLoss: number;
  excludedCancelledCount: number;
  suratLossAmount: number;
  suratLossCount: number;
  nonSuratLossAmount: number;
  nonSuratLossCount: number;
}

interface OperationalResponse {
  summary: OperationalSummary;
  trendSeries: Array<{
    key: string;
    label: string;
    amount: number;
    ordersCount: number;
    grossOrderValue: number;
  }>;
  reasonBreakdown: Array<{
    reason: string;
    amount: number;
    ordersCount: number;
    pctOfTotal: number;
  }>;
  fulfillmentSplit: Array<{
    name: string;
    amount: number;
    ordersCount: number;
  }>;
  sourceBreakdown: Array<{
    source: string;
    amount: number;
    ordersCount: number;
  }>;
  topAffectedProducts: Array<{
    productId: string;
    productName: string;
    category: string;
    ordersCount: number;
    attributedLoss: number;
  }>;
  entries: Array<{
    orderId: string;
    orderNumber: string;
    createdAt: string;
    dateIst: string;
    customerName: string;
    customerPhone: string;
    city: string;
    state: string;
    fulfillmentSource: 'SURAT' | 'NON_SURAT';
    source: string;
    status: string;
    paymentStatus: string;
    orderAmount: number;
    lossAmount: number;
    netAfterLoss: number;
    lossPct: number;
    notes: string;
    itemsSummary: string;
    itemsCount: number;
  }>;
}

function getTodayIstYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function shiftYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function csvEscape(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export default function AdminOperationalProductExpenses() {
  const [data, setData] = useState<OperationalResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [fulfillment, setFulfillment] = useState<'ALL' | 'SURAT' | 'NON_SURAT'>('ALL');
  const [groupBy, setGroupBy] = useState<'day' | 'month'>('day');
  const [search, setSearch] = useState('');
  const [activePreset, setActivePreset] = useState<'all' | '7d' | '30d' | '90d' | 'month'>('all');

  const loadData = async () => {
    setRefreshing(true);
    try {
      const params = new URLSearchParams();
      if (from) params.set('from', from);
      if (to) params.set('to', to);
      if (fulfillment !== 'ALL') params.set('fulfillment', fulfillment);
      if (groupBy) params.set('groupBy', groupBy);
      if (search.trim()) params.set('search', search.trim());
      const res = await apiRequest<OperationalResponse>(
        `/api/admin/operational-product-expenses?${params.toString()}`
      );
      setData(res);
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load Operational Product Expences.',
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadData();
    }, 180);
    return () => window.clearTimeout(timer);
  }, [from, to, fulfillment, groupBy, search]);

  const applyPreset = (preset: 'all' | '7d' | '30d' | '90d' | 'month') => {
    const today = getTodayIstYmd();
    setActivePreset(preset);
    if (preset === 'all') {
      setFrom('');
      setTo('');
    } else if (preset === '7d') {
      setFrom(shiftYmd(today, -6));
      setTo(today);
    } else if (preset === '30d') {
      setFrom(shiftYmd(today, -29));
      setTo(today);
    } else if (preset === '90d') {
      setFrom(shiftYmd(today, -89));
      setTo(today);
    } else if (preset === 'month') {
      setFrom(`${today.slice(0, 7)}-01`);
      setTo(today);
    }
  };

  const handleExportCsv = () => {
    if (!data || data.entries.length === 0) {
      setToast({ type: 'err', text: 'No loss records to export.' });
      return;
    }
    const headers = [
      'Order Number',
      'Date (IST)',
      'Customer',
      'Phone',
      'City',
      'Fulfillment',
      'Source',
      'Order Status',
      'Payment Status',
      'Order Amount (INR)',
      'Loss Deducted (INR)',
      'Net After Loss (INR)',
      'Loss %',
      'Reason / Note',
      'Products',
    ];
    const rows = data.entries.map(e => [
      e.orderNumber,
      e.dateIst,
      e.customerName,
      e.customerPhone,
      e.city,
      e.fulfillmentSource,
      e.source,
      e.status,
      e.paymentStatus,
      e.orderAmount,
      e.lossAmount,
      e.netAfterLoss,
      `${e.lossPct}%`,
      e.notes,
      e.itemsSummary,
    ]);
    const csv = [headers, ...rows].map(row => row.map(csvEscape).join(',')).join('\r\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `operational-product-expences-${getTodayIstYmd()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const summary = data?.summary;
  const maxProductLoss = useMemo(
    () => Math.max(1, ...(data?.topAffectedProducts || []).map(p => p.attributedLoss)),
    [data]
  );

  return (
    <AdminLayout
      title="Operational Product Expences"
      subtitle="Complete analysis of every manual order loss deducted from Sales, Revenue, Dashboard & Daily P&L."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#E9E4D9] text-xs font-semibold text-[#183D32] hover:bg-[#FAF8F3] cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white text-xs font-semibold cursor-pointer transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
            <span>Export CSV</span>
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

        {/* Filter Bar */}
        <AdminCard padding="p-4">
          <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: 'All Time' },
                  { id: '7d', label: '7 Days' },
                  { id: '30d', label: '30 Days' },
                  { id: '90d', label: '90 Days' },
                  { id: 'month', label: 'This Month' },
                ] as const
              ).map(p => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className={`px-3 py-1.5 rounded-full text-xs font-semibold border cursor-pointer transition-colors ${
                    activePreset === p.id
                      ? 'bg-[#183D32] text-white border-[#183D32]'
                      : 'bg-[#FAF8F3] text-[#5C6058] border-[#E9E4D9] hover:border-[#C8A96B]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="flex items-center gap-1.5 bg-[#FAF8F3] border border-[#E9E4D9] rounded-xl px-2.5 py-1.5">
                <Calendar className="w-3.5 h-3.5 text-[#8F6C2B]" />
                <input
                  type="date"
                  aria-label="From date"
                  value={from}
                  onChange={e => {
                    setFrom(e.target.value);
                    setActivePreset('all');
                  }}
                  className="bg-transparent text-xs text-[#252923] focus:outline-none"
                />
                <span className="text-[#888B83]">to</span>
                <input
                  type="date"
                  aria-label="To date"
                  value={to}
                  onChange={e => {
                    setTo(e.target.value);
                    setActivePreset('all');
                  }}
                  className="bg-transparent text-xs text-[#252923] focus:outline-none"
                />
              </div>

              <select
                aria-label="Fulfillment filter"
                value={fulfillment}
                onChange={e => setFulfillment(e.target.value as any)}
                className="px-3 py-2 rounded-xl bg-[#FAF8F3] border border-[#E9E4D9] text-xs font-medium text-[#252923]"
              >
                <option value="ALL">All Locations</option>
                <option value="SURAT">Surat Only</option>
                <option value="NON_SURAT">Non-Surat Only</option>
              </select>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#888B83] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search order #, note, customer..."
                  className="pl-8 pr-3 py-2 rounded-xl bg-[#FAF8F3] border border-[#E9E4D9] text-xs w-56 focus:outline-none focus:border-[#C8A96B]"
                />
              </div>
            </div>
          </div>
        </AdminCard>

        {loading ? (
          <AdminCard>
            <LoadingSkeleton rows={6} />
          </AdminCard>
        ) : (
          <>
            {/* KPI Row */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
              <AdminCard padding="p-4" className="bg-[#FCECEB]/60 border-[#F2C3BE]">
                <div className="w-9 h-9 rounded-full bg-[#9E3D33] text-white flex items-center justify-center">
                  <TrendingDown className="w-4 h-4" />
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#9E3D33] font-medium">Total Operational Loss</div>
                  <div className="text-xl font-bold text-[#9E3D33] tabular-nums mt-0.5">
                    -{formatINR(summary?.totalLossAmount ?? 0)}
                  </div>
                  <div className="text-[11px] text-[#7B4039] mt-0.5">
                    Deducted from Revenue &amp; P&amp;L
                  </div>
                </div>
              </AdminCard>

              <AdminCard padding="p-4">
                <div className="w-9 h-9 rounded-full bg-[#183D32] text-[#C8A96B] flex items-center justify-center">
                  <ShoppingBag className="w-4 h-4" />
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#6F746C]">Affected Orders</div>
                  <div className="text-xl font-bold text-[#183D32] tabular-nums mt-0.5">
                    {summary?.affectedOrdersCount ?? 0}
                  </div>
                  <div className="text-[11px] text-[#888B83] mt-0.5">
                    Active orders with loss recorded
                  </div>
                </div>
              </AdminCard>

              <AdminCard padding="p-4">
                <div className="w-9 h-9 rounded-full bg-[#FAF3E3] text-[#8F6C2B] flex items-center justify-center">
                  <IndianRupee className="w-4 h-4" />
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#6F746C]">Average Loss / Order</div>
                  <div className="text-xl font-bold text-[#252923] tabular-nums mt-0.5">
                    {formatINR(summary?.avgLossPerOrder ?? 0)}
                  </div>
                  <div className="text-[11px] text-[#888B83] mt-0.5">
                    Across {summary?.uniqueReasonsCount ?? 0} reason(s)
                  </div>
                </div>
              </AdminCard>

              <AdminCard padding="p-4">
                <div className="w-9 h-9 rounded-full bg-[#F8F6F0] border border-[#E9E4D9] text-[#183D32] flex items-center justify-center">
                  <Percent className="w-4 h-4 text-[#C8A96B]" />
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#6F746C]">Loss % of Revenue</div>
                  <div className="text-xl font-bold text-[#252923] tabular-nums mt-0.5">
                    {(summary?.lossToRevenuePct ?? 0).toFixed(2)}%
                  </div>
                  <div className="text-[11px] text-[#888B83] mt-0.5">
                    Net Rev: {formatINR(summary?.totalActiveRevenue ?? 0)}
                  </div>
                </div>
              </AdminCard>

              <AdminCard padding="p-4">
                <div className="w-9 h-9 rounded-full bg-[#FCECEB] text-[#9E3D33] flex items-center justify-center">
                  <AlertTriangle className="w-4 h-4" />
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#6F746C]">Highest Single Loss</div>
                  <div className="text-xl font-bold text-[#9E3D33] tabular-nums mt-0.5">
                    {formatINR(summary?.highestLossAmount ?? 0)}
                  </div>
                  <div className="text-[11px] text-[#888B83] mt-0.5 truncate">
                    {summary?.highestLossOrderNumber ? `#${summary.highestLossOrderNumber}` : 'No loss orders'}
                  </div>
                </div>
              </AdminCard>

              <AdminCard padding="p-4">
                <div className="w-9 h-9 rounded-full bg-[#E7F3EE] text-[#183D32] flex items-center justify-center">
                  <Layers className="w-4 h-4" />
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#6F746C]">Surat / Non-Surat</div>
                  <div className="text-base font-bold text-[#183D32] tabular-nums mt-0.5">
                    {formatINR(summary?.suratLossAmount ?? 0)} / {formatINR(summary?.nonSuratLossAmount ?? 0)}
                  </div>
                  <div className="text-[11px] text-[#888B83] mt-0.5">
                    {summary?.suratLossCount ?? 0} Surat · {summary?.nonSuratLossCount ?? 0} Non-Surat
                  </div>
                </div>
              </AdminCard>
            </div>

            {summary && summary.excludedCancelledCount > 0 && (
              <div className="p-3 rounded-xl bg-[#FAF3E3] border border-[#E8D5A7] text-xs text-[#6B4E1B]">
                Note: {summary.excludedCancelledCount} cancelled/returned order(s) with{' '}
                <strong>{formatINR(summary.excludedCancelledLoss)}</strong> in recorded loss are excluded from active revenue deductions to match Dashboard, Sales &amp; Daily P&amp;L.
              </div>
            )}

            {/* Charts Row 1: Trend + Reason Breakdown */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <AdminCard className="lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <div>
                    <h2 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                      Operational Loss Trend
                    </h2>
                    <p className="text-xs text-[#888B83]">
                      Amounts deducted from active order revenue over time
                    </p>
                  </div>
                  <div className="inline-flex rounded-xl bg-[#FAF8F3] border border-[#E9E4D9] p-1 text-xs">
                    {(['day', 'month'] as const).map(mode => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setGroupBy(mode)}
                        className={`px-3 py-1 rounded-lg font-semibold cursor-pointer transition-colors ${
                          groupBy === mode ? 'bg-[#183D32] text-white' : 'text-[#5C6058] hover:text-[#183D32]'
                        }`}
                      >
                        {mode === 'day' ? 'Daily' : 'Monthly'}
                      </button>
                    ))}
                  </div>
                </div>
                {(data?.trendSeries || []).length === 0 ? (
                  <EmptyState
                    icon={TrendingDown}
                    title="No Loss Trend Data"
                    description="No manual order losses recorded for the selected filters."
                  />
                ) : (
                  <div className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={data!.trendSeries}>
                        <defs>
                          <linearGradient id="opLossGrad" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="5%" stopColor="#9E3D33" stopOpacity={0.28} />
                            <stop offset="95%" stopColor="#9E3D33" stopOpacity={0.02} />
                          </linearGradient>
                        </defs>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E9E4D9" />
                        <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#5C6058' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#5C6058' }} />
                        <Tooltip
                          formatter={(val: any, name: any) =>
                            name === 'amount' ? [formatINR(Number(val)), 'Loss Deducted'] : [val, 'Affected Orders']
                          }
                        />
                        <Area
                          type="monotone"
                          dataKey="amount"
                          stroke="#9E3D33"
                          strokeWidth={2.2}
                          fill="url(#opLossGrad)"
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </AdminCard>

              <AdminCard className="lg:col-span-5">
                <div className="mb-3">
                  <h2 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                    Loss Breakdown by Reason / Note
                  </h2>
                  <p className="text-xs text-[#888B83]">
                    Grouped by the note entered on each order (e.g., Rapido Delivery)
                  </p>
                </div>
                {(data?.reasonBreakdown || []).length === 0 ? (
                  <EmptyState
                    icon={AlertTriangle}
                    title="No Reason Notes Yet"
                    description="Reasons will appear here as soon as an admin logs a manual order loss."
                  />
                ) : (
                  <div className="space-y-4">
                    <div className="h-44">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={data!.reasonBreakdown}
                            dataKey="amount"
                            nameKey="reason"
                            innerRadius={45}
                            outerRadius={72}
                            paddingAngle={2}
                          >
                            {data!.reasonBreakdown.map((entry, idx) => (
                              <Cell key={entry.reason} fill={CHART_PALETTE[idx % CHART_PALETTE.length]} />
                            ))}
                          </Pie>
                          <Tooltip formatter={(val: any) => [formatINR(Number(val)), 'Loss Amount']} />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                      {data!.reasonBreakdown.map((item, idx) => (
                        <div key={item.reason} className="space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-2 min-w-0 font-medium text-[#252923]">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length] }}
                              />
                              <span className="truncate">{item.reason}</span>
                            </span>
                            <span className="font-semibold text-[#9E3D33] tabular-nums shrink-0">
                              {formatINR(item.amount)} ({item.pctOfTotal}%)
                            </span>
                          </div>
                          <div className="h-1.5 rounded-full bg-[#F2EDE3] overflow-hidden">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.max(4, item.pctOfTotal)}%`,
                                backgroundColor: CHART_PALETTE[idx % CHART_PALETTE.length],
                              }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </AdminCard>
            </div>

            {/* Charts Row 2: Fulfillment Split + Channel Split + Affected Products */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <AdminCard>
                <div className="mb-3">
                  <h2 className="font-admin-serif text-base font-semibold text-[#183D32]">
                    Surat vs Non-Surat Losses
                  </h2>
                  <p className="text-xs text-[#888B83]">Loss amount by delivery zone</p>
                </div>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data?.fulfillmentSplit || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E9E4D9" />
                      <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#5C6058' }} />
                      <YAxis tick={{ fontSize: 11, fill: '#5C6058' }} />
                      <Tooltip formatter={(val: any) => [formatINR(Number(val)), 'Loss Amount']} />
                      <Bar dataKey="amount" radius={[8, 8, 0, 0]}>
                        {(data?.fulfillmentSplit || []).map((entry, idx) => (
                          <Cell key={entry.name} fill={idx === 0 ? '#183D32' : '#C8A96B'} />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </AdminCard>

              <AdminCard>
                <div className="mb-3">
                  <h2 className="font-admin-serif text-base font-semibold text-[#183D32]">
                    Loss by Order Channel
                  </h2>
                  <p className="text-xs text-[#888B83]">Website, WhatsApp, Guest Checkout, etc.</p>
                </div>
                {(data?.sourceBreakdown || []).length === 0 ? (
                  <EmptyState icon={ShoppingBag} title="No Channel Data" description="No loss records yet." />
                ) : (
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data!.sourceBreakdown}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#E9E4D9" />
                        <XAxis dataKey="source" tick={{ fontSize: 11, fill: '#5C6058' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#5C6058' }} />
                        <Tooltip formatter={(val: any) => [formatINR(Number(val)), 'Loss Amount']} />
                        <Bar dataKey="amount" fill="#9E3D33" radius={[8, 8, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </AdminCard>

              <AdminCard>
                <div className="mb-3">
                  <h2 className="font-admin-serif text-base font-semibold text-[#183D32]">
                    Top Affected Products
                  </h2>
                  <p className="text-xs text-[#888B83]">Loss allocated by item share in affected orders</p>
                </div>
                {(data?.topAffectedProducts || []).length === 0 ? (
                  <EmptyState icon={Package} title="No Affected Products" description="No products tied to order losses yet." />
                ) : (
                  <div className="space-y-3 max-h-56 overflow-y-auto pr-1">
                    {data!.topAffectedProducts.map(prod => (
                      <div key={prod.productId} className="space-y-1 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold text-[#183D32] truncate">{prod.productName}</div>
                            <div className="text-[10px] text-[#888B83]">
                              {prod.category} · {prod.ordersCount} order{prod.ordersCount === 1 ? '' : 's'}
                            </div>
                          </div>
                          <span className="font-bold text-[#9E3D33] tabular-nums shrink-0">
                            {formatINR(prod.attributedLoss)}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[#F2EDE3] overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#9E3D33]"
                            style={{ width: `${Math.max(5, Math.round((prod.attributedLoss / maxProductLoss) * 100))}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </AdminCard>
            </div>

            {/* Itemized Order Loss Ledger */}
            <AdminCard>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div>
                  <h2 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                    Order-Wise Operational Loss Ledger
                  </h2>
                  <p className="text-xs text-[#888B83]">
                    Every order with a manual P&amp;L loss added by Admin ({data?.entries.length ?? 0} record
                    {(data?.entries.length ?? 0) === 1 ? '' : 's'})
                  </p>
                </div>
              </div>

              {(data?.entries || []).length === 0 ? (
                <EmptyState
                  icon={AlertTriangle}
                  title="No Operational Product Expences Recorded"
                  description="When an admin adds a Manual Order Loss (P&L Only) inside any order, it will appear here with full analytics and automatically deduct from Sales, Revenue, Dashboard & Daily P&L."
                />
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-[#E9E4D9] text-[#888B83] uppercase text-[11px]">
                        <th className="py-3 pr-3">Order</th>
                        <th className="py-3 pr-3">Date</th>
                        <th className="py-3 pr-3">Customer / City</th>
                        <th className="py-3 pr-3">Products</th>
                        <th className="py-3 pr-3">Reason / Note</th>
                        <th className="py-3 pr-3 text-right">Order Amt</th>
                        <th className="py-3 pr-3 text-right">Loss Deducted</th>
                        <th className="py-3 pr-3 text-right">Net Rev</th>
                        <th className="py-3 pr-3">Status</th>
                        <th className="py-3 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E9E4D9]">
                      {data!.entries.map(row => (
                        <tr key={row.orderId} className="hover:bg-[#FAF8F3] transition-colors">
                          <td className="py-3 pr-3 whitespace-nowrap">
                            <div className="font-bold text-[#183D32]">#{row.orderNumber}</div>
                            <div className="text-[10px] text-[#888B83] mt-0.5 flex items-center gap-1.5">
                              <span
                                className={`px-1.5 py-0.2 rounded-full font-semibold ${
                                  row.fulfillmentSource === 'NON_SURAT'
                                    ? 'bg-[#FAF3E3] text-[#8F6C2B]'
                                    : 'bg-[#E7F3EE] text-[#183D32]'
                                }`}
                              >
                                {row.fulfillmentSource === 'NON_SURAT' ? 'Non-Surat' : 'Surat'}
                              </span>
                              <span>{row.source}</span>
                            </div>
                          </td>
                          <td className="py-3 pr-3 whitespace-nowrap text-[#5C6058] tabular-nums">
                            {new Date(`${row.dateIst}T00:00:00Z`).toLocaleDateString('en-IN', {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric',
                              timeZone: 'UTC',
                            })}
                          </td>
                          <td className="py-3 pr-3">
                            <div className="font-semibold text-[#252923]">{row.customerName}</div>
                            <div className="text-[11px] text-[#888B83]">
                              {row.city}
                              {row.state ? `, ${row.state}` : ''}
                            </div>
                          </td>
                          <td className="py-3 pr-3 max-w-[200px]">
                            <div className="truncate text-[#5C6058]" title={row.itemsSummary}>
                              {row.itemsSummary || '—'}
                            </div>
                          </td>
                          <td className="py-3 pr-3 max-w-[200px]">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-lg bg-[#FCECEB] border border-[#F2C3BE] text-[#9E3D33] font-medium">
                              {row.notes}
                            </span>
                          </td>
                          <td className="py-3 pr-3 text-right font-medium text-[#252923] tabular-nums whitespace-nowrap">
                            {formatINR(row.orderAmount)}
                          </td>
                          <td className="py-3 pr-3 text-right tabular-nums whitespace-nowrap">
                            <div className="font-bold text-[#9E3D33]">-{formatINR(row.lossAmount)}</div>
                            <div className="text-[10px] text-[#888B83]">{row.lossPct}% of order</div>
                          </td>
                          <td className="py-3 pr-3 text-right font-semibold text-[#183D32] tabular-nums whitespace-nowrap">
                            {formatINR(row.netAfterLoss)}
                          </td>
                          <td className="py-3 pr-3 whitespace-nowrap">
                            <div className="flex flex-col gap-1 items-start">
                              <StatusBadge status={row.status} />
                              <StatusBadge status={row.paymentStatus} />
                            </div>
                          </td>
                          <td className="py-3 text-right whitespace-nowrap">
                            <Link
                              to={`/admin/orders?search=${encodeURIComponent(row.orderNumber)}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9] hover:border-[#C8A96B] text-[#183D32] font-semibold text-[11px] transition-colors"
                            >
                              <span>View Order</span>
                              <ArrowUpRight className="w-3 h-3 text-[#C8A96B]" />
                            </Link>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </AdminCard>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
