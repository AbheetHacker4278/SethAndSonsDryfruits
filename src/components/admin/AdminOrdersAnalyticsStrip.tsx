import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Globe,
  IndianRupee,
  LayoutGrid,
  MapPin,
  ShoppingCart,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { AdminOrdersAnalytics } from '../../services/api';
import { formatINR } from '../../utils/priceCalculator';

export type OrderSourceTab = 'all' | 'SURAT' | 'NON_SURAT';

interface AdminOrdersAnalyticsStripProps {
  analytics: AdminOrdersAnalytics | null;
  loading: boolean;
  activeTab: OrderSourceTab;
  onTabChange: (tab: OrderSourceTab) => void;
  datePreset: string;
  onDatePresetChange: (preset: string) => void;
}

function MiniSparkline({
  values,
  stroke,
  fill,
}: {
  values: number[];
  stroke: string;
  fill: string;
}) {
  const safeVals = values.length > 1 ? values : [0, 0, 0, 0, 0, 0, 0];
  const max = Math.max(1, ...safeVals);
  const w = 88;
  const h = 30;
  const stepX = w / Math.max(1, safeVals.length - 1);

  const pts = safeVals.map((v, i) => {
    const x = Number((i * stepX).toFixed(1));
    const y = Number((h - 4 - (v / max) * (h - 8)).toFixed(1));
    return `${x},${y}`;
  });
  const linePath = `M ${pts.join(' L ')}`;
  const areaPath = `${linePath} L ${w},${h} L 0,${h} Z`;

  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      fill="none"
      aria-hidden="true"
      className="shrink-0 overflow-visible"
    >
      <path d={areaPath} fill={fill} opacity={0.55} />
      <path
        d={linePath}
        stroke={stroke}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function TrendBadge({ pct }: { pct: number | null }) {
  if (pct === null || Number.isNaN(pct)) return null;
  const positive = pct >= 0;
  return (
    <span
      className={`inline-flex items-center gap-0.5 text-[11px] font-semibold ${
        positive ? 'text-[#187A4B]' : 'text-[#C65B50]'
      }`}
    >
      {positive ? (
        <TrendingUp className="w-3 h-3" aria-hidden="true" />
      ) : (
        <TrendingDown className="w-3 h-3" aria-hidden="true" />
      )}
      <span>{`${positive ? '+' : ''}${pct}%`}</span>
    </span>
  );
}

export default function AdminOrdersAnalyticsStrip({
  analytics,
  loading,
  activeTab,
  onTabChange,
  datePreset,
  onDatePresetChange,
}: AdminOrdersAnalyticsStripProps) {
  const tabCounts = analytics?.tabCounts ?? { all: 0, surat: 0, nonSurat: 0 };
  const totalOrders = analytics?.totalOrders ?? 0;
  const deliveredOrders = analytics?.deliveredOrders ?? 0;
  const pendingOrders = analytics?.pendingOrders ?? 0;
  const totalRevenue = analytics?.totalRevenue ?? 0;
  const breakdown = analytics?.breakdown ?? {
    surat: { count: 0, revenue: 0 },
    nonSurat: { count: 0, revenue: 0 },
  };
  const trends = analytics?.trends ?? {
    totalOrdersPct: null,
    deliveredPct: null,
    pendingPct: null,
    revenuePct: null,
  };
  const sparklines = analytics?.sparklines ?? {
    total: [0, 0, 0, 0, 0, 0, 0],
    delivered: [0, 0, 0, 0, 0, 0, 0],
    pending: [0, 0, 0, 0, 0, 0, 0],
    revenue: [0, 0, 0, 0, 0, 0, 0],
  };

  const tabs: Array<{
    id: OrderSourceTab;
    title: string;
    subtitle: string;
    count: number;
    icon: typeof LayoutGrid;
  }> = [
    {
      id: 'all',
      title: 'All Orders',
      subtitle: 'Both Surat & Non-Surat',
      count: tabCounts.all,
      icon: LayoutGrid,
    },
    {
      id: 'SURAT',
      title: 'Surat Orders',
      subtitle: 'Local Fulfillment',
      count: tabCounts.surat,
      icon: MapPin,
    },
    {
      id: 'NON_SURAT',
      title: 'Non-Surat Orders',
      subtitle: 'Outside Surat',
      count: tabCounts.nonSurat,
      icon: Globe,
    },
  ];

  return (
    <div className="space-y-4">
      {/* Three Primary Views + Date Window Control */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Order source management views"
          className="inline-flex flex-wrap items-center gap-2 bg-white/85 border border-[#E5DEC9] rounded-2xl p-1.5 shadow-2xs"
        >
          {tabs.map(tab => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onTabChange(tab.id)}
                className={`flex items-center gap-2.5 px-4 py-2 rounded-xl text-left transition-all cursor-pointer ${
                  active
                    ? 'bg-[#183D32] text-white shadow-sm'
                    : 'text-[#3C423A] hover:bg-[#FAF7EF]'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${active ? 'text-[#C8A96B]' : 'text-[#5C6058]'}`}
                  aria-hidden="true"
                />
                <div className="leading-tight">
                  <div className="flex items-center gap-1.5 text-xs font-semibold">
                    <span>{tab.title}</span>
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${
                        active
                          ? 'bg-white/15 text-[#F6E8C6]'
                          : 'bg-[#F3EEE2] text-[#183D32]'
                      }`}
                    >
                      {tab.count}
                    </span>
                  </div>
                  <div
                    className={`text-[10px] ${
                      active ? 'text-[#D6E5DD]' : 'text-[#7B7E76]'
                    }`}
                  >
                    {tab.subtitle}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {(analytics?.pendingNonSuratRequestsCount ?? 0) > 0 && (
            <Link
              to="/admin/inventory/non-surat-requests"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#FAF3E3] border border-[#E5D3A8] text-[#8F6C2B] hover:bg-[#F4E9CF] text-xs font-semibold transition-colors"
              title="Review unconverted Non-Surat availability requests"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {analytics!.pendingNonSuratRequestsCount} Pre-Order Non-Surat Request
                {analytics!.pendingNonSuratRequestsCount === 1 ? '' : 's'}
              </span>
            </Link>
          )}

          <div className="inline-flex items-center gap-2 bg-white border border-[#E5DEC9] rounded-xl px-3 py-2 shadow-2xs">
            <Clock className="w-3.5 h-3.5 text-[#8F6C2B]" aria-hidden="true" />
            <label htmlFor="orders-header-date-range" className="sr-only">
              Analytics Date Range
            </label>
            <select
              id="orders-header-date-range"
              value={datePreset}
              onChange={e => onDatePresetChange(e.target.value)}
              className="bg-transparent text-xs font-semibold text-[#183D32] focus:outline-none cursor-pointer"
            >
              <option value="all">All Time</option>
              <option value="today">Today</option>
              <option value="yesterday">Yesterday</option>
              <option value="last_7">Last 7 Days</option>
              <option value="last_30">Last 30 Days</option>
              <option value="this_month">This Month</option>
              <option value="prev_month">Previous Month</option>
              <option value="custom">Custom Range</option>
            </select>
          </div>
        </div>
      </div>

      {/* Four Order Analytics Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Card 1: Total Orders */}
        <div className="rounded-2xl bg-white border border-[#E9E4D9] p-4 shadow-xs hover:shadow-sm transition-shadow">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-full bg-[#E7F3EE] border border-[#CDE6DA] flex items-center justify-center shrink-0">
                <ShoppingCart className="w-4 h-4 text-[#183D32]" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-bold text-[#183D32] tabular-nums">
                    {loading && !analytics ? '—' : totalOrders.toLocaleString('en-IN')}
                  </span>
                  <TrendBadge pct={trends.totalOrdersPct} />
                </div>
                <div className="text-xs font-medium text-[#5C6058]">Total Orders</div>
              </div>
            </div>
            <MiniSparkline values={sparklines.total} stroke="#2E8B57" fill="#DDF3E6" />
          </div>
          {activeTab === 'all' && (
            <div className="mt-2.5 pt-2 border-t border-[#F3EEE4] flex items-center justify-between text-[11px] text-[#6B6F66]">
              <span>Surat: <strong className="text-[#183D32]">{breakdown.surat.count}</strong></span>
              <span>Non-Surat: <strong className="text-[#8F6C2B]">{breakdown.nonSurat.count}</strong></span>
            </div>
          )}
        </div>

        {/* Card 2: Delivered Orders */}
        <div className="rounded-2xl bg-white border border-[#E9E4D9] p-4 shadow-xs hover:shadow-sm transition-shadow">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-full bg-[#E7F3EE] border border-[#CDE6DA] flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-4 h-4 text-[#187A4B]" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-bold text-[#183D32] tabular-nums">
                    {loading && !analytics ? '—' : deliveredOrders.toLocaleString('en-IN')}
                  </span>
                  <TrendBadge pct={trends.deliveredPct} />
                </div>
                <div className="text-xs font-medium text-[#5C6058]">Delivered Orders</div>
              </div>
            </div>
            <MiniSparkline values={sparklines.delivered} stroke="#187A4B" fill="#DCF4E6" />
          </div>
          <div className="mt-2.5 pt-2 border-t border-[#F3EEE4] flex items-center justify-between text-[11px] text-[#6B6F66]">
            <span>Fulfillment rate</span>
            <strong className="text-[#183D32] tabular-nums">
              {totalOrders > 0 ? `${Math.round((deliveredOrders / totalOrders) * 100)}%` : '0%'}
            </strong>
          </div>
        </div>

        {/* Card 3: Pending Orders */}
        <div className="rounded-2xl bg-white border border-[#E9E4D9] p-4 shadow-xs hover:shadow-sm transition-shadow">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-full bg-[#FAF3E3] border border-[#EEDDB3] flex items-center justify-center shrink-0">
                <Clock className="w-4 h-4 text-[#B88228]" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-2xl font-bold text-[#183D32] tabular-nums">
                    {loading && !analytics ? '—' : pendingOrders.toLocaleString('en-IN')}
                  </span>
                  <TrendBadge pct={trends.pendingPct} />
                </div>
                <div className="text-xs font-medium text-[#5C6058]">Pending Action</div>
              </div>
            </div>
            <MiniSparkline values={sparklines.pending} stroke="#D4943A" fill="#FCEFD9" />
          </div>
          <div className="mt-2.5 pt-2 border-t border-[#F3EEE4] flex items-center justify-between text-[11px] text-[#6B6F66]">
            <span>Paid vs Unpaid</span>
            <span>
              <strong className="text-[#187A4B]">{analytics?.paidCount ?? 0}</strong> /{' '}
              <strong className="text-[#8F6C2B]">{analytics?.pendingPaymentCount ?? 0}</strong>
            </span>
          </div>
        </div>

        {/* Card 4: Total Revenue */}
        <div className="rounded-2xl bg-white border border-[#E9E4D9] p-4 shadow-xs hover:shadow-sm transition-shadow">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-full bg-[#EFEBF9] border border-[#DED5F2] flex items-center justify-center shrink-0">
                <IndianRupee className="w-4 h-4 text-[#6B48B8]" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xl sm:text-2xl font-bold text-[#183D32] tabular-nums truncate">
                    {loading && !analytics ? '—' : formatINR(totalRevenue)}
                  </span>
                  <TrendBadge pct={trends.revenuePct} />
                </div>
                <div className="text-xs font-medium text-[#5C6058]">Total Revenue</div>
              </div>
            </div>
            <MiniSparkline values={sparklines.revenue} stroke="#7A52C7" fill="#EAE2FA" />
          </div>
          {activeTab === 'all' && (
            <div className="mt-2.5 pt-2 border-t border-[#F3EEE4] flex items-center justify-between text-[11px] text-[#6B6F66] gap-2">
              <span className="truncate">
                Surat: <strong className="text-[#183D32]">{formatINR(breakdown.surat.revenue)}</strong>
              </span>
              <span className="truncate">
                Non-Surat: <strong className="text-[#8F6C2B]">{formatINR(breakdown.nonSurat.revenue)}</strong>
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
