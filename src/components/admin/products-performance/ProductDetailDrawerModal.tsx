import { useEffect, useState } from 'react';
import { Download, Eye, MapPin, Package, TrendingUp } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AdminModal, EmptyState, LoadingSkeleton, PaginationBar, StatusBadge } from '../AdminUI';
import { apiRequest, toApiUrl } from '../../../services/api';
import { formatINR } from '../../../utils/priceCalculator';

interface ProductDetailResponse {
  timezone: string;
  window: { period: string; from: string; to: string; label: string };
  product: {
    id: string;
    name: string;
    image: string;
    category: string;
    status: string;
    unit: string;
    availableVariants: Array<{
      id: string;
      weightLabel: string;
      sellingPrice: number;
      stock: number;
      active: boolean;
    }>;
  };
  salesPerformance: {
    unitsSold: number;
    totalWeightDisplay: string;
    totalWeightGrams: number;
    revenue: number;
    cogs: number;
    grossProfit: number;
    costMissing: boolean;
    avgSellingPrice: number;
    ordersCount: number;
  };
  variantsBreakdown: Array<{
    variant: string;
    isCustomGram: boolean;
    unitsSold: number;
    totalWeightDisplay: string;
    revenue: number;
    cogs: number;
    grossProfit: number;
    ordersCount: number;
  }>;
  timeSeries: {
    weekly: Array<{ label: string; units: number; revenue: number }>;
    monthly: Array<{ label: string; units: number; revenue: number }>;
    yearly: Array<{ label: string; units: number; revenue: number }>;
  };
  geography: {
    topCities: Array<{ city: string; state: string; units: number; revenue: number; orders: number }>;
    topStates: Array<{ state: string; units: number; revenue: number; orders: number }>;
    suratVsNonSurat: {
      surat: { units: number; revenue: number; orders: number };
      nonSurat: { units: number; revenue: number; orders: number };
    };
  };
  customerPurchases: {
    rows: Array<{
      orderNumber: string;
      customerName: string;
      purchaseDate: string;
      variant: string;
      quantity: number;
      totalWeightDisplay: string;
      purchaseAmount: number;
      city: string;
      state: string;
      fulfillmentSource: string;
    }>;
    pagination: { page: number; limit: number; total: number; totalPages: number };
  };
}

interface ProductDetailDrawerModalProps {
  productId: string | null;
  filterQueryParams: URLSearchParams;
  onClose: () => void;
  onPreviewPdf: (title: string, subtitle: string, src: string) => void;
}

export default function ProductDetailDrawerModal({
  productId,
  filterQueryParams,
  onClose,
  onPreviewPdf,
}: ProductDetailDrawerModalProps) {
  const [data, setData] = useState<ProductDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [seriesTab, setSeriesTab] = useState<'weekly' | 'monthly' | 'yearly'>('monthly');
  const [page, setPage] = useState(1);

  useEffect(() => {
    setPage(1);
  }, [productId]);

  useEffect(() => {
    if (!productId) {
      setData(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError('');
    const qs = new URLSearchParams(filterQueryParams);
    qs.set('page', String(page));
    qs.set('limit', '10');
    apiRequest<ProductDetailResponse>(
      `/api/admin/product-performance/detail/${encodeURIComponent(productId)}?${qs.toString()}`
    )
      .then(res => {
        if (!cancelled) setData(res);
      })
      .catch(err => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to load product performance.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [productId, filterQueryParams, page]);

  const exportUrl = (format: 'csv' | 'pdf') => {
    const qs = new URLSearchParams(filterQueryParams);
    qs.set('scope', 'product_detail');
    if (productId) qs.set('productId', productId);
    qs.set('format', format);
    return toApiUrl(`/api/admin/product-performance/export?${qs.toString()}`);
  };

  const chartSeries = data ? data.timeSeries[seriesTab] : [];

  return (
    <AdminModal
      open={Boolean(productId)}
      onClose={onClose}
      title={data ? data.product.name : 'Product Performance Analytics'}
      subtitle={data ? `${data.product.category} · Window: ${data.window.label}` : 'Loading telemetry...'}
      maxWidth="max-w-5xl"
    >
      {loading ? (
        <LoadingSkeleton rows={6} />
      ) : error ? (
        <div className="p-6 text-center text-xs text-[#9E3D33] bg-[#FCECEB] rounded-xl border border-[#F2C3BE]">
          {error}
        </div>
      ) : !data ? null : (
        <div className="space-y-6 text-xs">
          {/* Header Product Card & Exports */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9]">
            <div className="flex items-center gap-3.5">
              {data.product.image ? (
                <img
                  src={data.product.image}
                  alt={data.product.name}
                  className="w-16 h-16 rounded-xl object-cover border border-[#E9E4D9]"
                />
              ) : (
                <div className="w-16 h-16 rounded-xl bg-white border border-[#E9E4D9] flex items-center justify-center">
                  <Package className="w-6 h-6 text-[#C8A96B]" />
                </div>
              )}
              <div>
                <div className="flex items-center gap-2">
                  <h4 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                    {data.product.name}
                  </h4>
                  <StatusBadge status={data.product.status} />
                </div>
                <div className="text-[#6F746C] mt-0.5">
                  Category: <strong className="text-[#252923]">{data.product.category}</strong> ·{' '}
                  {data.product.availableVariants.length} configured variant
                  {data.product.availableVariants.length === 1 ? '' : 's'}
                </div>
                <div className="flex flex-wrap gap-1.5 mt-1.5">
                  {data.product.availableVariants.map(v => (
                    <span
                      key={v.id}
                      className="px-2 py-0.5 rounded-md bg-white border border-[#E9E4D9] text-[11px] font-medium text-[#183D32]"
                    >
                      {v.weightLabel} · {formatINR(v.sellingPrice)}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  onPreviewPdf(
                    `Product Report — ${data.product.name}`,
                    `Window: ${data.window.label}`,
                    exportUrl('pdf')
                  )
                }
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-[#183D32] font-semibold hover:bg-[#FAF7EF] cursor-pointer"
              >
                <Eye className="w-3.5 h-3.5 text-[#C8A96B]" />
                <span>PDF</span>
              </button>
              <a
                href={exportUrl('csv')}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#183D32] text-white font-semibold hover:bg-[#245746]"
              >
                <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
                <span>CSV</span>
              </a>
            </div>
          </div>

          {/* Sales Performance KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="p-3 rounded-xl bg-white border border-[#E9E4D9]">
              <div className="text-[#888B83]">Units Sold</div>
              <div className="text-base font-bold text-[#183D32] tabular-nums mt-0.5">
                {data.salesPerformance.unitsSold}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-white border border-[#E9E4D9]">
              <div className="text-[#888B83]">Total Weight Sold</div>
              <div className="text-base font-bold text-[#183D32] tabular-nums mt-0.5">
                {data.salesPerformance.totalWeightDisplay}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-white border border-[#E9E4D9]">
              <div className="text-[#888B83]">Total Revenue</div>
              <div className="text-base font-bold text-[#183D32] tabular-nums mt-0.5">
                {formatINR(data.salesPerformance.revenue)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-[#E7F3EE] border border-[#B7DEC9]">
              <div className="text-[#245746]">Gross Profit</div>
              <div className="text-base font-bold text-[#183D32] tabular-nums mt-0.5">
                {data.salesPerformance.costMissing
                  ? 'Incomplete Cost'
                  : formatINR(data.salesPerformance.grossProfit)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-white border border-[#E9E4D9]">
              <div className="text-[#888B83]">Avg Selling Price</div>
              <div className="text-base font-bold text-[#252923] tabular-nums mt-0.5">
                {formatINR(data.salesPerformance.avgSellingPrice)}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-white border border-[#E9E4D9]">
              <div className="text-[#888B83]">Orders Containing</div>
              <div className="text-base font-bold text-[#183D32] tabular-nums mt-0.5">
                {data.salesPerformance.ordersCount}
              </div>
            </div>
          </div>

          {/* Variant Performance + Time-Based Chart */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-6 p-4 rounded-xl border border-[#E9E4D9] bg-white space-y-3">
              <h5 className="font-semibold text-[#183D32] text-sm">
                Variant &amp; Weight Breakdown
              </h5>
              {data.variantsBreakdown.length === 0 ? (
                <p className="text-[#888B83] py-6 text-center">No sales in selected window.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-[#E9E4D9] text-[#6F746C] text-[11px]">
                        <th className="py-2 pr-2">Variant</th>
                        <th className="py-2 pr-2 text-right">Packets</th>
                        <th className="py-2 pr-2 text-right">Total Weight</th>
                        <th className="py-2 pr-2 text-right">Revenue</th>
                        <th className="py-2 text-right">Profit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFECE4] tabular-nums">
                      {data.variantsBreakdown.map(v => (
                        <tr key={v.variant}>
                          <td className="py-2 pr-2 font-semibold text-[#183D32]">
                            {v.variant}
                            {v.isCustomGram && (
                              <span className="ml-1 text-[10px] text-[#8F6C2B]">(Custom)</span>
                            )}
                          </td>
                          <td className="py-2 pr-2 text-right">{v.unitsSold}</td>
                          <td className="py-2 pr-2 text-right">{v.totalWeightDisplay}</td>
                          <td className="py-2 pr-2 text-right font-semibold">{formatINR(v.revenue)}</td>
                          <td className="py-2 text-right text-[#245746]">
                            {data.salesPerformance.costMissing ? 'Partial' : formatINR(v.grossProfit)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="lg:col-span-6 p-4 rounded-xl border border-[#E9E4D9] bg-white space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h5 className="font-semibold text-[#183D32] text-sm flex items-center gap-1.5">
                  <TrendingUp className="w-4 h-4 text-[#C8A96B]" />
                  <span>Historical Sales Trend</span>
                </h5>
                <div className="inline-flex bg-[#F8F6F0] border border-[#E9E4D9] rounded-lg p-0.5 text-[11px]">
                  {(['weekly', 'monthly', 'yearly'] as const).map(t => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setSeriesTab(t)}
                      className={`px-2.5 py-1 rounded-md capitalize cursor-pointer font-medium ${
                        seriesTab === t ? 'bg-[#183D32] text-white' : 'text-[#5C6058]'
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              {chartSeries.length === 0 ? (
                <p className="text-[#888B83] py-8 text-center">No historical trend points available.</p>
              ) : (
                <div className="h-48">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartSeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E9E4D9" />
                      <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#6F746C' }} />
                      <YAxis tick={{ fontSize: 10, fill: '#888B83' }} />
                      <Tooltip formatter={(val: any) => formatINR(Number(val || 0))} />
                      <Bar dataKey="revenue" name="Revenue (₹)" fill="#183D32" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>
          </div>

          {/* Customer Geography */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="p-4 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0] space-y-2">
              <h5 className="font-semibold text-[#183D32] flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#C8A96B]" />
                <span>Surat vs. Non-Surat Demand</span>
              </h5>
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div className="p-2.5 rounded-lg bg-[#E7F3EE] border border-[#B7DEC9]">
                  <div className="text-[11px] text-[#245746]">Surat Local</div>
                  <div className="font-bold text-[#183D32] tabular-nums">
                    {formatINR(data.geography.suratVsNonSurat.surat.revenue)}
                  </div>
                  <div className="text-[10px] text-[#5C6058]">
                    {data.geography.suratVsNonSurat.surat.units} units · {data.geography.suratVsNonSurat.surat.orders} orders
                  </div>
                </div>
                <div className="p-2.5 rounded-lg bg-[#FAF3E3] border border-[#E5DEC9]">
                  <div className="text-[11px] text-[#8F6C2B]">Outside Surat</div>
                  <div className="font-bold text-[#183D32] tabular-nums">
                    {formatINR(data.geography.suratVsNonSurat.nonSurat.revenue)}
                  </div>
                  <div className="text-[10px] text-[#5C6058]">
                    {data.geography.suratVsNonSurat.nonSurat.units} units · {data.geography.suratVsNonSurat.nonSurat.orders} orders
                  </div>
                </div>
              </div>
            </div>

            <div className="p-4 rounded-xl border border-[#E9E4D9] bg-white space-y-2">
              <h5 className="font-semibold text-[#183D32]">Top Purchasing Cities</h5>
              {data.geography.topCities.length === 0 ? (
                <p className="text-[#888B83]">No city purchases yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {data.geography.topCities.slice(0, 5).map(c => (
                    <div key={`${c.city}-${c.state}`} className="flex justify-between">
                      <span className="text-[#252923]">
                        {c.city} <span className="text-[#888B83]">({c.units}u)</span>
                      </span>
                      <span className="font-semibold text-[#183D32] tabular-nums">
                        {formatINR(c.revenue)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4 rounded-xl border border-[#E9E4D9] bg-white space-y-2">
              <h5 className="font-semibold text-[#183D32]">Top Purchasing States</h5>
              {data.geography.topStates.length === 0 ? (
                <p className="text-[#888B83]">No state purchases yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {data.geography.topStates.slice(0, 5).map(s => (
                    <div key={s.state} className="flex justify-between">
                      <span className="text-[#252923]">
                        {s.state} <span className="text-[#888B83]">({s.units}u)</span>
                      </span>
                      <span className="font-semibold text-[#183D32] tabular-nums">
                        {formatINR(s.revenue)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Genuine Customer Purchase Table */}
          <div className="p-4 rounded-xl border border-[#E9E4D9] bg-white space-y-3">
            <h5 className="font-semibold text-[#183D32] text-sm">
              Customer Purchase Records ({data.customerPurchases.pagination.total})
            </h5>
            {data.customerPurchases.rows.length === 0 ? (
              <EmptyState
                icon={Package}
                title="No customer purchases in this window"
                description="Try widening your period selector or clearing location filters."
              />
            ) : (
              <>
                <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-[#E9E4D9] text-[#6F746C] text-[11px]">
                        <th className="py-2 pr-2">Customer Name</th>
                        <th className="py-2 pr-2">Order ID</th>
                        <th className="py-2 pr-2">Date</th>
                        <th className="py-2 pr-2">Variant</th>
                        <th className="py-2 pr-2 text-right">Qty</th>
                        <th className="py-2 pr-2 text-right">Weight</th>
                        <th className="py-2 pr-2 text-right">Amount</th>
                        <th className="py-2">City / State</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#EFECE4]">
                      {data.customerPurchases.rows.map((cp, i) => (
                        <tr key={`${cp.orderNumber}-${i}`}>
                          <td className="py-2 pr-2 font-medium text-[#252923]">{cp.customerName}</td>
                          <td className="py-2 pr-2 font-mono text-[#183D32]">#{cp.orderNumber}</td>
                          <td className="py-2 pr-2 text-[#6F746C]">
                            {new Date(cp.purchaseDate).toLocaleDateString('en-IN')}
                          </td>
                          <td className="py-2 pr-2">{cp.variant}</td>
                          <td className="py-2 pr-2 text-right tabular-nums">{cp.quantity}</td>
                          <td className="py-2 pr-2 text-right tabular-nums">{cp.totalWeightDisplay}</td>
                          <td className="py-2 pr-2 text-right font-semibold text-[#183D32] tabular-nums">
                            {formatINR(cp.purchaseAmount)}
                          </td>
                          <td className="py-2 text-[#5C6058]">
                            {cp.city}, {cp.state}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <PaginationBar
                  page={data.customerPurchases.pagination.page}
                  totalPages={data.customerPurchases.pagination.totalPages}
                  totalItems={data.customerPurchases.pagination.total}
                  onPageChange={setPage}
                />
              </>
            )}
          </div>
        </div>
      )}
    </AdminModal>
  );
}
