import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Boxes,
  ClipboardList,
  Truck,
  History,
  ArrowRight,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';
import AdminLayout from '../../components/AdminLayout';
import {
  AdminCard,
  LoadingSkeleton,
  PaginationBar,
  StatusBadge,
  ToastBanner,
} from '../../components/admin/AdminUI';
import { apiRequest, ApiError } from '../../services/api';
import { formatINR } from '../../utils/priceCalculator';

export default function AdminDualInventoryOverview() {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const perPage = 12;

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<any>('/api/admin/inventory/dual-overview');
      setData(res);
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to load dual inventory overview.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const matrix = (data?.matrix || []).filter((row: any) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return row.name.toLowerCase().includes(q) || row.sku.toLowerCase().includes(q);
  });

  const totalPages = Math.max(1, Math.ceil(matrix.length / perPage));
  const paged = matrix.slice((page - 1) * perPage, page * perPage);
  const surat = data?.suratSummary || {};
  const ns = data?.nonSuratSummary || {};

  return (
    <AdminLayout
      title="Dual Inventory Overview"
      subtitle="Strict physical & ledger isolation between Surat storefront stock and Non-Surat fulfillment inventory."
      actions={
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white border border-[#E9E4D9] text-xs font-medium text-[#183D32] hover:bg-[#F8F6F0] cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      }
    >
      <div className="space-y-6">
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

        {loading && !data ? (
          <LoadingSkeleton rows={6} />
        ) : (
          <>
            {/* Side-by-side Dual Pool Summary Cards */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <AdminCard className="border-l-4 border-l-[#183D32]">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <span className="text-[11px] uppercase tracking-wider font-semibold text-[#888B83]">
                      Pool 1 • Local Storefront
                    </span>
                    <h2 className="font-admin-serif text-xl font-semibold text-[#183D32] mt-0.5">
                      SURAT INVENTORY
                    </h2>
                  </div>
                  <Link
                    to="/admin/inventory/surat"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#183D32] text-white text-xs font-medium hover:bg-[#245746]"
                  >
                    <span>Manage Surat</span>
                    <ArrowRight className="w-3.5 h-3.5 text-[#C8A96B]" />
                  </Link>
                </div>
                <div className="grid grid-cols-3 gap-4 mt-5 pt-4 border-t border-[#E9E4D9]">
                  <div>
                    <div className="text-[11px] text-[#888B83]">Available Units</div>
                    <div className="text-xl font-bold text-[#183D32] tabular-nums mt-0.5">
                      {surat.totalQuantity ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#888B83]">Low Stock Alerts</div>
                    <div className="text-xl font-bold text-[#C65B50] tabular-nums mt-0.5">
                      {surat.lowStockCount ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#888B83]">Cost Valuation</div>
                    <div className="text-xl font-bold text-[#252923] tabular-nums mt-0.5">
                      {formatINR(surat.valuation ?? 0)}
                    </div>
                    <div className="text-[10px] text-[#70746B] mt-0.5">
                      Purchase price only (excl. shipping)
                    </div>
                  </div>
                </div>
              </AdminCard>

              <AdminCard className="border-l-4 border-l-[#C8A96B]">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <span className="text-[11px] uppercase tracking-wider font-semibold text-[#8F6C2B]">
                      Pool 2 • Pan-India Sourcing &amp; On-Demand
                    </span>
                    <h2 className="font-admin-serif text-xl font-semibold text-[#183D32] mt-0.5">
                      NON-SURAT INVENTORY
                    </h2>
                  </div>
                  <Link
                    to="/admin/inventory/non-surat"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#FAF3E3] text-[#8F6C2B] border border-[#E8D5A7] text-xs font-semibold hover:bg-[#f2e5c7]"
                  >
                    <span>Manage Non-Surat</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
                <div className="grid grid-cols-4 gap-3 mt-5 pt-4 border-t border-[#E9E4D9]">
                  <div>
                    <div className="text-[11px] text-[#888B83]">Enabled SKUs</div>
                    <div className="text-lg font-bold text-[#183D32] tabular-nums mt-0.5">
                      {ns.enabledProducts ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#888B83]">Available</div>
                    <div className="text-lg font-bold text-[#245746] tabular-nums mt-0.5">
                      {ns.availableStock ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#888B83]">Reserved</div>
                    <div className="text-lg font-bold text-[#8F6C2B] tabular-nums mt-0.5">
                      {ns.reservedStock ?? 0}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#888B83]">Pending Reqs</div>
                    <div className="text-lg font-bold text-[#1E568A] tabular-nums mt-0.5">
                      {ns.pendingRequests ?? 0}
                    </div>
                  </div>
                </div>
              </AdminCard>
            </div>

            {/* Quick Navigation Submodules */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <Link to="/admin/inventory/non-surat" className="block">
                <AdminCard padding="p-4" className="hover:border-[#183D32]/40 transition-colors h-full">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-[#E7F3EE] text-[#183D32]">
                      <Boxes className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-[#183D32]">Non-Surat Inventory</div>
                      <div className="text-[11px] text-[#888B83]">Availability modes &amp; stock</div>
                    </div>
                  </div>
                </AdminCard>
              </Link>
              <Link to="/admin/inventory/requests" className="block">
                <AdminCard padding="p-4" className="hover:border-[#183D32]/40 transition-colors h-full">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-[#FAF3E3] text-[#8F6C2B]">
                      <ClipboardList className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-[#183D32]">
                        Non-Surat Requests ({ns.pendingRequests ?? 0})
                      </div>
                      <div className="text-[11px] text-[#888B83]">Review, allocate &amp; confirm</div>
                    </div>
                  </div>
                </AdminCard>
              </Link>
              <Link to="/admin/inventory/procurement" className="block">
                <AdminCard padding="p-4" className="hover:border-[#183D32]/40 transition-colors h-full">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-[#EAF2FA] text-[#1E568A]">
                      <Truck className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-[#183D32]">
                        Procurement ({ns.procurementRequired ?? 0} needed)
                      </div>
                      <div className="text-[11px] text-[#888B83]">Source &amp; receive stock</div>
                    </div>
                  </div>
                </AdminCard>
              </Link>
              <Link to="/admin/inventory/transactions" className="block">
                <AdminCard padding="p-4" className="hover:border-[#183D32]/40 transition-colors h-full">
                  <div className="flex items-center gap-3">
                    <div className="p-2.5 rounded-xl bg-[#F3F1EC] text-[#5C6058]">
                      <History className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-[#183D32]">Inventory Transactions</div>
                      <div className="text-[11px] text-[#888B83]">Isolated Surat &amp; Non-Surat logs</div>
                    </div>
                  </div>
                </AdminCard>
              </Link>
            </div>

            {/* Isolation Guarantee Banner */}
            <div className="p-3.5 rounded-2xl bg-[#E7F3EE] border border-[#B7DEC9] text-xs text-[#183D32] flex items-center gap-2.5">
              <ShieldCheck className="w-4 h-4 shrink-0 text-[#245746]" />
              <span>
                <strong>Strict Inventory Isolation Active:</strong> Non-Surat orders, reservations, and procurement never read from or modify Surat stock.
              </span>
            </div>

            {/* Combined Comparison Matrix */}
            <AdminCard>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div>
                  <h3 className="font-admin-serif text-lg font-semibold text-[#183D32]">
                    Dual Inventory Product Matrix ({matrix.length})
                  </h3>
                  <p className="text-xs text-[#888B83]">
                    Read-only side-by-side visibility across both independent stock pools.
                  </p>
                </div>
                <input
                  type="search"
                  value={search}
                  onChange={e => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search product or SKU..."
                  className="px-3.5 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0] text-xs w-full sm:w-64"
                />
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E9E4D9] text-[#888B83] uppercase text-[11px]">
                      <th className="py-2.5 pr-3">Product</th>
                      <th className="py-2.5 pr-3">SKU</th>
                      <th className="py-2.5 pr-3">Surat Stock</th>
                      <th className="py-2.5 pr-3">Non-Surat Avail</th>
                      <th className="py-2.5 pr-3">Non-Surat Reserved</th>
                      <th className="py-2.5 pr-3">Non-Surat Mode</th>
                      <th className="py-2.5">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E9E4D9]">
                    {paged.map((row: any) => (
                      <tr key={row.productId} className="hover:bg-[#F8F6F0]/70">
                        <td className="py-3 pr-3 font-medium text-[#183D32]">{row.name}</td>
                        <td className="py-3 pr-3 font-mono text-[11px] text-[#5C6058]">{row.sku || '—'}</td>
                        <td className="py-3 pr-3 font-semibold tabular-nums text-[#183D32]">
                          {row.suratStock} {row.unit}
                        </td>
                        <td className="py-3 pr-3 font-semibold tabular-nums text-[#245746]">
                          {row.nonSuratAvailable} {row.unit}
                          {row.nonSuratAvailable <= row.nonSuratMinAlert && row.nonSuratIsEnabled && (
                            <AlertTriangle className="inline w-3.5 h-3.5 ml-1 text-[#C65B50]" />
                          )}
                        </td>
                        <td className="py-3 pr-3 tabular-nums text-[#8F6C2B]">
                          {row.nonSuratReserved} {row.unit}
                        </td>
                        <td className="py-3 pr-3">
                          <StatusBadge
                            status={row.nonSuratIsEnabled ? row.nonSuratAvailabilityMode : 'DISABLED'}
                            tone={
                              !row.nonSuratIsEnabled || row.nonSuratAvailabilityMode === 'UNAVAILABLE'
                                ? 'red'
                                : row.nonSuratAvailabilityMode === 'READY_STOCK'
                                  ? 'emerald'
                                  : 'gold'
                            }
                          />
                        </td>
                        <td className="py-3">
                          <Link
                            to={`/admin/inventory/non-surat?q=${encodeURIComponent(row.name)}`}
                            className="text-xs font-semibold text-[#183D32] hover:underline"
                          >
                            Configure →
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {matrix.length > perPage && (
                <div className="mt-4">
                  <PaginationBar page={page} totalPages={totalPages} totalItems={matrix.length} onPageChange={setPage} />
                </div>
              )}
            </AdminCard>
          </>
        )}
      </div>
    </AdminLayout>
  );
}
