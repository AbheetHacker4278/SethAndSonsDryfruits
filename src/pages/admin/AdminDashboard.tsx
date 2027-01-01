import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ShoppingCart,
  Users,
  IndianRupee,
  Package,
  Boxes,
  Mail,
  TrendingUp,
  ArrowRight,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Megaphone,
  RefreshCw,
  AlertCircle,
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
import { AdminCard, LoadingSkeleton, StatusBadge, ToastBanner } from '../../components/admin/AdminUI';
import { ApiError, apiRequest } from '../../services/api';
import { formatINR } from '../../utils/priceCalculator';

const PIE_COLORS = ['#183D32', '#245746', '#C8A96B', '#6B8F71', '#888B83', '#C65B50'];

function getTodayIstYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function shiftCalendarYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function formatYmdLabel(ymd?: string | null, compact = false): string {
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '—';
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-IN', {
    timeZone: 'UTC',
    day: 'numeric',
    month: 'short',
    ...(compact ? {} : { year: 'numeric' }),
  });
}

export default function AdminDashboard() {
  const [period, setPeriod] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('monthly');
  const [selectedDate, setSelectedDate] = useState<string>(() => getTodayIstYmd());
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState('');

  const todayYmd = data?.kpis?.revenue?.currentDate || getTodayIstYmd();

  const loadAnalytics = async (targetPeriod: typeof period, targetDate: string) => {
    setRefreshing(true);
    setLoadError('');
    try {
      const params = new URLSearchParams({
        period: targetPeriod,
        asOfDate: targetDate,
      });
      const res = await apiRequest(`/api/admin/dashboard/analytics?${params.toString()}`);
      setData(res);
    } catch (err) {
      setLoadError(
        err instanceof ApiError ? err.message : 'Unable to load dashboard analytics right now.'
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadAnalytics(period, selectedDate);
  }, [period, selectedDate]);

  const handlePrevDate = () => {
    setSelectedDate(curr => shiftCalendarYmd(curr, -1));
  };

  const handleNextDate = () => {
    setSelectedDate(curr => {
      const next = shiftCalendarYmd(curr, 1);
      return next > todayYmd ? todayYmd : next;
    });
  };

  const handleDateInputChange = (val: string) => {
    if (!val || !/^\d{4}-\d{2}-\d{2}$/.test(val)) return;
    setSelectedDate(val > todayYmd ? todayYmd : val);
  };

  const rev = data?.kpis?.revenue;
  const deliveredPending = data?.kpis?.deliveredPendingPayment;
  const isAtCurrentDate = (rev?.selectedDate || selectedDate) >= todayYmd;

  return (
    <AdminLayout
      title="Admin Dashboard"
      subtitle="Welcome back! Real-time store performance, inventory valuation, and order telemetry."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1 bg-white border border-[#E9E4D9] rounded-xl p-1 text-xs">
            <button
              type="button"
              onClick={handlePrevDate}
              title="View total revenue till previous date"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-medium text-[#183D32] hover:bg-[#F5F1E8] cursor-pointer transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Prev Date</span>
            </button>
            <input
              type="date"
              aria-label="Revenue as of date"
              value={selectedDate}
              max={todayYmd}
              onChange={e => handleDateInputChange(e.target.value)}
              className="px-2 py-1 rounded-lg bg-[#FAF8F3] border border-[#E9E4D9] text-xs font-medium text-[#252923] cursor-pointer focus:outline-none focus:border-[#183D32]"
            />
            <button
              type="button"
              onClick={handleNextDate}
              disabled={selectedDate >= todayYmd}
              title="View total revenue till next date"
              className="inline-flex items-center px-2 py-1.5 rounded-lg font-medium text-[#183D32] hover:bg-[#F5F1E8] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            {selectedDate < todayYmd && (
              <button
                type="button"
                onClick={() => setSelectedDate(todayYmd)}
                className="px-2.5 py-1.5 rounded-lg font-semibold bg-[#183D32]/10 text-[#183D32] hover:bg-[#183D32] hover:text-white cursor-pointer transition-colors"
              >
                Today
              </button>
            )}
          </div>

          <div className="inline-flex items-center gap-1 bg-white border border-[#E9E4D9] rounded-xl p-1 text-xs">
            {(['daily', 'weekly', 'monthly', 'yearly'] as const).map(p => (
              <button
                key={p}
                onClick={() => setPeriod(p)}
                className={`px-3 py-1.5 rounded-lg capitalize font-medium cursor-pointer transition-colors ${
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
      }
    >
      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : !data ? (
        <div className="space-y-4">
          <ToastBanner
            toast={{ type: 'err', text: loadError || 'Unable to load dashboard analytics.' }}
            onDismiss={() => setLoadError('')}
          />
          <AdminCard className="text-center py-10 space-y-3">
            <p className="text-sm text-[#5C6058]">
              {loadError || 'Unable to connect to analytics service.'}
            </p>
            <button
              type="button"
              onClick={() => void loadAnalytics(period, selectedDate)}
              className="px-4 py-2 rounded-xl bg-[#183D32] text-white text-xs font-semibold cursor-pointer hover:bg-[#245746]"
            >
              Retry Loading Dashboard
            </button>
          </AdminCard>
        </div>
      ) : (
        <div className="space-y-6">
          {/* 6 Luxury KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6 gap-4">
            <AdminCard padding="p-5">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-full bg-[#183D32] text-[#C8A96B] flex items-center justify-center shrink-0">
                  <IndianRupee className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs text-[#888B83] truncate">
                    Total Revenue ({rev?.isCurrentDate ? 'Till Today' : `Till ${formatYmdLabel(rev?.selectedDate, true)}`})
                  </div>
                  <div className="text-xl font-bold text-[#252923] tabular-nums">
                    {formatINR(rev?.tillSelectedDate ?? rev?.total ?? 0)}
                  </div>
                  <div className="text-[11px] font-medium text-[#5C6058] tabular-nums truncate">
                    Till {formatYmdLabel(rev?.previousDate, true)}: {formatINR(rev?.tillPreviousDate ?? 0)}
                  </div>
                  <div className="text-[11px] font-semibold text-[#245746] flex items-center gap-1">
                    <TrendingUp className="w-3 h-3 shrink-0" />
                    <span className="truncate">
                      +{formatINR(rev?.dayRevenue ?? 0)} day • {(rev?.growthPercent ?? 0) >= 0 ? '+' : ''}{rev?.growthPercent ?? 0}% 30d
                    </span>
                  </div>
                </div>
              </div>
            </AdminCard>

            <AdminCard padding="p-5">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-full bg-[#183D32] text-[#C8A96B] flex items-center justify-center shrink-0">
                  <ShoppingCart className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-xs text-[#888B83]">Total Orders</div>
                  <div className="text-xl font-bold text-[#252923] tabular-nums">
                    {data.kpis.orders.total}
                  </div>
                  <div className="text-[11px] text-[#888B83]">
                    {data.kpis.orders.completed} delivered • {data.kpis.orders.pending} pending
                  </div>
                </div>
              </div>
            </AdminCard>

            <AdminCard padding="p-5">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-full bg-[#183D32] text-[#C8A96B] flex items-center justify-center shrink-0">
                  <Package className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-xs text-[#888B83]">Total Products</div>
                  <div className="text-xl font-bold text-[#252923] tabular-nums">
                    {data.kpis.products.active} Active
                  </div>
                  <div className="text-[11px] text-[#C65B50] font-medium">
                    {data.kpis.products.outOfStock} out • {data.kpis.products.lowStock} low stock
                  </div>
                </div>
              </div>
            </AdminCard>

            <AdminCard padding="p-5">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-full bg-[#183D32] text-[#C8A96B] flex items-center justify-center shrink-0">
                  <Users className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-xs text-[#888B83]">Total Customers</div>
                  <div className="text-xl font-bold text-[#252923] tabular-nums">
                    {data.kpis.customers.total}
                  </div>
                  <div className="text-[11px] text-[#245746]">
                    +{data.kpis.customers.newThisMonth} this month • {data.kpis.customers.returning} returning
                  </div>
                </div>
              </div>
            </AdminCard>

            <AdminCard padding="p-5">
              <div className="flex items-center gap-3.5">
                <div className="w-11 h-11 rounded-full bg-[#183D32] text-[#C8A96B] flex items-center justify-center shrink-0">
                  <Boxes className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-xs text-[#888B83]">Inventory Value</div>
                  <div className="text-xl font-bold text-[#252923] tabular-nums">
                    {formatINR(data.kpis.inventory.valuation)}
                  </div>
                  <div className="text-[11px] text-[#888B83]">
                    {data.kpis.inventory.totalStockQty} units • {data.kpis.inventory.lowStockAlerts} alerts
                  </div>
                  <div className="text-[10px] text-[#888B83]">
                    Purchase cost (excl. shipping)
                  </div>
                </div>
              </div>
            </AdminCard>

            <Link
              to="/admin/orders"
              className={`block bg-white border rounded-2xl p-5 shadow-[0_2px_14px_rgba(24,61,50,0.04)] transition-colors hover:border-[#C8A96B] ${
                (deliveredPending?.totalAmount ?? 0) > 0
                  ? 'border-[#DEC48C] bg-[#FFFDF7]'
                  : 'border-[#E9E4D9]'
              }`}
            >
              <div className="flex items-center gap-3.5">
                <div
                  className={`w-11 h-11 rounded-full flex items-center justify-center shrink-0 ${
                    (deliveredPending?.totalAmount ?? 0) > 0
                      ? 'bg-[#B34338] text-white'
                      : 'bg-[#183D32] text-[#C8A96B]'
                  }`}
                >
                  <AlertCircle className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs text-[#888B83] truncate" title="Delivered — Payment Pending">
                    Delivered • Pay Pending
                  </div>
                  <div
                    className={`text-xl font-bold tabular-nums ${
                      (deliveredPending?.totalAmount ?? 0) > 0 ? 'text-[#B34338]' : 'text-[#252923]'
                    }`}
                  >
                    {formatINR(deliveredPending?.totalAmount ?? 0)}
                  </div>
                  <div className="text-[11px] text-[#5C6058] truncate">
                    {deliveredPending?.orderCount ?? 0} order{(deliveredPending?.orderCount ?? 0) === 1 ? '' : 's'} •{' '}
                    {deliveredPending?.customerCount ?? 0} customer{(deliveredPending?.customerCount ?? 0) === 1 ? '' : 's'}
                  </div>
                  <div className="text-[10px] font-semibold text-[#8F6C2B]">
                    {(deliveredPending?.totalAmount ?? 0) > 0 ? 'View orders to collect →' : 'All delivered orders paid'}
                  </div>
                </div>
              </div>
            </Link>
          </div>

          {/* Delivered Orders with Pending Payment Breakdown */}
          {(deliveredPending?.orderCount ?? 0) > 0 && (
            <AdminCard>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-[#FCECEB] text-[#B34338] flex items-center justify-center shrink-0">
                    <AlertCircle className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                      Delivered Orders — Payment Pending
                    </h2>
                    <p className="text-xs text-[#888B83]">
                      Total receivable of{' '}
                      <strong className="text-[#B34338] tabular-nums">
                        {formatINR(deliveredPending.totalAmount)}
                      </strong>{' '}
                      across {deliveredPending.customerCount} customer{deliveredPending.customerCount === 1 ? '' : 's'} (
                      {deliveredPending.orderCount} delivered order{deliveredPending.orderCount === 1 ? '' : 's'}).
                    </p>
                  </div>
                </div>
                <Link
                  to="/admin/orders"
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white text-xs font-semibold transition-colors"
                >
                  <span>Collect in Orders</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
                {(deliveredPending.customers || []).map((cust: any) => (
                  <div
                    key={cust.customerKey}
                    className="p-3.5 rounded-xl bg-[#FAF8F3] border border-[#E9E4D9] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-[#183D32] truncate">
                        {cust.customerName}
                      </div>
                      <div className="text-[11px] text-[#5C6058] truncate">
                        {cust.orderCount} order{cust.orderCount === 1 ? '' : 's'} •{' '}
                        {(cust.orderNumbers || []).slice(0, 2).map((n: string) => `#${n}`).join(', ')}
                        {(cust.orderNumbers || []).length > 2 ? ` +${cust.orderNumbers.length - 2}` : ''}
                      </div>
                      {cust.customerPhone && (
                        <div className="text-[10px] text-[#888B83] truncate mt-0.5">
                          {cust.customerPhone}
                        </div>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <div className="text-sm font-bold text-[#B34338] tabular-nums">
                        {formatINR(cust.totalPendingAmount)}
                      </div>
                      <div className="mt-1 flex justify-end gap-1">
                        <StatusBadge status={(cust.paymentStatuses || ['pending'])[0]} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </AdminCard>
          )}

          {/* Cumulative Total Revenue by Date (Current Date, Previous Date & Earlier) */}
          <AdminCard>
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                    Total Revenue Till Date &amp; Previous Dates
                  </h2>
                  {refreshing && (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-[#245746]" />
                  )}
                </div>
                <p className="text-xs text-[#888B83]">
                  Cumulative revenue across all active orders up to{' '}
                  <strong className="text-[#252923]">
                    {formatYmdLabel(rev?.selectedDate || selectedDate)}
                  </strong>{' '}
                  ({isAtCurrentDate ? 'Current Date' : 'Historical Cutoff'}) — step back to previous dates anytime.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handlePrevDate}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#FAF8F3] hover:bg-[#183D32] text-[#183D32] hover:text-white border border-[#E9E4D9] text-xs font-semibold cursor-pointer transition-colors"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Previous Date</span>
                </button>
                <button
                  type="button"
                  onClick={handleNextDate}
                  disabled={selectedDate >= todayYmd}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#FAF8F3] hover:bg-[#183D32] text-[#183D32] hover:text-white border border-[#E9E4D9] text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
                >
                  <span>Next Date</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                {!isAtCurrentDate && (
                  <button
                    type="button"
                    onClick={() => setSelectedDate(todayYmd)}
                    className="px-3 py-1.5 rounded-xl bg-[#183D32] text-white text-xs font-semibold cursor-pointer hover:bg-[#245746] transition-colors"
                  >
                    Current Date ({formatYmdLabel(todayYmd, true)})
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-4">
              <div className="p-4 rounded-2xl bg-[#183D32] text-white">
                <div className="text-[11px] uppercase tracking-wider text-[#C8A96B] font-semibold">
                  {isAtCurrentDate
                    ? `Till Current Date (${formatYmdLabel(rev?.selectedDate)})`
                    : `Till Selected Date (${formatYmdLabel(rev?.selectedDate)})`}
                </div>
                <div className="text-2xl font-bold mt-1 tabular-nums">
                  {formatINR(rev?.tillSelectedDate ?? 0)}
                </div>
                <div className="text-xs text-white/80 mt-0.5 tabular-nums">
                  {rev?.selectedOrdersCount ?? 0} cumulative active orders
                </div>
                {Number(rev?.selectedLossDeducted || 0) > 0 && (
                  <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#B34338]/30 border border-[#F5B7B1]/40 text-[11px] font-semibold text-[#FADBD8] tabular-nums">
                    Deducted: -{formatINR(Number(rev.selectedLossDeducted))} order losses
                  </div>
                )}
              </div>

              <div className="p-4 rounded-2xl bg-[#FAF8F3] border border-[#E9E4D9]">
                <div className="text-[11px] uppercase tracking-wider text-[#888B83] font-semibold">
                  Till Previous Date ({formatYmdLabel(rev?.previousDate)})
                </div>
                <div className="text-2xl font-bold text-[#252923] mt-1 tabular-nums">
                  {formatINR(rev?.tillPreviousDate ?? 0)}
                </div>
                <div className="text-xs text-[#5C6058] mt-0.5 tabular-nums">
                  {rev?.previousOrdersCount ?? 0} cumulative active orders
                </div>
                {Number(rev?.previousLossDeducted || 0) > 0 && (
                  <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FCECEB] border border-[#F2C3BE] text-[11px] font-semibold text-[#9E3D33] tabular-nums">
                    Deducted: -{formatINR(Number(rev.previousLossDeducted))} order losses
                  </div>
                )}
              </div>

              <div className="p-4 rounded-2xl bg-[#FAF8F3] border border-[#E9E4D9]">
                <div className="text-[11px] uppercase tracking-wider text-[#888B83] font-semibold">
                  Added on {formatYmdLabel(rev?.selectedDate)}
                </div>
                <div className="text-2xl font-bold text-[#245746] mt-1 tabular-nums">
                  +{formatINR(rev?.dayRevenue ?? 0)}
                </div>
                <div className="text-xs text-[#5C6058] mt-0.5 tabular-nums">
                  {rev?.dayOrdersCount ?? 0} order(s) placed on this day
                </div>
                {Number(rev?.dayLossDeducted || 0) > 0 && (
                  <div className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#FCECEB] border border-[#F2C3BE] text-[11px] font-semibold text-[#9E3D33] tabular-nums">
                    Deducted: -{formatINR(Number(rev.dayLossDeducted))}
                    {Number(rev?.dayLossOrdersCount || 0) > 0
                      ? ` (${rev.dayLossOrdersCount} order${rev.dayLossOrdersCount === 1 ? '' : 's'})`
                      : ''}
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
              {(data.charts.cumulativeRevenueHistory || []).map((entry: any, idx: number) => {
                const tag =
                  idx === 0
                    ? entry.isCurrentDate
                      ? 'Current Date'
                      : 'Selected Date'
                    : idx === 1
                    ? 'Previous Date'
                    : `-${idx} Days`;
                return (
                  <button
                    key={entry.date}
                    type="button"
                    onClick={() => setSelectedDate(entry.date)}
                    className={`text-left p-3 rounded-xl border transition-all cursor-pointer ${
                      entry.isSelectedDate
                        ? 'bg-[#183D32]/8 border-[#183D32] ring-1 ring-[#183D32]/25'
                        : 'bg-white border-[#E9E4D9] hover:border-[#C8A96B] hover:bg-[#FAF8F3]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[10px] font-semibold uppercase tracking-wide text-[#888B83]">
                      <span className={entry.isSelectedDate ? 'text-[#183D32]' : ''}>{tag}</span>
                    </div>
                    <div className="text-xs font-medium text-[#5C6058] mt-0.5">
                      {formatYmdLabel(entry.date)}
                    </div>
                    <div className="text-sm font-bold text-[#252923] mt-1 tabular-nums">
                      {formatINR(entry.totalRevenue)}
                    </div>
                    <div className="text-[11px] font-medium text-[#245746] mt-0.5 tabular-nums">
                      +{formatINR(entry.dayRevenue)} ({entry.dayOrders})
                    </div>
                    {Number(entry.dayLossDeducted || 0) > 0 && (
                      <div className="text-[10px] font-semibold text-[#9E3D33] mt-0.5 tabular-nums">
                        Deducted: -{formatINR(Number(entry.dayLossDeducted))}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </AdminCard>

          {/* Primary Row: Revenue Overview Chart + Recent Orders */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <AdminCard className="lg:col-span-7">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                    Revenue &amp; Profit Overview
                  </h2>
                  <p className="text-xs text-[#888B83] capitalize">{period} trend from real orders</p>
                </div>
                <Link to="/admin/sales" className="text-xs font-semibold text-[#245746] hover:underline">
                  Financials →
                </Link>
              </div>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={data.charts.revenueSeries}>
                    <defs>
                      <linearGradient id="revGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#183D32" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#183D32" stopOpacity={0} />
                      </linearGradient>
                    </defs>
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
                      fill="url(#revGrad)"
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
            </AdminCard>

            <AdminCard className="lg:col-span-5">
              <div className="flex items-center justify-between mb-4">
                <h2 className="font-admin-serif text-lg font-semibold text-[#183D32]">Recent Orders</h2>
                <Link to="/admin/orders" className="text-xs font-semibold text-[#245746] hover:underline">
                  View All →
                </Link>
              </div>
              <div className="divide-y divide-[#E9E4D9]">
                {data.recentOrders.length === 0 ? (
                  <p className="text-xs text-[#888B83] py-6 text-center">No orders yet.</p>
                ) : (
                  data.recentOrders.map((ord: any) => (
                    <div key={ord.id} className="py-3 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-[#183D32] truncate">#{ord.orderNumber}</div>
                        <div className="text-[#888B83] truncate">{ord.customerName}</div>
                      </div>
                      <div className="font-bold text-[#252923] tabular-nums">
                        {formatINR(ord.totalAmount)}
                      </div>
                      <StatusBadge status={ord.status} />
                    </div>
                  ))
                )}
              </div>
            </AdminCard>
          </div>

          {/* Secondary Charts Row */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <AdminCard>
              <h3 className="font-admin-serif text-lg font-semibold text-[#183D32] mb-3">
                Category Revenue
              </h3>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.charts.categoryRevenue}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E9E4D9" />
                    <XAxis dataKey="category" tick={{ fontSize: 10, fill: '#888B83' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#888B83' }} />
                    <Tooltip />
                    <Bar dataKey="revenue" name="Revenue (₹)" fill="#245746" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </AdminCard>

            <AdminCard>
              <h3 className="font-admin-serif text-lg font-semibold text-[#183D32] mb-3">
                Profit vs. Operating Expenses
              </h3>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.charts.profitVsExpense || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E9E4D9" />
                    <XAxis dataKey="month" tick={{ fontSize: 10, fill: '#888B83' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#888B83' }} />
                    <Tooltip />
                    <Bar dataKey="grossProfit" name="Gross Profit (₹)" fill="#183D32" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="expenses" name="Expenses (₹)" fill="#C65B50" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="netProfit" name="Net Profit (₹)" fill="#C8A96B" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </AdminCard>

            <AdminCard>
              <h3 className="font-admin-serif text-lg font-semibold text-[#183D32] mb-3">
                Order Status Distribution
              </h3>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={data.charts.orderStatusDistribution}
                      dataKey="count"
                      nameKey="status"
                      cx="50%"
                      cy="50%"
                      innerRadius={42}
                      outerRadius={72}
                      paddingAngle={3}
                    >
                      {(data.charts.orderStatusDistribution || []).map((_: any, i: number) => (
                        <Cell key={i} fill={PIE_COLORS[i % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </AdminCard>

            <AdminCard>
              <h3 className="font-admin-serif text-lg font-semibold text-[#183D32] mb-3">
                Customer Acquisition
              </h3>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.charts.customerAcquisition}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E9E4D9" />
                    <XAxis dataKey="month" tick={{ fontSize: 10, fill: '#888B83' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#888B83' }} allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="customers" name="New Patrons" fill="#C8A96B" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </AdminCard>
          </div>

          {/* Bottom Trio: Email Communications + Best-Selling Products + Upcoming Campaigns */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <AdminCard>
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                  Email Communications
                </h3>
                <Link to="/admin/communications" className="text-xs font-semibold text-[#245746] hover:underline">
                  View Details →
                </Link>
              </div>
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 rounded-2xl bg-[#E7F3EE] text-[#183D32] flex items-center justify-center">
                  <Mail className="w-6 h-6" />
                </div>
                <div>
                  <div className="text-2xl font-bold text-[#183D32]">{data.kpis.email.deliveryRate}%</div>
                  <div className="text-xs text-[#888B83]">
                    Delivery Rate ({data.kpis.email.totalSent} emails)
                  </div>
                  <div className="text-[11px] text-[#245746] mt-0.5">
                    Provider: {data.provider.mode}
                  </div>
                </div>
              </div>
            </AdminCard>

            <AdminCard>
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-admin-serif text-lg font-semibold text-[#183D32]">Top Products</h3>
                <Link to="/admin/products" className="text-xs font-semibold text-[#245746] hover:underline">
                  View All →
                </Link>
              </div>
              <div className="space-y-3">
                {data.charts.bestSellingProducts.slice(0, 3).map((p: any) => (
                  <div key={p.productId} className="flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <img src={p.productImage} alt={p.productName} className="w-9 h-9 rounded-lg object-cover border border-[#E9E4D9]" />
                      <div className="truncate">
                        <div className="font-semibold text-[#252923] truncate">{p.productName}</div>
                        <div className="text-[#888B83]">{p.unitsSold} units sold</div>
                      </div>
                    </div>
                    <span className="font-bold text-[#183D32]">{formatINR(p.revenue)}</span>
                  </div>
                ))}
              </div>
            </AdminCard>

            <AdminCard>
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                  Upcoming Campaigns
                </h3>
                <Megaphone className="w-4 h-4 text-[#C8A96B]" />
              </div>
              {data.upcomingCampaigns.length === 0 ? (
                <div className="space-y-3">
                  <p className="text-xs text-[#888B83]">No scheduled festival campaigns queued.</p>
                  <Link
                    to="/admin/marketing"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-[#183D32] text-white"
                  >
                    <span>Manage Campaigns</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              ) : (
                <div className="space-y-3">
                  {data.upcomingCampaigns.map((c: any) => (
                    <div key={c.id} className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] text-xs">
                      <div className="font-semibold text-[#183D32]">{c.campaignName}</div>
                      <div className="text-[#888B83] flex items-center gap-1 mt-0.5">
                        <Calendar className="w-3 h-3" />
                        <span>{c.scheduledAt ? new Date(c.scheduledAt).toLocaleDateString('en-IN') : 'Draft'}</span>
                      </div>
                    </div>
                  ))}
                  <Link
                    to="/admin/marketing"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-[#183D32] text-white"
                  >
                    <span>Manage Campaigns</span>
                  </Link>
                </div>
              )}
            </AdminCard>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
