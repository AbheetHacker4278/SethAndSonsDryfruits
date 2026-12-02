import { useState } from 'react';
import { GitCompare, Layers } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AdminCard, EmptyState } from '../AdminUI';
import { apiRequest } from '../../../services/api';
import { formatINR } from '../../../utils/priceCalculator';

interface ProductCompareRow {
  productId: string;
  productName: string;
  productImage: string;
  unitsSold: number;
  totalWeightGrams: number;
  totalWeightDisplay: string;
  revenue: number;
  grossProfit: number;
  mostPopularVariant: string;
  bestSellingRegion: string;
  weeklyGrowthPct: number | null;
  monthlyGrowthPct: number | null;
  yearlyGrowthPct: number | null;
}

interface ProductComparePanelProps {
  availableProducts: Array<{ id: string; name: string }>;
  filterQueryParams: URLSearchParams;
}

export default function ProductComparePanel({
  availableProducts,
  filterQueryParams,
}: ProductComparePanelProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>(() =>
    availableProducts.slice(0, 2).map(p => p.id)
  );
  const [compared, setCompared] = useState<ProductCompareRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const toggleId = (id: string) => {
    setSelectedIds(prev => {
      if (prev.includes(id)) return prev.filter(x => x !== id);
      if (prev.length >= 4) return [...prev.slice(1), id];
      return [...prev, id];
    });
  };

  const runCompare = async () => {
    if (selectedIds.length < 2) {
      setError('Select at least 2 products to compare.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams(filterQueryParams);
      qs.set('productIds', selectedIds.join(','));
      const res = await apiRequest<{ products: ProductCompareRow[] }>(
        `/api/admin/product-performance/compare?${qs.toString()}`
      );
      setCompared(res.products || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to compare products.');
    } finally {
      setLoading(false);
    }
  };

  const renderGrowthBadge = (pct: number | null) => {
    if (pct === null) return <span className="text-[#888B83]">—</span>;
    return (
      <span className={pct >= 0 ? 'font-semibold text-[#183D32]' : 'font-semibold text-[#9E3D33]'}>
        {pct >= 0 ? `+${pct}%` : `${pct}%`}
      </span>
    );
  };

  return (
    <AdminCard>
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 mb-4">
        <div>
          <h3 className="font-admin-serif text-lg font-semibold text-[#183D32] flex items-center gap-2">
            <GitCompare className="w-4 h-4 text-[#C8A96B]" />
            <span>Product Performance Comparison</span>
          </h3>
          <p className="text-xs text-[#6F746C]">
            Select 2 to 4 products to compare units, total weight, revenue, gross profit, popular variants, and growth.
          </p>
        </div>

        <button
          type="button"
          disabled={loading || selectedIds.length < 2}
          onClick={() => void runCompare()}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#183D32] hover:bg-[#245746] text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
        >
          <GitCompare className="w-3.5 h-3.5 text-[#C8A96B]" />
          <span>{loading ? 'Comparing...' : `Compare (${selectedIds.length} selected)`}</span>
        </button>
      </div>

      {/* Product Selector Chips */}
      <div className="flex flex-wrap gap-1.5 mb-4">
        {availableProducts.map(prod => {
          const active = selectedIds.includes(prod.id);
          return (
            <button
              key={prod.id}
              type="button"
              onClick={() => toggleId(prod.id)}
              className={`px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors duration-200 ${
                active
                  ? 'bg-[#183D32] text-white border-[#183D32]'
                  : 'bg-[#F8F6F0] text-[#5C6058] border-[#E9E4D9] hover:border-[#183D32]/40'
              }`}
            >
              {prod.name}
            </button>
          );
        })}
      </div>

      {error && (
        <div className="mb-3 p-3 rounded-xl bg-[#FCECEB] border border-[#F2C3BE] text-xs text-[#9E3D33]">
          {error}
        </div>
      )}

      {compared.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="Select 2 or more products to compare"
          description="Click Compare above to plot revenue, units sold, popular variants, and period-over-period growth."
        />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-5 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={compared}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E9E4D9" />
                <XAxis dataKey="productName" tick={{ fontSize: 10, fill: '#5C6058' }} />
                <YAxis tick={{ fontSize: 10, fill: '#888B83' }} />
                <Tooltip formatter={(v: any, name: any) => (String(name).includes('Revenue') || String(name).includes('Profit') ? formatINR(Number(v || 0)) : v)} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Bar dataKey="revenue" name="Revenue (₹)" fill="#183D32" radius={[6, 6, 0, 0]} />
                <Bar dataKey="grossProfit" name="Gross Profit (₹)" fill="#C8A96B" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="lg:col-span-7 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#E9E4D9] text-[#6F746C] text-[11px]">
                  <th className="py-2 pr-3">Product</th>
                  <th className="py-2 pr-3 text-right">Units</th>
                  <th className="py-2 pr-3 text-right">Weight</th>
                  <th className="py-2 pr-3 text-right">Revenue</th>
                  <th className="py-2 pr-3 text-right">Gross Profit</th>
                  <th className="py-2 pr-3">Top Variant</th>
                  <th className="py-2 pr-3">Top Region</th>
                  <th className="py-2 pr-2 text-right">Wk %</th>
                  <th className="py-2 pr-2 text-right">Mo %</th>
                  <th className="py-2 text-right">Yr %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFECE4] tabular-nums">
                {compared.map(row => (
                  <tr key={row.productId}>
                    <td className="py-2.5 pr-3 font-semibold text-[#183D32]">{row.productName}</td>
                    <td className="py-2.5 pr-3 text-right">{row.unitsSold}</td>
                    <td className="py-2.5 pr-3 text-right">{row.totalWeightDisplay}</td>
                    <td className="py-2.5 pr-3 text-right font-semibold text-[#183D32]">
                      {formatINR(row.revenue)}
                    </td>
                    <td className="py-2.5 pr-3 text-right text-[#245746]">
                      {formatINR(row.grossProfit)}
                    </td>
                    <td className="py-2.5 pr-3">{row.mostPopularVariant}</td>
                    <td className="py-2.5 pr-3">{row.bestSellingRegion}</td>
                    <td className="py-2.5 pr-2 text-right">{renderGrowthBadge(row.weeklyGrowthPct)}</td>
                    <td className="py-2.5 pr-2 text-right">{renderGrowthBadge(row.monthlyGrowthPct)}</td>
                    <td className="py-2 text-right">{renderGrowthBadge(row.yearlyGrowthPct)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </AdminCard>
  );
}
