import { useState } from 'react';
import {
  ArrowLeftRight,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  Search,
} from 'lucide-react';
import { AdminCard, EmptyState, LoadingSkeleton } from '../AdminUI';
import { formatINR } from '../../../utils/priceCalculator';

export interface HistoricalDayRow {
  date: string;
  ordersCount: number;
  activeOrdersCount: number;
  unitsSold: number;
  grossSales: number;
  discounts: number;
  refunds: number;
  netSales: number;
  cogs: number;
  grossProfit: number;
  expenses: number;
  netProfit: number;
  profitMarginPct: number | null;
  indicator: 'profit' | 'loss' | 'no_sales' | 'incomplete';
  hasMissingCostData: boolean;
}

export interface HistoricalPnlPayload {
  timezone: string;
  month: string;
  range: { from: string; to: string };
  monthlySummary: {
    netSales: number;
    cogs: number;
    totalExpenses: number;
    netProfit: number;
    profitableDays: number;
    lossDays: number;
    incompleteDays: number;
    activeTradingDays: number;
  };
  calendarDays: HistoricalDayRow[];
  rows: HistoricalDayRow[];
}

export interface CompareDatesPayload {
  dateA: { date: string; pnl: any };
  dateB: { date: string; pnl: any };
  variance: {
    revenueDiff: number;
    revenueDiffPct: number | null;
    cogsDiff: number;
    expensesDiff: number;
    netProfitDiff: number;
    netProfitDiffPct: number | null;
    ordersDiff: number;
  };
}

interface HistoricalPnlCalendarSectionProps {
  historical: HistoricalPnlPayload | null;
  loading: boolean;
  month: string;
  selectedDate: string;
  search: string;
  onSearchChange: (val: string) => void;
  onMonthChange: (nextMonth: string) => void;
  onSelectDate: (date: string) => void;
  onCompareDates: (dateA: string, dateB: string) => Promise<CompareDatesPayload>;
  exportHistoricalPdfUrl: string;
  onPreviewHistoricalPdf: () => void;
  onExportHistoricalCsv: () => void;
}

function shiftMonth(ym: string, delta: number): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 1));
  return d.toISOString().slice(0, 7);
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export default function HistoricalPnlCalendarSection({
  historical,
  loading,
  month,
  selectedDate,
  search,
  onSearchChange,
  onMonthChange,
  onSelectDate,
  onCompareDates,
  exportHistoricalPdfUrl,
  onPreviewHistoricalPdf,
  onExportHistoricalCsv,
}: HistoricalPnlCalendarSectionProps) {
  const [dateA, setDateA] = useState(selectedDate);
  const [dateB, setDateB] = useState(() => {
    const ms = Date.parse(`${selectedDate}T00:00:00Z`);
    return Number.isNaN(ms) ? selectedDate : new Date(ms - 86_400_000).toISOString().slice(0, 10);
  });
  const [comparison, setComparison] = useState<CompareDatesPayload | null>(null);
  const [comparing, setComparing] = useState(false);

  const handleRunCompare = async () => {
    if (!dateA || !dateB) return;
    setComparing(true);
    try {
      const res = await onCompareDates(dateA, dateB);
      setComparison(res);
    } finally {
      setComparing(false);
    }
  };

  // Determine weekday offset (Mon=0 .. Sun=6) for first day of calendar month
  const firstDayWeekdayOffset = (() => {
    const first = `${month}-01`;
    const d = new Date(`${first}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? 0 : (d.getUTCDay() + 6) % 7;
  })();

  const monthLabel = (() => {
    const [y, m] = month.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('en-IN', {
      month: 'long',
      year: 'numeric',
    });
  })();

  return (
    <div className="space-y-6">
      {/* Interactive Monthly P&L Calendar & Summary */}
      <AdminCard>
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-5">
          <div>
            <h2 className="font-admin-serif text-xl font-semibold text-[#183D32]">
              Historical Daily P&amp;L Calendar
            </h2>
            <p className="text-xs text-[#6F746C]">
              Click any date tile to load its full Daily P&amp;L breakdown, contributing products, and customer orders.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-xl border border-[#E9E4D9] bg-[#F8F6F0] p-1 gap-1">
              <button
                type="button"
                onClick={() => onMonthChange(shiftMonth(month, -1))}
                className="p-1.5 rounded-lg hover:bg-white text-[#183D32] cursor-pointer"
                title="Previous Month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-3 text-xs font-semibold text-[#183D32] min-w-[120px] text-center">
                {monthLabel}
              </span>
              <button
                type="button"
                onClick={() => onMonthChange(shiftMonth(month, 1))}
                className="p-1.5 rounded-lg hover:bg-white text-[#183D32] cursor-pointer"
                title="Next Month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={onPreviewHistoricalPdf}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#E9E4D9] text-xs font-semibold text-[#183D32] hover:bg-[#F8F6F0] cursor-pointer"
            >
              <Eye className="w-3.5 h-3.5 text-[#C8A96B]" />
              <span>Preview PDF</span>
            </button>
            <a
              href={exportHistoricalPdfUrl}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#183D32] text-white text-xs font-semibold hover:bg-[#245746]"
            >
              <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
              <span>Historical P&amp;L PDF</span>
            </a>
          </div>
        </div>

        {/* Monthly Summary Strip + Legend */}
        {historical && (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 mb-5 text-xs">
            <div className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]">
              <div className="text-[#888B83]">Month Net Sales</div>
              <div className="font-bold text-[#183D32] tabular-nums mt-0.5">
                {formatINR(historical.monthlySummary.netSales)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]">
              <div className="text-[#888B83]">Month COGS</div>
              <div className="font-bold text-[#252923] tabular-nums mt-0.5">
                {formatINR(historical.monthlySummary.cogs)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]">
              <div className="text-[#888B83]">Month Expenses</div>
              <div className="font-bold text-[#9E3D33] tabular-nums mt-0.5">
                {formatINR(historical.monthlySummary.totalExpenses)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#FAF7EF] border border-[#E9E4D9]">
              <div className="text-[#888B83]">Month Net Profit</div>
              <div
                className={`font-bold tabular-nums mt-0.5 ${
                  historical.monthlySummary.netProfit >= 0 ? 'text-[#183D32]' : 'text-[#9E3D33]'
                }`}
              >
                {formatINR(historical.monthlySummary.netProfit)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#E7F3EE] border border-[#B7DEC9]">
              <div className="text-[#245746]">Profitable Days</div>
              <div className="font-bold text-[#183D32] mt-0.5">
                {historical.monthlySummary.profitableDays} / {historical.monthlySummary.activeTradingDays} trading
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#FCECEB] border border-[#F2C3BE]">
              <div className="text-[#9E3D33]">Loss Days</div>
              <div className="font-bold text-[#9E3D33] mt-0.5">
                {historical.monthlySummary.lossDays} day{historical.monthlySummary.lossDays === 1 ? '' : 's'}
                {historical.monthlySummary.incompleteDays > 0
                  ? ` · ${historical.monthlySummary.incompleteDays} incomplete`
                  : ''}
              </div>
            </div>
          </div>
        )}

        {/* Calendar Legend */}
        <div className="flex flex-wrap items-center gap-4 text-[11px] text-[#5C6058] mb-3">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#245746]" />
            <span>Profitable Day</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#C65B50]" />
            <span>Loss Day</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#CFC9BA]" />
            <span>No Recorded Sales</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#7A7E78]" />
            <span>Incomplete Cost Data</span>
          </span>
        </div>

        {loading || !historical ? (
          <LoadingSkeleton rows={4} />
        ) : (
          <div className="grid grid-cols-7 gap-2 text-xs">
            {WEEKDAYS.map(w => (
              <div key={w} className="text-center font-semibold text-[11px] text-[#888B83] py-1">
                {w}
              </div>
            ))}

            {Array.from({ length: firstDayWeekdayOffset }).map((_, i) => (
              <div key={`empty-${i}`} className="h-20 rounded-xl bg-[#FAF9F5] border border-[#F1EDE4]" />
            ))}

            {historical.calendarDays.map(day => {
              const dayNum = day.date.slice(-2);
              const isSelected = day.date === selectedDate;

              let tileClasses =
                'bg-[#F8F6F0] border-[#E9E4D9] text-[#5C6058] hover:border-[#183D32]/50';
              if (day.indicator === 'profit') {
                tileClasses =
                  'bg-[#E7F3EE] border-[#B7DEC9] text-[#183D32] hover:border-[#183D32]';
              } else if (day.indicator === 'loss') {
                tileClasses =
                  'bg-[#FCECEB] border-[#F2C3BE] text-[#9E3D33] hover:border-[#9E3D33]';
              } else if (day.indicator === 'incomplete') {
                tileClasses =
                  'bg-[#EAEBE8] border-[#C9CBC5] text-[#4A4E48] hover:border-[#183D32]';
              }

              return (
                <button
                  key={day.date}
                  type="button"
                  onClick={() => onSelectDate(day.date)}
                  className={`h-20 p-2 rounded-xl border text-left flex flex-col justify-between cursor-pointer transition-all duration-200 ${tileClasses} ${
                    isSelected ? 'ring-2 ring-[#183D32] ring-offset-1' : ''
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <span className="font-bold text-xs">{dayNum}</span>
                    {day.ordersCount > 0 && (
                      <span className="text-[10px] opacity-80">{day.ordersCount} ord</span>
                    )}
                  </div>

                  <div>
                    {day.ordersCount > 0 || day.expenses > 0 ? (
                      <>
                        <div className="font-bold text-[11px] tabular-nums truncate">
                          {day.netProfit >= 0 ? `+${formatINR(day.netProfit)}` : formatINR(day.netProfit)}
                        </div>
                        <div className="text-[10px] opacity-75 truncate tabular-nums">
                          Rev {formatINR(day.netSales)}
                        </div>
                      </>
                    ) : (
                      <div className="text-[10px] opacity-60">No sales</div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </AdminCard>

      {/* Compare Two Dates + Historical Ledger Table */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Two-Date Comparison Tool */}
        <AdminCard className="lg:col-span-5 space-y-4">
          <div>
            <h3 className="font-admin-serif text-lg font-semibold text-[#183D32]">
              Compare Two Dates
            </h3>
            <p className="text-xs text-[#6F746C]">
              Inspect side-by-side revenue, COGS, expenses, and net profit variance.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
            <div>
              <label className="block text-[11px] font-medium text-[#6F746C] mb-1">Date A (Primary)</label>
              <input
                type="date"
                value={dateA}
                onChange={e => setDateA(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] text-[#183D32]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#6F746C] mb-1">Date B (Baseline)</label>
              <input
                type="date"
                value={dateB}
                onChange={e => setDateB(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] text-[#183D32]"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={comparing || !dateA || !dateB}
            onClick={() => void handleRunCompare()}
            className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
          >
            <ArrowLeftRight className="w-3.5 h-3.5 text-[#C8A96B]" />
            <span>{comparing ? 'Comparing...' : 'Compare Selected Dates'}</span>
          </button>

          {comparison && (
            <div className="rounded-xl border border-[#E9E4D9] overflow-hidden text-xs">
              <table className="w-full text-left">
                <thead>
                  <tr className="bg-[#F8F6F0] border-b border-[#E9E4D9] text-[11px] text-[#5C6058]">
                    <th className="py-2 px-3">Metric</th>
                    <th className="py-2 px-2 text-right">{comparison.dateA.date}</th>
                    <th className="py-2 px-2 text-right">{comparison.dateB.date}</th>
                    <th className="py-2 px-3 text-right">Diff</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFECE4] tabular-nums">
                  <tr>
                    <td className="py-2 px-3 font-medium">Net Sales</td>
                    <td className="py-2 px-2 text-right font-semibold">{formatINR(comparison.dateA.pnl.netSales)}</td>
                    <td className="py-2 px-2 text-right">{formatINR(comparison.dateB.pnl.netSales)}</td>
                    <td className={`py-2 px-3 text-right font-semibold ${comparison.variance.revenueDiff >= 0 ? 'text-[#183D32]' : 'text-[#9E3D33]'}`}>
                      {comparison.variance.revenueDiff >= 0 ? '+' : ''}
                      {formatINR(comparison.variance.revenueDiff)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-medium">COGS</td>
                    <td className="py-2 px-2 text-right">{formatINR(comparison.dateA.pnl.cogs)}</td>
                    <td className="py-2 px-2 text-right">{formatINR(comparison.dateB.pnl.cogs)}</td>
                    <td className="py-2 px-3 text-right">
                      {comparison.variance.cogsDiff >= 0 ? '+' : ''}
                      {formatINR(comparison.variance.cogsDiff)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-medium">Expenses</td>
                    <td className="py-2 px-2 text-right">{formatINR(comparison.dateA.pnl.totalExpenses)}</td>
                    <td className="py-2 px-2 text-right">{formatINR(comparison.dateB.pnl.totalExpenses)}</td>
                    <td className="py-2 px-3 text-right">
                      {comparison.variance.expensesDiff >= 0 ? '+' : ''}
                      {formatINR(comparison.variance.expensesDiff)}
                    </td>
                  </tr>
                  <tr className="bg-[#FAF7EF] font-bold">
                    <td className="py-2 px-3 text-[#183D32]">Net Profit</td>
                    <td className="py-2 px-2 text-right">{formatINR(comparison.dateA.pnl.netProfit)}</td>
                    <td className="py-2 px-2 text-right">{formatINR(comparison.dateB.pnl.netProfit)}</td>
                    <td className={`py-2 px-3 text-right ${comparison.variance.netProfitDiff >= 0 ? 'text-[#183D32]' : 'text-[#9E3D33]'}`}>
                      {comparison.variance.netProfitDiff >= 0 ? '+' : ''}
                      {formatINR(comparison.variance.netProfitDiff)}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 px-3 font-medium">Active Orders</td>
                    <td className="py-2 px-2 text-right">{comparison.dateA.pnl.activeOrdersCount}</td>
                    <td className="py-2 px-2 text-right">{comparison.dateB.pnl.activeOrdersCount}</td>
                    <td className="py-2 px-3 text-right">
                      {comparison.variance.ordersDiff >= 0 ? '+' : ''}
                      {comparison.variance.ordersDiff}
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </AdminCard>

        {/* Searchable Historical Daily P&L Table */}
        <AdminCard className="lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                Historical Daily P&amp;L Ledger
              </h3>
              <p className="text-xs text-[#6F746C]">
                All trading or expense days in {monthLabel}. Click any row to inspect that date.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#888B83] absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={search}
                  onChange={e => onSearchChange(e.target.value)}
                  placeholder="Search date or status..."
                  className="pl-8 pr-3 py-1.5 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-xs text-[#183D32]"
                />
              </div>
              <button
                type="button"
                onClick={onExportHistoricalCsv}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-xs font-medium text-[#183D32] hover:bg-[#F8F6F0] cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          {!historical || historical.rows.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title="No active trading days in this period"
              description="Days with placed orders or logged expenses will appear in the historical ledger automatically."
            />
          ) : (
            <div className="overflow-x-auto max-h-80 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-white">
                  <tr className="border-b border-[#E9E4D9] text-[#6F746C] uppercase text-[11px]">
                    <th className="py-2 pr-3">Date</th>
                    <th className="py-2 pr-3 text-right">Revenue</th>
                    <th className="py-2 pr-3 text-right">COGS</th>
                    <th className="py-2 pr-3 text-right">Expenses</th>
                    <th className="py-2 pr-3 text-right">Net Profit/Loss</th>
                    <th className="py-2 text-right">Orders</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFECE4]">
                  {historical.rows.map(r => (
                    <tr
                      key={r.date}
                      onClick={() => onSelectDate(r.date)}
                      className={`cursor-pointer transition-colors ${
                        r.date === selectedDate ? 'bg-[#FAF3E3]' : 'hover:bg-[#F8F6F0]'
                      }`}
                    >
                      <td className="py-2.5 pr-3 font-semibold text-[#183D32] whitespace-nowrap">
                        <div>{r.date}</div>
                        <span
                          className={`text-[10px] font-medium ${
                            r.indicator === 'profit'
                              ? 'text-[#245746]'
                              : r.indicator === 'loss'
                                ? 'text-[#9E3D33]'
                                : 'text-[#888B83]'
                          }`}
                        >
                          {r.indicator === 'incomplete'
                            ? 'Incomplete Cost'
                            : r.indicator === 'profit'
                              ? 'Profitable'
                              : r.indicator === 'loss'
                                ? 'Loss'
                                : 'No Sales'}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-right font-semibold tabular-nums">
                        {formatINR(r.netSales)}
                      </td>
                      <td className="py-2.5 pr-3 text-right text-[#6F746C] tabular-nums">
                        {formatINR(r.cogs)}
                      </td>
                      <td className="py-2.5 pr-3 text-right text-[#9E3D33] tabular-nums">
                        {formatINR(r.expenses)}
                      </td>
                      <td
                        className={`py-2.5 pr-3 text-right font-bold tabular-nums ${
                          r.netProfit >= 0 ? 'text-[#183D32]' : 'text-[#9E3D33]'
                        }`}
                      >
                        {formatINR(r.netProfit)}
                      </td>
                      <td className="py-2.5 text-right font-semibold tabular-nums">
                        {r.ordersCount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AdminCard>
      </div>
    </div>
  );
}
