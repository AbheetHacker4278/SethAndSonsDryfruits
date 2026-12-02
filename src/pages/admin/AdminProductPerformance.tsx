import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  BarChart3,
  Download,
  Eye,
  Filter,
  IndianRupee,
  Layers,
  MapPin,
  Package,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  Sparkles,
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
import AdminLayout from '../../components/AdminLayout';
import { AdminPdfViewerModal } from '../../components/admin/AdminPdfViewerModal';
import {
  AdminCard,
  EmptyState,
  LoadingSkeleton,
  PaginationBar,
  ToastBanner,
} from '../../components/admin/AdminUI';
import ProductDetailDrawerModal from '../../components/admin/products-performance/ProductDetailDrawerModal';
import ProductComparePanel from '../../components/admin/products-performance/ProductComparePanel';
import { apiRequest, ApiError, toApiUrl } from '../../services/api';
import { formatINR } from '../../utils/priceCalculator';

interface ProductPerfRow {
  productId: string;
  productName: string;
  productImage: string;
  category: string;
  unitsSold: number;
  totalWeightGrams: number;
  totalWeightDisplay: string;
  ordersCount: number;
  revenue: number;
  cogs: number;
  grossProfit: number;
  costMissing: boolean;
  avgSellingPrice: number;
  mostPopularVariant: string;
  bestSellingRegion: string;
  growthUnitsPct: number | null;
  growthRevenuePct: number | null;
  rank?: number;
}

interface VariantSummaryRow {
  variant: string;
  isCustomGram: boolean;
  unitsSold: number;
  totalWeightGrams: number;
  totalWeightDisplay: string;
  revenue: number;
  ordersCount: number;
  productsCount: number;
  isTopVariant: boolean;
}

interface ProductVariantRow {
  key: string;
  productId: string;
  productName: string;
  productImage: string;
  category: string;
  variant: string;
  isCustomGram: boolean;
  unitsSold: number;
  totalWeightGrams: number;
  totalWeightDisplay: string;
  revenue: number;
  cogs: number;
  grossProfit: number;
  costMissing: boolean;
  ordersCount: number;
}

interface RegionProductRow {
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
  totalWeightDisplay: string;
  revenue: number;
  ordersCount: number;
}

interface ProductPerfResponse {
  timezone: string;
  window: {
    period: 'weekly' | 'monthly' | 'yearly' | 'custom';
    from: string;
    to: string;
    prevFrom: string;
    prevTo: string;
    label: string;
  };
  ratingsAvailable: boolean;
  ratingsNote: string;
  overview: {
    totalProductsSold: number;
    totalUnitsSold: number;
    totalWeightDisplay: string;
    totalProductRevenue: number;
    totalProductCogs: number;
    totalProductGrossProfit: number;
    anyCostMissing: boolean;
    bestSellingProduct: {
      productId: string;
      productName: string;
      unitsSold: number;
      totalWeightDisplay: string;
      revenue: number;
    } | null;
    highestRevenueProduct: {
      productId: string;
      productName: string;
      revenue: number;
      grossProfit: number;
      unitsSold: number;
    } | null;
    mostPopularVariant: {
      variant: string;
      unitsSold: number;
      totalWeightDisplay: string;
      revenue: number;
    } | null;
  };
  bestSellingProducts: ProductPerfRow[];
  highestRevenueProducts: ProductPerfRow[];
  productsTable: ProductPerfRow[];
  variantSummary: VariantSummaryRow[];
  productVariantRows: ProductVariantRow[];
  regionalSummary: Array<{
    region: string;
    unitsSold: number;
    totalWeightDisplay: string;
    revenue: number;
    ordersCount: number;
    topProduct: string;
    topVariant: string;
  }>;
  regionProductRows: RegionProductRow[];
  allRegionProductRowsCount: number;
  pagination: { page: number; limit: number; total: number; totalPages: number };
  filterOptions: {
    products: Array<{ id: string; name: string }>;
    categories: string[];
    variants: string[];
    cities: string[];
    states: string[];
    regions: string[];
  };
}

interface FiltersState {
  period: 'weekly' | 'monthly' | 'yearly' | 'custom';
  periodPreset: 'current' | 'previous' | 'custom';
  weekDate: string;
  month: string;
  year: string;
  from: string;
  to: string;
  productId: string;
  category: string;
  variant: string;
  city: string;
  state: string;
  region: string;
  fulfillmentSource: string;
  q: string;
  sortBy: 'revenue' | 'units' | 'grossProfit' | 'weight';
}

function getTodayIst(): string {
  return new Date(Date.now() + 330 * 60 * 1000).toISOString().slice(0, 10);
}

export default function AdminProductPerformance() {
  const today = useMemo(() => getTodayIst(), []);

  const makeDefaultFilters = useCallback(
    (): FiltersState => ({
      period: 'monthly',
      periodPreset: 'current',
      weekDate: today,
      month: today.slice(0, 7),
      year: today.slice(0, 4),
      from: `${today.slice(0, 7)}-01`,
      to: today,
      productId: 'all',
      category: 'all',
      variant: 'all',
      city: 'all',
      state: 'all',
      region: 'all',
      fulfillmentSource: 'all',
      q: '',
      sortBy: 'revenue',
    }),
    [today]
  );

  const [draft, setDraft] = useState<FiltersState>(makeDefaultFilters);
  const [applied, setApplied] = useState<FiltersState>(makeDefaultFilters);
  const [regionPage, setRegionPage] = useState(1);
  const [data, setData] = useState<ProductPerfResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [rankingTab, setRankingTab] = useState<'units' | 'revenue'>('units');
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [exportScope, setExportScope] = useState<
    'weekly' | 'monthly' | 'yearly' | 'variants' | 'regions'
  >('monthly');
  const [pdfPreview, setPdfPreview] = useState<{
    title: string;
    subtitle: string;
    src: string;
  } | null>(null);

  const buildQueryParams = useCallback(
    (f: FiltersState, pageOverride?: number) => {
      const qs = new URLSearchParams({
        period: f.period,
        periodPreset: f.periodPreset,
        sortBy: f.sortBy,
        page: String(pageOverride ?? regionPage),
        limit: '15',
      });
      if (f.period === 'weekly' && f.periodPreset === 'custom' && f.weekDate) {
        qs.set('weekDate', f.weekDate);
      }
      if (f.period === 'monthly' && f.periodPreset === 'custom' && f.month) {
        qs.set('month', f.month);
      }
      if (f.period === 'yearly' && f.periodPreset === 'custom' && f.year) {
        qs.set('year', f.year);
      }
      if (f.period === 'custom') {
        if (f.from) qs.set('from', f.from);
        if (f.to) qs.set('to', f.to);
      }
      if (f.productId !== 'all') qs.set('productId', f.productId);
      if (f.category !== 'all') qs.set('category', f.category);
      if (f.variant !== 'all') qs.set('variant', f.variant);
      if (f.city !== 'all') qs.set('city', f.city);
      if (f.state !== 'all') qs.set('state', f.state);
      if (f.region !== 'all') qs.set('region', f.region);
      if (f.fulfillmentSource !== 'all') qs.set('fulfillmentSource', f.fulfillmentSource);
      if (f.q.trim()) qs.set('q', f.q.trim());
      return qs;
    },
    [regionPage]
  );

  const loadPerformance = useCallback(async () => {
    setLoading(true);
    try {
      const qs = buildQueryParams(applied);
      const res = await apiRequest<ProductPerfResponse>(
        `/api/admin/product-performance?${qs.toString()}`
      );
      setData(res);
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load Product Performance analytics.',
      });
    } finally {
      setLoading(false);
    }
  }, [applied, buildQueryParams]);

  useEffect(() => {
    void loadPerformance();
  }, [loadPerformance]);

  // Debounce live search
  const mountSearchRef = useRef(true);
  useEffect(() => {
    if (mountSearchRef.current) {
      mountSearchRef.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      setApplied(prev => (prev.q === draft.q ? prev : { ...prev, q: draft.q }));
      setRegionPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [draft.q]);

  const switchPeriodTab = (nextPeriod: 'weekly' | 'monthly' | 'yearly' | 'custom') => {
    const next: FiltersState = {
      ...draft,
      period: nextPeriod,
      periodPreset: nextPeriod === 'custom' ? 'custom' : 'current',
    };
    setDraft(next);
    setApplied(next);
    setRegionPage(1);
    if (nextPeriod === 'weekly' || nextPeriod === 'monthly' || nextPeriod === 'yearly') {
      setExportScope(nextPeriod);
    }
  };

  const exportUrl = (scope: typeof exportScope, format: 'pdf' | 'csv') => {
    const qs = buildQueryParams(applied);
    qs.set('scope', scope);
    qs.set('format', format);
    return toApiUrl(`/api/admin/product-performance/export?${qs.toString()}`);
  };

  const appliedParamsForModal = useMemo(
    () => buildQueryParams(applied, 1),
    [applied, buildQueryParams]
  );

  const activeTopList =
    rankingTab === 'units'
      ? data?.bestSellingProducts || []
      : data?.highestRevenueProducts || [];

  const maxRegionRevenue = Math.max(1, ...(data?.regionalSummary || []).map(r => r.revenue));

  return (
    <AdminLayout
      title="Product Performance Analytics"
      subtitle="Track weekly, monthly, and yearly product rankings, packet weights & custom grams, regional demand, and product comparisons."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select Export Report Scope"
            value={exportScope}
            onChange={e => setExportScope(e.target.value as any)}
            className="px-3 py-2 rounded-xl border border-[#E9E4D9] bg-white text-xs font-medium text-[#183D32]"
          >
            <option value="weekly">Weekly Product Performance</option>
            <option value="monthly">Monthly Product Performance</option>
            <option value="yearly">Yearly Product Performance</option>
            <option value="variants">Product Variant Analysis</option>
            <option value="regions">Region-Wise Product Sales</option>
          </select>
          <button
            type="button"
            onClick={() =>
              setPdfPreview({
                title: `Product Performance (${exportScope})`,
                subtitle: data ? `${data.window.label} · ${data.timezone}` : 'Report Preview',
                src: exportUrl(exportScope, 'pdf'),
              })
            }
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#E9E4D9] text-xs font-medium text-[#183D32] hover:bg-[#F8F6F0] cursor-pointer"
          >
            <Eye className="w-3.5 h-3.5 text-[#C8A96B]" />
            <span>Preview PDF</span>
          </button>
          <a
            href={exportUrl(exportScope, 'pdf')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-[#E9E4D9] text-xs font-medium text-[#183D32] hover:bg-[#F8F6F0]"
          >
            <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
            <span>PDF</span>
          </a>
          <a
            href={exportUrl(exportScope, 'csv')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#183D32] text-white text-xs font-semibold hover:bg-[#245746]"
          >
            <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
            <span>Export CSV</span>
          </a>
          <button
            type="button"
            onClick={() => void loadPerformance()}
            className="p-2 rounded-xl border border-[#E9E4D9] bg-white text-[#5C6058] hover:text-[#183D32] cursor-pointer"
            title="Refresh Analytics"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      }
    >
      <div className="space-y-6">
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

        {/* B.2 Time Period Tabs + Sub-Controls & Timezone Disclosure */}
        <AdminCard padding="p-4">
          <div className="space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="inline-flex items-center gap-1 bg-[#F8F6F0] border border-[#E9E4D9] rounded-xl p-1 text-xs">
                {(['weekly', 'monthly', 'yearly', 'custom'] as const).map(tab => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => switchPeriodTab(tab)}
                    className={`px-4 py-1.5 rounded-lg capitalize font-semibold cursor-pointer transition-colors duration-200 ${
                      applied.period === tab
                        ? 'bg-[#183D32] text-white'
                        : 'text-[#5C6058] hover:text-[#183D32]'
                    }`}
                  >
                    {tab === 'custom' ? 'Custom Range' : tab}
                  </button>
                ))}
              </div>

              {/* Dynamic Sub-Controls per Period */}
              <div className="flex flex-wrap items-center gap-2 text-xs">
                {draft.period !== 'custom' && (
                  <div className="inline-flex items-center gap-1 bg-[#FAF7EF] border border-[#E9E4D9] rounded-lg p-1">
                    {(['current', 'previous', 'custom'] as const).map(preset => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          const next = { ...draft, periodPreset: preset };
                          setDraft(next);
                          if (preset !== 'custom') {
                            setApplied(next);
                            setRegionPage(1);
                          }
                        }}
                        className={`px-2.5 py-1 rounded-md capitalize cursor-pointer font-medium ${
                          draft.periodPreset === preset
                            ? 'bg-[#183D32] text-white'
                            : 'text-[#5C6058] hover:text-[#183D32]'
                        }`}
                      >
                        {preset === 'custom'
                          ? `Pick ${draft.period === 'weekly' ? 'Week' : draft.period === 'monthly' ? 'Month' : 'Year'}`
                          : `${preset}`}
                      </button>
                    ))}
                  </div>
                )}

                {draft.period === 'weekly' && draft.periodPreset === 'custom' && (
                  <input
                    type="date"
                    value={draft.weekDate}
                    onChange={e => setDraft(p => ({ ...p, weekDate: e.target.value }))}
                    className="px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-[#183D32]"
                  />
                )}
                {draft.period === 'monthly' && draft.periodPreset === 'custom' && (
                  <input
                    type="month"
                    value={draft.month}
                    onChange={e => setDraft(p => ({ ...p, month: e.target.value }))}
                    className="px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-[#183D32]"
                  />
                )}
                {draft.period === 'yearly' && draft.periodPreset === 'custom' && (
                  <input
                    type="number"
                    min={2020}
                    max={2035}
                    value={draft.year}
                    onChange={e => setDraft(p => ({ ...p, year: e.target.value }))}
                    className="w-24 px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-[#183D32]"
                  />
                )}
                {draft.period === 'custom' && (
                  <div className="flex items-center gap-2">
                    <input
                      type="date"
                      value={draft.from}
                      onChange={e => setDraft(p => ({ ...p, from: e.target.value }))}
                      className="px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-[#183D32]"
                    />
                    <span className="text-[#888B83]">to</span>
                    <input
                      type="date"
                      value={draft.to}
                      onChange={e => setDraft(p => ({ ...p, to: e.target.value }))}
                      className="px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-[#183D32]"
                    />
                  </div>
                )}

                {data && (
                  <span className="px-2.5 py-1 rounded-full bg-[#F8F6F0] border border-[#E9E4D9] text-[11px] text-[#5C6058]">
                    {data.window.label} · {data.timezone} (Mon–Sun week)
                  </span>
                )}
              </div>
            </div>

            {/* Section 10 Advanced Filtering Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs pt-3 border-t border-[#E9E4D9]">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#888B83] absolute left-2.5 top-2.5" />
                <input
                  type="text"
                  value={draft.q}
                  onChange={e => setDraft(p => ({ ...p, q: e.target.value }))}
                  placeholder="Search product, city, variant..."
                  className="w-full pl-8 pr-3 py-2 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-[#252923]"
                />
              </div>

              <select
                value={draft.category}
                onChange={e => setDraft(p => ({ ...p, category: e.target.value }))}
                className="px-3 py-2 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-[#252923]"
              >
                <option value="all">All Categories</option>
                {(data?.filterOptions.categories || []).map(c => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <select
                value={draft.variant}
                onChange={e => setDraft(p => ({ ...p, variant: e.target.value }))}
                className="px-3 py-2 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-[#252923]"
              >
                <option value="all">All Weights &amp; Variants</option>
                <option value="custom_grams">Custom Grams Only</option>
                {(data?.filterOptions.variants || []).map(v => (
                  <option key={v} value={v}>
                    {v}
                  </option>
                ))}
              </select>

              <select
                value={draft.fulfillmentSource}
                onChange={e => setDraft(p => ({ ...p, fulfillmentSource: e.target.value }))}
                className="px-3 py-2 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-[#252923]"
              >
                <option value="all">Surat &amp; Non-Surat</option>
                <option value="SURAT">Surat Only</option>
                <option value="NON_SURAT">Non-Surat Only</option>
              </select>

              <select
                value={draft.sortBy}
                onChange={e =>
                  setDraft(p => ({
                    ...p,
                    sortBy: e.target.value as FiltersState['sortBy'],
                  }))
                }
                className="px-3 py-2 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-[#252923]"
              >
                <option value="revenue">Sort: Revenue</option>
                <option value="units">Sort: Units Sold</option>
                <option value="grossProfit">Sort: Gross Profit</option>
                <option value="weight">Sort: Total Weight</option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 text-xs items-center">
              <select
                value={draft.productId}
                onChange={e => setDraft(p => ({ ...p, productId: e.target.value }))}
                className="px-3 py-2 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-[#252923]"
              >
                <option value="all">All Products</option>
                {(data?.filterOptions.products || []).map(pr => (
                  <option key={pr.id} value={pr.id}>
                    {pr.name}
                  </option>
                ))}
              </select>

              <select
                value={draft.state}
                onChange={e => setDraft(p => ({ ...p, state: e.target.value }))}
                className="px-3 py-2 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-[#252923]"
              >
                <option value="all">All States</option>
                {(data?.filterOptions.states || []).map(st => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>

              <select
                value={draft.city}
                onChange={e => setDraft(p => ({ ...p, city: e.target.value }))}
                className="px-3 py-2 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-[#252923]"
              >
                <option value="all">All Cities</option>
                {(data?.filterOptions.cities || []).map(ct => (
                  <option key={ct} value={ct}>
                    {ct}
                  </option>
                ))}
              </select>

              <select
                value={draft.region}
                onChange={e => setDraft(p => ({ ...p, region: e.target.value }))}
                className="px-3 py-2 rounded-lg bg-[#F8F6F0] border border-[#E9E4D9] text-[#252923]"
              >
                <option value="all">All Regions</option>
                {(data?.filterOptions.regions || []).map(rg => (
                  <option key={rg} value={rg}>
                    {rg}
                  </option>
                ))}
              </select>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const def = makeDefaultFilters();
                    setDraft(def);
                    setApplied(def);
                    setRegionPage(1);
                  }}
                  className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-white border border-[#E9E4D9] text-[#5C6058] hover:text-[#183D32] font-medium cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Clear</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setApplied({ ...draft });
                    setRegionPage(1);
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-[#183D32] hover:bg-[#245746] text-white font-semibold cursor-pointer"
                >
                  <Filter className="w-3.5 h-3.5 text-[#C8A96B]" />
                  <span>Apply Filters</span>
                </button>
              </div>
            </div>
          </div>
        </AdminCard>

        {loading || !data ? (
          <LoadingSkeleton rows={6} />
        ) : (
          <>
            {/* B.1 Overview Summary Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
              <AdminCard padding="p-4">
                <div className="w-9 h-9 rounded-full bg-[#183D32] text-[#C8A96B] flex items-center justify-center">
                  <Package className="w-4 h-4" />
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#6F746C]">Total Products Sold</div>
                  <div className="text-xl font-bold text-[#183D32] tabular-nums mt-0.5">
                    {data.overview.totalProductsSold}
                  </div>
                  <div className="text-[11px] text-[#888B83] mt-0.5">Distinct SKUs ordered</div>
                </div>
              </AdminCard>

              <AdminCard padding="p-4">
                <div className="w-9 h-9 rounded-full bg-[#245746] text-[#F8F6F0] flex items-center justify-center">
                  <Layers className="w-4 h-4" />
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#6F746C]">Total Units Sold</div>
                  <div className="text-xl font-bold text-[#183D32] tabular-nums mt-0.5">
                    {data.overview.totalUnitsSold}
                  </div>
                  <div className="text-[11px] text-[#888B83] mt-0.5">
                    Weight: {data.overview.totalWeightDisplay}
                  </div>
                </div>
              </AdminCard>

              <AdminCard padding="p-4">
                <div className="w-9 h-9 rounded-full bg-[#FAF3E3] text-[#8F6C2B] flex items-center justify-center">
                  <IndianRupee className="w-4 h-4" />
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#6F746C]">Total Product Revenue</div>
                  <div className="text-xl font-bold text-[#183D32] tabular-nums mt-0.5">
                    {formatINR(data.overview.totalProductRevenue)}
                  </div>
                  <div className="text-[11px] text-[#888B83] mt-0.5">
                    Gross Profit:{' '}
                    {data.overview.anyCostMissing
                      ? `${formatINR(data.overview.totalProductGrossProfit)} (partial)`
                      : formatINR(data.overview.totalProductGrossProfit)}
                  </div>
                </div>
              </AdminCard>

              <AdminCard padding="p-4">
                <div className="w-9 h-9 rounded-full bg-[#E7F3EE] text-[#183D32] flex items-center justify-center">
                  <Award className="w-4 h-4" />
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#6F746C]">Best-Selling (Units)</div>
                  <div className="text-sm font-bold text-[#183D32] truncate mt-0.5">
                    {data.overview.bestSellingProduct?.productName || '—'}
                  </div>
                  <div className="text-[11px] text-[#888B83] mt-0.5">
                    {data.overview.bestSellingProduct
                      ? `${data.overview.bestSellingProduct.unitsSold} units (${data.overview.bestSellingProduct.totalWeightDisplay})`
                      : 'No sales yet'}
                  </div>
                </div>
              </AdminCard>

              <AdminCard padding="p-4">
                <div className="w-9 h-9 rounded-full bg-[#183D32] text-[#F8F6F0] flex items-center justify-center">
                  <TrendingUp className="w-4 h-4 text-[#C8A96B]" />
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#6F746C]">Highest Revenue Product</div>
                  <div className="text-sm font-bold text-[#183D32] truncate mt-0.5">
                    {data.overview.highestRevenueProduct?.productName || '—'}
                  </div>
                  <div className="text-[11px] text-[#888B83] mt-0.5">
                    {data.overview.highestRevenueProduct
                      ? formatINR(data.overview.highestRevenueProduct.revenue)
                      : 'No sales yet'}
                  </div>
                </div>
              </AdminCard>

              <AdminCard padding="p-4">
                <div className="w-9 h-9 rounded-full bg-[#FAF3E3] text-[#8F6C2B] flex items-center justify-center">
                  <Scale className="w-4 h-4" />
                </div>
                <div className="mt-3">
                  <div className="text-xs text-[#6F746C]">Most Popular Variant</div>
                  <div className="text-lg font-bold text-[#183D32] mt-0.5">
                    {data.overview.mostPopularVariant?.variant || '—'}
                  </div>
                  <div className="text-[11px] text-[#888B83] mt-0.5">
                    {data.overview.mostPopularVariant
                      ? `${data.overview.mostPopularVariant.unitsSold} packets · ${data.overview.mostPopularVariant.totalWeightDisplay}`
                      : 'No variants sold'}
                  </div>
                </div>
              </AdminCard>
            </div>

            {/* Section 5: Top Performing Products (Best-Selling vs Highest Revenue) */}
            <AdminCard>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="font-admin-serif text-xl font-semibold text-[#183D32]">
                    Top Performing Products
                  </h2>
                  <p className="text-xs text-[#6F746C]">
                    Quantity leaders and revenue leaders are ranked separately. Click any card for full product analytics.
                  </p>
                </div>

                <div className="inline-flex items-center gap-1 bg-[#F8F6F0] border border-[#E9E4D9] rounded-xl p-1 text-xs">
                  <button
                    type="button"
                    onClick={() => setRankingTab('units')}
                    className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer transition-colors ${
                      rankingTab === 'units'
                        ? 'bg-[#183D32] text-white'
                        : 'text-[#5C6058] hover:text-[#183D32]'
                    }`}
                  >
                    Best-Selling (Units &amp; Weight)
                  </button>
                  <button
                    type="button"
                    onClick={() => setRankingTab('revenue')}
                    className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer transition-colors ${
                      rankingTab === 'revenue'
                        ? 'bg-[#183D32] text-white'
                        : 'text-[#5C6058] hover:text-[#183D32]'
                    }`}
                  >
                    Highest Revenue Products
                  </button>
                </div>
              </div>

              {!data.ratingsAvailable && (
                <div className="mb-4 px-3 py-2 rounded-xl bg-[#FAF7EF] border border-[#E9E4D9] text-[11px] text-[#5C6058] flex items-center gap-2">
                  <Sparkles className="w-3.5 h-3.5 text-[#C8A96B] shrink-0" />
                  <span>
                    {data.ratingsNote} Sales rankings below reflect strictly verified units sold and order revenue.
                  </span>
                </div>
              )}

              {activeTopList.length === 0 ? (
                <EmptyState
                  icon={Package}
                  title="No products sold in this period"
                  description="Switch time period tabs or clear filters to inspect top-performing products."
                />
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                  {activeTopList.slice(0, 9).map(prod => {
                    const pctDelta =
                      rankingTab === 'units' ? prod.growthUnitsPct : prod.growthRevenuePct;
                    return (
                      <button
                        key={prod.productId}
                        type="button"
                        onClick={() => setSelectedProductId(prod.productId)}
                        className="text-left p-4 rounded-xl bg-[#F8F6F0] hover:bg-[#FAF3E3] border border-[#E9E4D9] hover:border-[#C8A96B] cursor-pointer transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] flex flex-col justify-between gap-3"
                      >
                        <div className="flex items-start gap-3">
                          <div className="relative shrink-0">
                            {prod.productImage ? (
                              <img
                                src={prod.productImage}
                                alt={prod.productName}
                                className="w-14 h-14 rounded-lg object-cover border border-[#E9E4D9]"
                              />
                            ) : (
                              <div className="w-14 h-14 rounded-lg bg-white border border-[#E9E4D9] flex items-center justify-center">
                                <Package className="w-5 h-5 text-[#C8A96B]" />
                              </div>
                            )}
                            <span className="absolute -top-2 -left-2 w-6 h-6 rounded-full bg-[#183D32] text-[#C8A96B] text-[11px] font-bold flex items-center justify-center border border-white">
                              #{prod.rank}
                            </span>
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <h4 className="font-semibold text-sm text-[#183D32] truncate">
                                {prod.productName}
                              </h4>
                              {pctDelta !== null && (
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-semibold shrink-0 ${
                                    pctDelta >= 0
                                      ? 'bg-[#E7F3EE] text-[#183D32]'
                                      : 'bg-[#FCECEB] text-[#9E3D33]'
                                  }`}
                                >
                                  {pctDelta >= 0 ? `+${pctDelta}%` : `${pctDelta}%`}
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-[#6F746C] mt-0.5">
                              {prod.category} · {prod.ordersCount} order{prod.ordersCount === 1 ? '' : 's'}
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#E9E4D9] text-xs tabular-nums">
                          <div>
                            <div className="text-[10px] text-[#888B83]">Units / Weight</div>
                            <div className="font-bold text-[#183D32]">{prod.unitsSold} pkts</div>
                            <div className="text-[10px] text-[#5C6058]">{prod.totalWeightDisplay}</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-[#888B83]">Revenue</div>
                            <div className="font-bold text-[#183D32]">{formatINR(prod.revenue)}</div>
                          </div>
                          <div>
                            <div className="text-[10px] text-[#888B83]">Gross Profit</div>
                            <div className="font-semibold text-[#245746]">
                              {prod.costMissing ? 'Partial cost' : formatINR(prod.grossProfit)}
                            </div>
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </AdminCard>

            {/* Section 6: Most-Sold Product Weight / Variant Analysis */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <AdminCard className="lg:col-span-5">
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <h3 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                      Most-Sold Package Weights
                    </h3>
                    <p className="text-xs text-[#6F746C]">
                      Packets sold across configured packs &amp; custom gram orders
                    </p>
                  </div>
                </div>

                {data.variantSummary.length === 0 ? (
                  <EmptyState
                    icon={Scale}
                    title="No variants recorded"
                    description="Ordered pack weights and custom gram orders will chart here."
                  />
                ) : (
                  <div className="space-y-4">
                    <div className="h-56">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart
                          data={data.variantSummary}
                          layout="vertical"
                          margin={{ top: 4, right: 16, left: 10, bottom: 4 }}
                        >
                          <CartesianGrid strokeDasharray="3 3" stroke="#E9E4D9" />
                          <XAxis type="number" tick={{ fontSize: 10, fill: '#6F746C' }} />
                          <YAxis
                            type="category"
                            dataKey="variant"
                            width={90}
                            tick={{ fontSize: 11, fill: '#183D32' }}
                          />
                          <Tooltip />
                          <Bar dataKey="unitsSold" name="Packets Sold" radius={[0, 6, 6, 0]}>
                            {data.variantSummary.map(v => (
                              <Cell
                                key={v.variant}
                                fill={v.isTopVariant ? '#C8A96B' : '#183D32'}
                              />
                            ))}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>

                    <div className="space-y-2 text-xs pt-2 border-t border-[#E9E4D9]">
                      {data.variantSummary.slice(0, 6).map(v => (
                        <div
                          key={v.variant}
                          className={`flex items-center justify-between p-2 rounded-lg border ${
                            v.isTopVariant
                              ? 'bg-[#FAF3E3] border-[#C8A96B]'
                              : 'bg-[#F8F6F0] border-[#E9E4D9]'
                          }`}
                        >
                          <div>
                            <span className="font-semibold text-[#183D32]">{v.variant}</span>
                            {v.isTopVariant && (
                              <span className="ml-1.5 text-[10px] font-bold text-[#8F6C2B]">
                                Top Size
                              </span>
                            )}
                            {v.isCustomGram && (
                              <span className="ml-1.5 text-[10px] text-[#6F746C]">Custom</span>
                            )}
                          </div>
                          <div className="text-right tabular-nums">
                            <span className="font-bold text-[#183D32]">{v.unitsSold} pkts</span>
                            <span className="text-[#888B83] ml-2">({v.totalWeightDisplay})</span>
                            <span className="font-semibold text-[#245746] ml-2">
                              {formatINR(v.revenue)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </AdminCard>

              <AdminCard className="lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <div>
                    <h3 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                      Product Weight &amp; Variant Breakdown
                    </h3>
                    <p className="text-xs text-[#6F746C]">
                      Separates packet count from total cumulative weight sold (e.g., 10 × 250g = 2.5 kg).
                    </p>
                  </div>
                  <a
                    href={exportUrl('variants', 'csv')}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-xs font-medium text-[#183D32] hover:bg-[#F8F6F0]"
                  >
                    <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
                    <span>Variant CSV</span>
                  </a>
                </div>

                {data.productVariantRows.length === 0 ? (
                  <EmptyState
                    icon={BarChart3}
                    title="No variant records in selected window"
                    description="Adjust period or filter criteria to inspect per-variant weight sales."
                  />
                ) : (
                  <div className="overflow-x-auto max-h-96 overflow-y-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 bg-white">
                        <tr className="border-b border-[#E9E4D9] text-[#6F746C] text-[11px] uppercase">
                          <th className="py-2 pr-3">Product</th>
                          <th className="py-2 pr-3">Weight / Variant</th>
                          <th className="py-2 pr-3 text-right">Units Sold</th>
                          <th className="py-2 pr-3 text-right">Total Weight</th>
                          <th className="py-2 pr-3 text-right">Revenue</th>
                          <th className="py-2 text-right">Gross Profit</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#EFECE4] tabular-nums">
                        {data.productVariantRows.map(row => (
                          <tr
                            key={row.key}
                            onClick={() => setSelectedProductId(row.productId)}
                            className="cursor-pointer hover:bg-[#F8F6F0]"
                          >
                            <td className="py-2.5 pr-3 font-semibold text-[#183D32]">
                              {row.productName}
                            </td>
                            <td className="py-2.5 pr-3">
                              <span className="px-2 py-0.5 rounded-md bg-[#FAF7EF] border border-[#E9E4D9] font-medium text-[#183D32]">
                                {row.variant}
                              </span>
                            </td>
                            <td className="py-2.5 pr-3 text-right font-semibold">{row.unitsSold}</td>
                            <td className="py-2.5 pr-3 text-right text-[#5C6058]">
                              {row.totalWeightDisplay}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-bold text-[#183D32]">
                              {formatINR(row.revenue)}
                            </td>
                            <td className="py-2.5 text-right text-[#245746]">
                              {row.costMissing ? 'Incomplete' : formatINR(row.grossProfit)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </AdminCard>
            </div>

            {/* Section 7: Customer Region-Wise Product Performance */}
            <AdminCard>
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="font-admin-serif text-xl font-semibold text-[#183D32] flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-[#C8A96B]" />
                    <span>Where Are Your Products Selling?</span>
                  </h2>
                  <p className="text-xs text-[#6F746C]">
                    Regional product &amp; variant demand derived strictly from customer shipping addresses.
                  </p>
                </div>
                <a
                  href={exportUrl('regions', 'csv')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white border border-[#E9E4D9] text-xs font-medium text-[#183D32] hover:bg-[#F8F6F0]"
                >
                  <Download className="w-3.5 h-3.5 text-[#C8A96B]" />
                  <span>Regional Product CSV</span>
                </a>
              </div>

              {data.regionalSummary.length === 0 ? (
                <EmptyState
                  icon={MapPin}
                  title="No regional product sales recorded"
                  description="Region demand bars and state-by-product tables populate from real customer shipping destinations."
                />
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  {/* Regional Summary Bars */}
                  <div className="lg:col-span-5 space-y-3">
                    {data.regionalSummary.map(reg => {
                      const pct = Math.max(4, Math.round((reg.revenue / maxRegionRevenue) * 100));
                      return (
                        <div
                          key={reg.region}
                          className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] space-y-1.5 text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-[#183D32]">{reg.region}</span>
                            <span className="font-bold text-[#183D32] tabular-nums">
                              {formatINR(reg.revenue)}
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-[#E9E4D9] overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#245746]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="flex flex-wrap justify-between gap-1 text-[11px] text-[#5C6058]">
                            <span>
                              Top: <strong>{reg.topProduct}</strong> ({reg.topVariant})
                            </span>
                            <span className="tabular-nums">
                              {reg.unitsSold} units · {reg.ordersCount} ord
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Region × Product × Variant Paginated Table */}
                  <div className="lg:col-span-7 space-y-3">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-[#E9E4D9] text-[#6F746C] text-[11px] uppercase">
                            <th className="py-2 pr-2">Region / City</th>
                            <th className="py-2 pr-2">Product</th>
                            <th className="py-2 pr-2">Variant</th>
                            <th className="py-2 pr-2 text-right">Units</th>
                            <th className="py-2 pr-2 text-right">Weight</th>
                            <th className="py-2 text-right">Revenue</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#EFECE4] tabular-nums">
                          {data.regionProductRows.map(r => (
                            <tr
                              key={r.key}
                              onClick={() => setSelectedProductId(r.productId)}
                              className="cursor-pointer hover:bg-[#F8F6F0]"
                            >
                              <td className="py-2.5 pr-2">
                                <div className="font-semibold text-[#183D32]">{r.region}</div>
                                <div className="text-[10px] text-[#888B83]">
                                  {r.city} · {r.fulfillmentSource === 'NON_SURAT' ? 'Non-Surat' : 'Surat'}
                                </div>
                              </td>
                              <td className="py-2.5 pr-2 font-medium text-[#252923]">
                                {r.productName}
                              </td>
                              <td className="py-2.5 pr-2">{r.variant}</td>
                              <td className="py-2.5 pr-2 text-right font-semibold">{r.unitsSold}</td>
                              <td className="py-2.5 pr-2 text-right text-[#5C6058]">
                                {r.totalWeightDisplay}
                              </td>
                              <td className="py-2.5 text-right font-bold text-[#183D32]">
                                {formatINR(r.revenue)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <PaginationBar
                      page={data.pagination.page}
                      totalPages={data.pagination.totalPages}
                      totalItems={data.pagination.total}
                      onPageChange={setRegionPage}
                    />
                  </div>
                </div>
              )}
            </AdminCard>

            {/* Section 9: Product Performance Comparison */}
            <ProductComparePanel
              availableProducts={data.filterOptions.products}
              filterQueryParams={appliedParamsForModal}
            />
          </>
        )}
      </div>

      {/* Section 8: Individual Product Detail Analytics Modal */}
      <ProductDetailDrawerModal
        productId={selectedProductId}
        filterQueryParams={appliedParamsForModal}
        onClose={() => setSelectedProductId(null)}
        onPreviewPdf={(title, subtitle, src) => setPdfPreview({ title, subtitle, src })}
      />

      <AdminPdfViewerModal
        open={Boolean(pdfPreview)}
        title={pdfPreview?.title || 'Product Performance Report'}
        subtitle={pdfPreview?.subtitle || 'Seth And Sons DryFruits Analytics'}
        src={pdfPreview?.src || exportUrl('monthly', 'pdf')}
        onClose={() => setPdfPreview(null)}
      />
    </AdminLayout>
  );
}
