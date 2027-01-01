import {
  AlertTriangle,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileText,
  IndianRupee,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AdminCard, AdminModal, EmptyState } from '../AdminUI';
import { formatINR } from '../../../utils/priceCalculator';

export interface DailyPnlMetrics {
  totalOrders: number;
  activeOrdersCount: number;
  cancelledOrReturnedCount: number;
  totalUnitsSold: number;
  totalWeightGrams: number;
  totalWeightDisplay: string;
  grossSales: number;
  totalDiscounts: number;
  totalRefunds: number;
  netSales: number;
  gstCollected: number;
  shippingChargedToCustomers: number;
  cogs: number;
  grossProfit: number;
  totalExpenses: number;
  operatingExpenses: number;
  shippingExpenses: number;
  packagingExpenses: number;
  manualOrderLosses?: number;
  manualOrderLossCount?: number;
  expensesByCategory: Array<{ category: string; total: number }>;
  purchaseCosts: number;
  netProfit: number;
  profitMarginPct: number | null;
  grossMarginPct: number | null;
  hasNarrowItemFilter: boolean;
  incompleteData: {
    hasMissingCostData: boolean;
    incompleteCogsOrdersCount: number;
    missingCostProducts: string[];
    subsequentRefundAdjustedCount: number;
    subsequentRefundAdjustedOrders: Array<{
      orderNumber: string;
      refundAmount: number;
      refundDate: string;
    }>;
  };
}

interface DailyPnlSectionProps {
  selectedDate: string;
  todayDate: string;
  previousDate: string;
  nextDate: string;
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
  fullReportModalOpen: boolean;
  onToggleFullReportModal: (open: boolean) => void;
  onSelectDate: (nextDate: string) => void;
  exportDailyPdfUrl: string;
  onPreviewDailyPdf: () => void;
}

export default function DailyPnlSection({
  selectedDate,
  todayDate,
  previousDate,
  nextDate,
  dailyPnl,
  previousDayPnl,
  dayExpenseItems,
  dayOrderLossItems = [],
  fullReportModalOpen,
  onToggleFullReportModal,
  onSelectDate,
  exportDailyPdfUrl,
  onPreviewDailyPdf,
}: DailyPnlSectionProps) {
  const isLoss = dailyPnl.netProfit < 0;
  const isToday = selectedDate === todayDate;
  const revDiff = dailyPnl.netSales - previousDayPnl.netSales;
  const profitDiff = dailyPnl.netProfit - previousDayPnl.netProfit;

  const chartData = [
    { label: 'Gross Sales', value: dailyPnl.grossSales, fill: '#245746' },
    { label: 'Discounts', value: dailyPnl.totalDiscounts, fill: '#C8A96B' },
    { label: 'Refunds', value: dailyPnl.totalRefunds, fill: '#9E3D33' },
    { label: 'Net Sales', value: dailyPnl.netSales, fill: '#183D32' },
    { label: 'COGS', value: dailyPnl.cogs, fill: '#7A6340' },
    { label: 'Expenses', value: dailyPnl.totalExpenses, fill: '#B56357' },
    {
      label: dailyPnl.netProfit >= 0 ? 'Net Profit' : 'Net Loss',
      value: dailyPnl.netProfit,
      fill: dailyPnl.netProfit >= 0 ? '#183D32' : '#C65B50',
    },
  ];

  const hasActivity =
    dailyPnl.totalOrders > 0 || dailyPnl.totalExpenses > 0 || dailyPnl.totalRefunds > 0;

  return (
    <div className="space-y-4">
      {/* Daily Date Navigator Bar */}
      <AdminCard padding="p-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="font-admin-serif text-xl font-semibold text-[#183D32]">
                Daily Profit &amp; Loss
              </h2>
              <span className="px-2.5 py-0.5 rounded-full text-xs font-medium bg-[#FAF7EF] border border-[#E9E4D9] text-[#5C6058]">
                IST (Asia/Kolkata)
              </span>
            </div>
            <p className="text-xs text-[#6F746C] mt-0.5">
              Inspect revenue, cost of goods sold, operating expenses, and net profit for any calendar date.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-xl border border-[#E9E4D9] bg-[#F8F6F0] p-1 gap-1">
              <button
                type="button"
                onClick={() => onSelectDate(previousDate)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#183D32] hover:bg-white cursor-pointer transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                title={`Previous Day (${previousDate})`}
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Previous Day</span>
              </button>

              <div className="relative flex items-center">
                <Calendar className="w-3.5 h-3.5 text-[#8F6C2B] absolute left-2.5 pointer-events-none" />
                <input
                  type="date"
                  aria-label="Daily P&L date"
                  value={selectedDate}
                  onChange={e => e.target.value && onSelectDate(e.target.value)}
                  className="pl-8 pr-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-xs font-semibold text-[#183D32] focus:outline-none focus:border-[#183D32]"
                />
              </div>

              <button
                type="button"
                onClick={() => onSelectDate(nextDate)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium text-[#183D32] hover:bg-white cursor-pointer transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                title={`Next Day (${nextDate})`}
              >
                <span>Next Day</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => onSelectDate(todayDate)}
              disabled={isToday}
              className={`px-3 py-2 rounded-xl text-xs font-semibold border cursor-pointer transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                isToday
                  ? 'bg-[#E7F3EE] border-[#B7DEC9] text-[#183D32] opacity-80 cursor-default'
                  : 'bg-white border-[#E9E4D9] text-[#183D32] hover:bg-[#FAF7EF]'
              }`}
            >
              Today
            </button>

            <button
              type="button"
              onClick={() => onToggleFullReportModal(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#183D32] hover:bg-[#245746] text-white cursor-pointer transition-colors duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
            >
              <FileText className="w-3.5 h-3.5 text-[#C8A96B]" />
              <span>View Full Daily P&amp;L Report</span>
            </button>

            <button
              type="button"
              onClick={onPreviewDailyPdf}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-white border border-[#E9E4D9] text-[#183D32] hover:bg-[#F8F6F0] cursor-pointer"
              title="Preview Daily P&L PDF"
            >
              <Eye className="w-3.5 h-3.5 text-[#C8A96B]" />
              <span>PDF</span>
            </button>
          </div>
        </div>

        {/* Incomplete Cost / Subsequent Refund Alerts */}
        {(dailyPnl.incompleteData.hasMissingCostData ||
          dailyPnl.incompleteData.subsequentRefundAdjustedCount > 0 ||
          dailyPnl.hasNarrowItemFilter) && (
          <div className="mt-3 space-y-2">
            {dailyPnl.incompleteData.hasMissingCostData && (
              <div className="rounded-xl border border-[#E5C98E] bg-[#FAF3E3] px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-[#6B4F1D]">
                <AlertTriangle className="w-4 h-4 shrink-0 text-[#8F6C2B] mt-0.5" />
                <div>
                  <span className="font-semibold">Incomplete Cost Data Detected:</span>{' '}
                  {dailyPnl.incompleteData.incompleteCogsOrdersCount} active order(s) lack recorded unit purchase cost
                  {dailyPnl.incompleteData.missingCostProducts.length > 0
                    ? ` (${dailyPnl.incompleteData.missingCostProducts.slice(0, 4).join(', ')})`
                    : ''}
                  . Gross profit excludes unrecorded COGS rather than estimating synthetic margins.
                </div>
              </div>
            )}
            {dailyPnl.incompleteData.subsequentRefundAdjustedCount > 0 && (
              <div className="rounded-xl border border-[#E9E4D9] bg-[#F8F6F0] px-3.5 py-2 text-xs text-[#5C6058]">
                Note: {dailyPnl.incompleteData.subsequentRefundAdjustedCount} order(s) from {selectedDate} include refunds processed on a subsequent date; net sales reflect those settled adjustments accurately.
              </div>
            )}
            {dailyPnl.hasNarrowItemFilter && (
              <div className="rounded-xl border border-[#E9E4D9] bg-[#F8F6F0] px-3.5 py-2 text-xs text-[#5C6058]">
                Item/Customer Filter Active: Operating expenses reflect store-level expenses logged on {selectedDate} and are not prorated across individual SKUs.
              </div>
            )}
          </div>
        )}
      </AdminCard>

      {/* Daily P&L Core Metrics Strip + Chart */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Daily Ledger Summary Panel */}
        <AdminCard className="lg:col-span-6 space-y-4">
          <div className="flex items-center justify-between border-b border-[#E9E4D9] pb-3">
            <div>
              <h3 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                Financial Snapshot · {selectedDate}
              </h3>
              <p className="text-xs text-[#888B83]">
                {dailyPnl.activeOrdersCount} active orders ({dailyPnl.cancelledOrReturnedCount} cancelled/returned) ·{' '}
                {dailyPnl.totalUnitsSold} units ({dailyPnl.totalWeightDisplay})
              </p>
            </div>
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold border ${
                !hasActivity
                  ? 'bg-[#F8F6F0] text-[#5C6058] border-[#E9E4D9]'
                  : isLoss
                    ? 'bg-[#FCECEB] text-[#9E3D33] border-[#F2C3BE]'
                    : 'bg-[#E7F3EE] text-[#183D32] border-[#B7DEC9]'
              }`}
            >
              {!hasActivity ? (
                <span>No Activity</span>
              ) : isLoss ? (
                <>
                  <TrendingDown className="w-3.5 h-3.5" />
                  <span>Loss Day</span>
                </>
              ) : (
                <>
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>Profitable Day</span>
                </>
              )}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]">
              <div className="text-[#888B83]">Gross Sales</div>
              <div className="text-base font-bold text-[#183D32] tabular-nums mt-0.5">
                {formatINR(dailyPnl.grossSales)}
              </div>
              <div className="text-[11px] text-[#888B83] mt-0.5">
                Disc -{formatINR(dailyPnl.totalDiscounts)}
                {Number(dailyPnl.manualOrderLosses || 0) > 0 && (
                  <span className="text-[#9E3D33] font-medium">
                    {' '}· Loss -{formatINR(Number(dailyPnl.manualOrderLosses))}
                  </span>
                )}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]">
              <div className="text-[#888B83]">Net Sales</div>
              <div className="text-base font-bold text-[#183D32] tabular-nums mt-0.5">
                {formatINR(dailyPnl.netSales)}
              </div>
              <div className="text-[11px] text-[#888B83] mt-0.5">
                vs prev day: {revDiff >= 0 ? `+${formatINR(revDiff)}` : `-${formatINR(Math.abs(revDiff))}`}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]">
              <div className="text-[#888B83]">Cost of Goods (COGS)</div>
              <div className="text-base font-bold text-[#252923] tabular-nums mt-0.5">
                {formatINR(dailyPnl.cogs)}
              </div>
              <div className="text-[11px] text-[#888B83] mt-0.5">
                Refunds -{formatINR(dailyPnl.totalRefunds)}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#FAF7EF] border border-[#E9E4D9]">
              <div className="text-[#888B83]">Gross Profit</div>
              <div
                className={`text-base font-bold tabular-nums mt-0.5 ${
                  dailyPnl.grossProfit >= 0 ? 'text-[#183D32]' : 'text-[#9E3D33]'
                }`}
              >
                {formatINR(dailyPnl.grossProfit)}
              </div>
              <div className="text-[11px] text-[#888B83] mt-0.5">
                Margin {dailyPnl.grossMarginPct !== null ? `${dailyPnl.grossMarginPct}%` : '—'}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]">
              <div className="text-[#888B83]">Total Day Expenses</div>
              <div className="text-base font-bold text-[#9E3D33] tabular-nums mt-0.5">
                {formatINR(dailyPnl.totalExpenses)}
              </div>
              <div className="text-[11px] text-[#888B83] mt-0.5">
                Ship {formatINR(dailyPnl.shippingExpenses)} · Pkg {formatINR(dailyPnl.packagingExpenses)}
              </div>
            </div>

            <div
              className={`p-3 rounded-xl border ${
                isLoss
                  ? 'bg-[#FCECEB] border-[#F2C3BE]'
                  : 'bg-[#E7F3EE] border-[#B7DEC9]'
              }`}
            >
              <div className={isLoss ? 'text-[#9E3D33]' : 'text-[#245746]'}>
                Net Profit / Loss
              </div>
              <div
                className={`text-base font-bold tabular-nums mt-0.5 ${
                  isLoss ? 'text-[#9E3D33]' : 'text-[#183D32]'
                }`}
              >
                {formatINR(dailyPnl.netProfit)}
              </div>
              <div className="text-[11px] text-[#5C6058] mt-0.5">
                vs prev: {profitDiff >= 0 ? `+${formatINR(profitDiff)}` : `-${formatINR(Math.abs(profitDiff))}`}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E9E4D9] text-xs text-[#6F746C]">
            <span>
              Profit Margin:{' '}
              <strong className={isLoss ? 'text-[#9E3D33]' : 'text-[#183D32]'}>
                {dailyPnl.profitMarginPct !== null ? `${dailyPnl.profitMarginPct}%` : 'N/A'}
              </strong>
            </span>
            <span>
              GST Collected (Pass-through): <strong>{formatINR(dailyPnl.gstCollected)}</strong>
            </span>
            <span>
              Stock POs Placed: <strong>{formatINR(dailyPnl.purchaseCosts)}</strong>
            </span>
          </div>
        </AdminCard>

        {/* Daily P&L Chart */}
        <AdminCard className="lg:col-span-6">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                Daily Financial Breakdown
              </h3>
              <p className="text-xs text-[#888B83]">
                Sales, deductions, COGS, expenses, and resulting net profit for {selectedDate}
              </p>
            </div>
            <a
              href={exportDailyPdfUrl}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-xs font-medium text-[#183D32] hover:bg-[#EFECE4]"
            >
              <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
              <span>Export PDF</span>
            </a>
          </div>

          {!hasActivity ? (
            <EmptyState
              icon={IndianRupee}
              title={`No transactions on ${selectedDate}`}
              description="Select another calendar date below or use Previous Day to inspect historical P&L days."
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E9E4D9" />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#5C6058' }} />
                  <YAxis tick={{ fontSize: 11, fill: '#888B83' }} />
                  <Tooltip
                    formatter={(val: any) => formatINR(Number(val || 0))}
                    contentStyle={{
                      backgroundColor: '#FFFFFF',
                      borderColor: '#E9E4D9',
                      borderRadius: '12px',
                      fontSize: '12px',
                    }}
                  />
                  <Bar dataKey="value" radius={[6, 6, 0, 0]}>
                    {chartData.map((entry, idx) => (
                      <Cell key={idx} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </AdminCard>
      </div>

      {/* Full Daily P&L Report Modal */}
      <AdminModal
        open={fullReportModalOpen}
        onClose={() => onToggleFullReportModal(false)}
        title={`Full Daily P&L Statement — ${selectedDate}`}
        subtitle={`Complete accrual-aligned ledger (${BUSINESS_TIMEZONE_LABEL})`}
        maxWidth="max-w-3xl"
      >
        <div className="space-y-5 text-xs">
          <div className="overflow-x-auto rounded-xl border border-[#E9E4D9]">
            <table className="w-full text-left">
              <thead>
                <tr className="bg-[#F8F6F0] border-b border-[#E9E4D9] text-[#5C6058]">
                  <th className="py-2.5 px-3 font-semibold">Accounting Line</th>
                  <th className="py-2.5 px-3 font-semibold">Calculation / Basis</th>
                  <th className="py-2.5 px-3 font-semibold text-right">Amount / Metric</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFECE4]">
                <tr>
                  <td className="py-2.5 px-3 font-medium text-[#252923]">Total Orders &amp; Units</td>
                  <td className="py-2.5 px-3 text-[#6F746C]">
                    {dailyPnl.activeOrdersCount} active / {dailyPnl.cancelledOrReturnedCount} cancelled or returned
                  </td>
                  <td className="py-2.5 px-3 text-right font-semibold tabular-nums">
                    {dailyPnl.totalUnitsSold} units ({dailyPnl.totalWeightDisplay})
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-medium text-[#252923]">Gross Sales</td>
                  <td className="py-2.5 px-3 text-[#6F746C]">
                    Active order item subtotals + shipping charged ({formatINR(dailyPnl.shippingChargedToCustomers)})
                  </td>
                  <td className="py-2.5 px-3 text-right font-semibold tabular-nums">
                    {formatINR(dailyPnl.grossSales)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-medium text-[#9E3D33]">Less: Discounts</td>
                  <td className="py-2.5 px-3 text-[#6F746C]">Coupons &amp; promotional discounts</td>
                  <td className="py-2.5 px-3 text-right font-semibold text-[#9E3D33] tabular-nums">
                    -{formatINR(dailyPnl.totalDiscounts)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-medium text-[#9E3D33]">Less: Refunds &amp; Returns</td>
                  <td className="py-2.5 px-3 text-[#6F746C]">Recorded refunds for orders on {selectedDate}</td>
                  <td className="py-2.5 px-3 text-right font-semibold text-[#9E3D33] tabular-nums">
                    -{formatINR(dailyPnl.totalRefunds)}
                  </td>
                </tr>
                <tr className="bg-[#F8F6F0]">
                  <td className="py-2.5 px-3 font-bold text-[#183D32]">Net Sales (excl. Tax)</td>
                  <td className="py-2.5 px-3 text-[#5C6058]">Gross Sales - Discounts - Refunds</td>
                  <td className="py-2.5 px-3 text-right font-bold text-[#183D32] tabular-nums">
                    {formatINR(dailyPnl.netSales)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-medium text-[#9E3D33]">Less: Cost of Goods Sold (COGS)</td>
                  <td className="py-2.5 px-3 text-[#6F746C]">Order item purchase cost basis</td>
                  <td className="py-2.5 px-3 text-right font-semibold text-[#9E3D33] tabular-nums">
                    -{formatINR(dailyPnl.cogs)}
                  </td>
                </tr>
                <tr className="bg-[#FAF7EF]">
                  <td className="py-2.5 px-3 font-bold text-[#183D32]">Gross Profit</td>
                  <td className="py-2.5 px-3 text-[#5C6058]">
                    Net Sales - COGS ({dailyPnl.grossMarginPct !== null ? `${dailyPnl.grossMarginPct}%` : 'N/A'})
                  </td>
                  <td className="py-2.5 px-3 text-right font-bold text-[#183D32] tabular-nums">
                    {formatINR(dailyPnl.grossProfit)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-medium text-[#9E3D33]">Less: Operating Expenses (General)</td>
                  <td className="py-2.5 px-3 text-[#6F746C]">Rent, salaries, marketing, sampling, utilities</td>
                  <td className="py-2.5 px-3 text-right font-semibold text-[#9E3D33] tabular-nums">
                    -{formatINR(dailyPnl.operatingExpenses)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-medium text-[#9E3D33]">Less: Shipping Expenses (Business-Borne)</td>
                  <td className="py-2.5 px-3 text-[#6F746C]">Courier/freight entries from Expense ledger</td>
                  <td className="py-2.5 px-3 text-right font-semibold text-[#9E3D33] tabular-nums">
                    -{formatINR(dailyPnl.shippingExpenses)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-medium text-[#9E3D33]">Less: Packaging Expenses</td>
                  <td className="py-2.5 px-3 text-[#6F746C]">Packaging entries from Expense ledger</td>
                  <td className="py-2.5 px-3 text-right font-semibold text-[#9E3D33] tabular-nums">
                    -{formatINR(dailyPnl.packagingExpenses)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 font-medium text-[#9E3D33]">Less: Manual Order Losses</td>
                  <td className="py-2.5 px-3 text-[#6F746C]">
                    Recorded P&amp;L order losses with notes ({dailyPnl.manualOrderLossCount || 0} order(s))
                  </td>
                  <td className="py-2.5 px-3 text-right font-semibold text-[#9E3D33] tabular-nums">
                    -{formatINR(dailyPnl.manualOrderLosses || 0)}
                  </td>
                </tr>
                <tr className={isLoss ? 'bg-[#FCECEB]' : 'bg-[#E7F3EE]'}>
                  <td className={`py-3 px-3 font-bold ${isLoss ? 'text-[#9E3D33]' : 'text-[#183D32]'}`}>
                    Net Profit / Loss
                  </td>
                  <td className="py-3 px-3 text-[#5C6058]">
                    Gross Profit - Total Expenses (Margin:{' '}
                    {dailyPnl.profitMarginPct !== null ? `${dailyPnl.profitMarginPct}%` : 'N/A'})
                  </td>
                  <td
                    className={`py-3 px-3 text-right font-bold text-sm tabular-nums ${
                      isLoss ? 'text-[#9E3D33]' : 'text-[#183D32]'
                    }`}
                  >
                    {formatINR(dailyPnl.netProfit)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 text-[#5C6058]">Memo: GST Collected</td>
                  <td className="py-2.5 px-3 text-[#888B83]">Output tax pass-through liability</td>
                  <td className="py-2.5 px-3 text-right font-medium tabular-nums">
                    {formatINR(dailyPnl.gstCollected)}
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 px-3 text-[#5C6058]">Memo: Stock Purchases Recorded</td>
                  <td className="py-2.5 px-3 text-[#888B83]">Supplier POs (capitalized inventory; excluded from OpEx)</td>
                  <td className="py-2.5 px-3 text-right font-medium tabular-nums">
                    {formatINR(dailyPnl.purchaseCosts)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {dayOrderLossItems.length > 0 && (
            <div className="space-y-2">
              <h4 className="font-semibold text-[#9E3D33]">
                Itemized Manual Order Losses on {selectedDate} ({dayOrderLossItems.length})
              </h4>
              <div className="rounded-xl border border-[#E5B8B3] bg-[#FCECEB]/40 divide-y divide-[#F2D2CE]">
                {dayOrderLossItems.map(loss => (
                  <div key={loss.orderId} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-[#183D32]">#{loss.orderNumber}</span>
                      <span className="ml-2 text-[#252923] font-medium">{loss.customerName}</span>
                      <div className="text-[11px] text-[#6F746C]">Note: {loss.notes}</div>
                    </div>
                    <span className="font-bold text-[#9E3D33] tabular-nums shrink-0">
                      -{formatINR(loss.amount)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {dayExpenseItems.length > 0 && (
            <div className="space-y-2">
              <h4 className="font-semibold text-[#183D32]">
                Itemized Expenses on {selectedDate} ({dayExpenseItems.length})
              </h4>
              <div className="rounded-xl border border-[#E9E4D9] divide-y divide-[#EFECE4]">
                {dayExpenseItems.map(exp => (
                  <div key={exp.id} className="px-3 py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-[#252923]">{exp.title}</span>
                      <span className="ml-2 px-2 py-0.5 rounded-full bg-[#FAF7EF] border border-[#E9E4D9] text-[10px] font-medium text-[#5C6058]">
                        {exp.category}
                      </span>
                      {exp.vendor && (
                        <span className="ml-2 text-[#888B83]">· {exp.vendor}</span>
                      )}
                    </div>
                    <span className="font-semibold text-[#9E3D33] tabular-nums">
                      {formatINR(exp.amount)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <a
              href={exportDailyPdfUrl}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#183D32] text-white font-semibold hover:bg-[#245746]"
            >
              <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
              <span>Download Daily P&amp;L PDF</span>
            </a>
          </div>
        </div>
      </AdminModal>
    </div>
  );
}

const BUSINESS_TIMEZONE_LABEL = 'Asia/Kolkata';
