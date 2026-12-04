import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Boxes,
  Edit3,
  History,
  RefreshCw,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import AdminLayout from '../../components/AdminLayout';
import {
  AdminCard,
  AdminModal,
  ConfirmDialog,
  EmptyState,
  LoadingSkeleton,
  PaginationBar,
  StatusBadge,
  ToastBanner,
} from '../../components/admin/AdminUI';
import { apiRequest, ApiError } from '../../services/api';
import { formatINR } from '../../utils/priceCalculator';

type SortKey = 'name_asc' | 'avail_asc' | 'avail_desc' | 'reserved_desc' | 'updated_desc';

export default function AdminNonSuratInventory() {
  const [searchParams] = useSearchParams();
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [search, setSearch] = useState(() => searchParams.get('q') || '');
  const [modeFilter, setModeFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [sortBy, setSortBy] = useState<SortKey>('name_asc');
  const [page, setPage] = useState(1);
  const perPage = 12;

  // Edit Availability Modal State
  const [editItem, setEditItem] = useState<any | null>(null);
  const [isEnabled, setIsEnabled] = useState(true);
  const [availabilityMode, setAvailabilityMode] = useState<'READY_STOCK' | 'ON_DEMAND' | 'UNAVAILABLE'>('ON_DEMAND');
  const [minimumStockAlert, setMinimumStockAlert] = useState('5');
  const [maximumOrderQuantity, setMaximumOrderQuantity] = useState('');
  const [estimatedProcurementDays, setEstimatedProcurementDays] = useState('3');
  const [estimatedDeliveryDays, setEstimatedDeliveryDays] = useState('5');
  const [adminNotes, setAdminNotes] = useState('');

  // Stock Adjustment Modal + Confirmation State
  const [adjustItem, setAdjustItem] = useState<any | null>(null);
  const [movementType, setMovementType] = useState<'stock_in' | 'stock_out' | 'adjustment'>('stock_in');
  const [adjQuantity, setAdjQuantity] = useState('10');
  const [adjReason, setAdjReason] = useState('');
  const [confirmAdjustOpen, setConfirmAdjustOpen] = useState(false);

  // Stock History Modal State
  const [historyItem, setHistoryItem] = useState<any | null>(null);
  const [historyTxs, setHistoryTxs] = useState<any[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<any>('/api/admin/inventory/non-surat');
      setData(res);
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load Non-Surat inventory.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  useEffect(() => {
    setPage(1);
  }, [search, modeFilter, categoryFilter, lowStockOnly, sortBy]);

  const filteredItems = useMemo(() => {
    const raw = (data?.items || []) as any[];
    const q = search.trim().toLowerCase();
    const list = raw.filter(it => {
      if (q && !it.productName.toLowerCase().includes(q) && !it.sku.toLowerCase().includes(q)) return false;
      if (categoryFilter !== 'all' && it.categoryId !== categoryFilter) return false;
      if (modeFilter === 'DISABLED' && it.isEnabled) return false;
      if (modeFilter !== 'ALL' && modeFilter !== 'DISABLED' && it.availabilityMode !== modeFilter) return false;
      if (lowStockOnly && !it.isLowStock) return false;
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'avail_asc') return Number(a.availableQuantity) - Number(b.availableQuantity);
      if (sortBy === 'avail_desc') return Number(b.availableQuantity) - Number(a.availableQuantity);
      if (sortBy === 'reserved_desc') return Number(b.reservedQuantity) - Number(a.reservedQuantity);
      if (sortBy === 'updated_desc') return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
      return a.productName.localeCompare(b.productName);
    });
    return list;
  }, [data, search, modeFilter, categoryFilter, lowStockOnly, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / perPage));
  const pagedItems = filteredItems.slice((page - 1) * perPage, page * perPage);
  const stats = data?.stats || {};
  const categories = data?.categories || [];

  const openEditModal = (it: any) => {
    setEditItem(it);
    setIsEnabled(Boolean(it.isEnabled));
    setAvailabilityMode(it.availabilityMode || 'ON_DEMAND');
    setMinimumStockAlert(String(it.minimumStockAlert ?? 5));
    setMaximumOrderQuantity(it.maximumOrderQuantity != null ? String(it.maximumOrderQuantity) : '');
    setEstimatedProcurementDays(String(it.estimatedProcurementDays ?? 3));
    setEstimatedDeliveryDays(String(it.estimatedDeliveryDays ?? 5));
    setAdminNotes(it.adminNotes || '');
  };

  const handleSaveAvailability = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editItem) return;
    setSaving(true);
    try {
      await apiRequest(`/api/admin/inventory/non-surat/${encodeURIComponent(editItem.productId)}/availability`, {
        method: 'PUT',
        body: {
          isEnabled,
          availabilityMode,
          minimumStockAlert: Math.max(0, Number(minimumStockAlert) || 0),
          maximumOrderQuantity: maximumOrderQuantity.trim() ? Math.max(0.1, Number(maximumOrderQuantity)) : null,
          estimatedProcurementDays: Math.max(0, Number(estimatedProcurementDays) || 0),
          estimatedDeliveryDays: Math.max(1, Number(estimatedDeliveryDays) || 1),
          adminNotes: adminNotes.trim(),
        },
      });
      setToast({ type: 'ok', text: `Saved Non-Surat availability for ${editItem.productName}.` });
      setEditItem(null);
      await load();
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to save availability settings.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleExecuteAdjustment = async () => {
    if (!adjustItem) return;
    setSaving(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/admin/inventory/non-surat/adjust', {
        method: 'POST',
        body: {
          productId: adjustItem.productId,
          movementType,
          quantity: Math.max(0, Number(adjQuantity) || 0),
          reason: adjReason.trim(),
          confirmed: true,
        },
      });
      setToast({ type: 'ok', text: res.message });
      setConfirmAdjustOpen(false);
      setAdjustItem(null);
      setAdjReason('');
      await load();
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Non-Surat stock adjustment failed.',
      });
    } finally {
      setSaving(false);
    }
  };

  const openHistoryModal = async (it: any) => {
    setHistoryItem(it);
    setHistoryLoading(true);
    try {
      const res = await apiRequest<{ transactions: any[] }>(
        `/api/admin/inventory/transactions?inventoryType=NON_SURAT&productId=${encodeURIComponent(it.productId)}`
      );
      setHistoryTxs(res.transactions || []);
    } catch {
      setHistoryTxs([]);
    } finally {
      setHistoryLoading(false);
    }
  };

  const statCards = [
    { label: 'Enabled Non-Surat Products', value: stats.enabledProducts ?? 0, tone: 'text-[#183D32]' },
    { label: 'Available Stock', value: stats.availableStock ?? 0, tone: 'text-[#245746]' },
    { label: 'Reserved Stock', value: stats.reservedStock ?? 0, tone: 'text-[#8F6C2B]' },
    { label: 'Pending Requests', value: stats.pendingRequests ?? 0, tone: 'text-[#1E568A]' },
    { label: 'Procurement Required', value: stats.procurementRequired ?? 0, tone: 'text-[#C65B50]' },
    { label: 'Low Stock Products', value: stats.lowStockProducts ?? 0, tone: 'text-[#C65B50]' },
  ];

  return (
    <AdminLayout
      title="Non-Surat Inventory Dashboard"
      subtitle="Configure Non-Surat availability modes, reserved stock, and procurement buffers independently of Surat stock."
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

        {/* 6 Live KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-4">
          {statCards.map(c => (
            <AdminCard key={c.label} padding="p-4">
              <div className="text-[11px] font-medium text-[#888B83] leading-snug">{c.label}</div>
              <div className={`text-2xl font-bold tabular-nums mt-1 ${c.tone}`}>{c.value}</div>
            </AdminCard>
          ))}
        </div>

        {/* Filters */}
        <AdminCard padding="p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-[#888B83] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Search product name or SKU..."
                className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0] text-xs"
              />
            </div>

            <select
              value={modeFilter}
              onChange={e => setModeFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0] text-xs"
            >
              <option value="ALL">All Availability Modes</option>
              <option value="READY_STOCK">READY STOCK</option>
              <option value="ON_DEMAND">ON DEMAND</option>
              <option value="UNAVAILABLE">UNAVAILABLE</option>
              <option value="DISABLED">Disabled</option>
            </select>

            <select
              value={categoryFilter}
              onChange={e => setCategoryFilter(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0] text-xs"
            >
              <option value="all">All Categories</option>
              {categories.map((c: any) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-2">
              <select
                value={sortBy}
                onChange={e => setSortBy(e.target.value as SortKey)}
                className="flex-1 px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0] text-xs"
              >
                <option value="name_asc">Name (A-Z)</option>
                <option value="avail_asc">Lowest Stock</option>
                <option value="avail_desc">Highest Stock</option>
                <option value="reserved_desc">Most Reserved</option>
                <option value="updated_desc">Recently Updated</option>
              </select>
              <label className="inline-flex items-center gap-1.5 text-xs text-[#183D32] cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={lowStockOnly}
                  onChange={e => setLowStockOnly(e.target.checked)}
                  className="accent-[#183D32]"
                />
                <span>Low Stock</span>
              </label>
            </div>
          </div>
        </AdminCard>

        {/* Product Table */}
        <AdminCard>
          {loading && !data ? (
            <LoadingSkeleton rows={8} />
          ) : pagedItems.length === 0 ? (
            <EmptyState
              icon={Boxes}
              title="No Non-Surat Inventory Rows Match"
              description="Adjust filters or search query to inspect product records."
            />
          ) : (
            <div className="space-y-3">
              <div className="px-3 py-2 rounded-xl bg-[#FDFBF7] border border-[#E9E4D9] text-[11px] text-[#5C6058]">
                <strong className="text-[#183D32]">Note:</strong> Purchase price &amp; inventory valuation do not include shipping cost.
              </div>
              <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E9E4D9] text-[#888B83] uppercase text-[11px]">
                    <th className="py-2.5 pr-3">Product</th>
                    <th className="py-2.5 pr-3">SKU</th>
                    <th className="py-2.5 pr-3">Surat Stock (Ref)</th>
                    <th className="py-2.5 pr-3">NS Available</th>
                    <th className="py-2.5 pr-3">NS Reserved</th>
                    <th className="py-2.5 pr-3">Purchase Price</th>
                    <th className="py-2.5 pr-3">Valuation</th>
                    <th className="py-2.5 pr-3">Availability Mode</th>
                    <th className="py-2.5 pr-3">Min Stock</th>
                    <th className="py-2.5 pr-3">Last Updated</th>
                    <th className="py-2.5">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9E4D9]">
                  {pagedItems.map(it => (
                    <tr key={it.productId} className="hover:bg-[#F8F6F0]/70">
                      <td className="py-3 pr-3">
                        <div className="flex items-center gap-2.5">
                          <img
                            src={it.image}
                            alt={it.productName}
                            className="w-9 h-9 rounded-lg object-cover border border-[#E9E4D9] shrink-0"
                          />
                          <div>
                            <div className="font-semibold text-[#183D32]">{it.productName}</div>
                            <div className="text-[11px] text-[#888B83]">{it.categoryName}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 pr-3 font-mono text-[11px] text-[#5C6058]">{it.sku || '—'}</td>
                      <td className="py-3 pr-3 tabular-nums text-[#888B83]" title="Read-only Surat inventory reference">
                        {it.suratStock} {it.unit}
                      </td>
                      <td className="py-3 pr-3 font-bold tabular-nums text-[#183D32]">
                        {it.availableQuantity} {it.unit}
                      </td>
                      <td className="py-3 pr-3 font-semibold tabular-nums text-[#8F6C2B]">
                        {it.reservedQuantity} {it.unit}
                      </td>
                      <td className="py-3 pr-3 whitespace-nowrap tabular-nums">
                        <div className="font-semibold text-[#183D32]">
                          {formatINR(Number(it.purchasePrice || 0))}
                          <span className="text-[10px] font-normal text-[#888B83]">/{it.unit}</span>
                        </div>
                        <div className="text-[10px] text-[#888B83]">Excl. shipping</div>
                      </td>
                      <td className="py-3 pr-3 font-semibold tabular-nums text-[#252923]">
                        {formatINR(Number(it.valuation || 0))}
                      </td>
                      <td className="py-3 pr-3">
                        <div className="flex flex-col gap-1 items-start">
                          <StatusBadge
                            status={it.isEnabled ? it.availabilityMode : 'DISABLED'}
                            tone={
                              !it.isEnabled || it.availabilityMode === 'UNAVAILABLE'
                                ? 'red'
                                : it.availabilityMode === 'READY_STOCK'
                                  ? 'emerald'
                                  : 'gold'
                            }
                          />
                        </div>
                      </td>
                      <td className="py-3 pr-3 tabular-nums">{it.minimumStockAlert} {it.unit}</td>
                      <td className="py-3 pr-3 text-[#888B83]">
                        {it.updatedAt ? new Date(it.updatedAt).toLocaleDateString('en-IN') : '—'}
                      </td>
                      <td className="py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(it)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#183D32] text-white text-[11px] font-medium hover:bg-[#245746] cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3 text-[#C8A96B]" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setAdjustItem(it);
                              setMovementType('stock_in');
                              setAdjQuantity('10');
                              setAdjReason('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FAF3E3] text-[#8F6C2B] border border-[#E8D5A7] text-[11px] font-semibold cursor-pointer"
                          >
                            <SlidersHorizontal className="w-3 h-3" />
                            <span>Stock</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openHistoryModal(it)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#E9E4D9] text-[#5C6058] hover:text-[#183D32] cursor-pointer"
                            title="View Non-Surat Stock History"
                          >
                            <History className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </div>
          )}

          {filteredItems.length > perPage && (
            <div className="mt-4">
              <PaginationBar page={page} totalPages={totalPages} totalItems={filteredItems.length} onPageChange={setPage} />
            </div>
          )}
        </AdminCard>

        {/* Edit Availability Modal */}
        <AdminModal
          open={Boolean(editItem)}
          onClose={() => setEditItem(null)}
          title={`Non-Surat Availability: ${editItem?.productName || ''}`}
          subtitle={`SKU ${editItem?.sku || 'N/A'} • Cost Valuation: ${formatINR(editItem?.valuation || 0)}`}
        >
          <form onSubmit={handleSaveAvailability} className="space-y-4 text-xs">
            <label className="flex items-center justify-between p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] cursor-pointer">
              <div>
                <div className="font-semibold text-[#183D32]">Enable Non-Surat Availability</div>
                <div className="text-[11px] text-[#888B83]">Does not change Surat storefront availability.</div>
              </div>
              <input
                type="checkbox"
                checked={isEnabled}
                onChange={e => setIsEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#183D32]"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block font-semibold text-[#183D32] mb-1">Availability Mode</label>
                <select
                  value={availabilityMode}
                  onChange={e => setAvailabilityMode(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9] bg-white"
                >
                  <option value="READY_STOCK">READY_STOCK (Instant Checkout from Non-Surat Stock)</option>
                  <option value="ON_DEMAND">ON_DEMAND (Customer Order Request &amp; Admin Review)</option>
                  <option value="UNAVAILABLE">UNAVAILABLE (Blocked Outside Surat)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#183D32] mb-1">
                  Minimum Stock Alert ({editItem?.unit || 'kg'})
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={minimumStockAlert}
                  onChange={e => setMinimumStockAlert(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#183D32] mb-1">
                  Maximum Order Quantity (Optional Cap)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={maximumOrderQuantity}
                  onChange={e => setMaximumOrderQuantity(e.target.value)}
                  placeholder="No limit"
                  className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-[#183D32] mb-1">Procurement (Days)</label>
                  <input
                    type="number"
                    min={0}
                    value={estimatedProcurementDays}
                    onChange={e => setEstimatedProcurementDays(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-[#183D32] mb-1">Delivery (Days)</label>
                  <input
                    type="number"
                    min={1}
                    value={estimatedDeliveryDays}
                    onChange={e => setEstimatedDeliveryDays(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block font-semibold text-[#183D32] mb-1">Internal Admin Notes</label>
              <textarea
                rows={3}
                value={adminNotes}
                onChange={e => setAdminNotes(e.target.value)}
                placeholder="Sourcing notes, vendor lead time, packing guidance..."
                className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditItem(null)}
                className="px-4 py-2 rounded-xl border border-[#E9E4D9] bg-white text-[#5C6058] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-xl bg-[#183D32] text-white font-semibold hover:bg-[#245746] cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Non-Surat Settings'}
              </button>
            </div>
          </form>
        </AdminModal>

        {/* Adjust Non-Surat Stock Modal */}
        <AdminModal
          open={Boolean(adjustItem)}
          onClose={() => setAdjustItem(null)}
          title={`Adjust Non-Surat Stock: ${adjustItem?.productName || ''}`}
          subtitle={`Current Non-Surat Available: ${adjustItem?.availableQuantity ?? 0} ${adjustItem?.unit || 'kg'} • Reserved: ${adjustItem?.reservedQuantity ?? 0}`}
        >
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-[#183D32] mb-1">Movement Type</label>
                <select
                  value={movementType}
                  onChange={e => setMovementType(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9] bg-white"
                >
                  <option value="stock_in">Stock In (+)</option>
                  <option value="stock_out">Stock Out (-)</option>
                  <option value="adjustment">Exact Quantity Reset (=)</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#183D32] mb-1">
                  Quantity ({adjustItem?.unit || 'kg'})
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={adjQuantity}
                  onChange={e => setAdjQuantity(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-[#183D32] mb-1">
                Mandatory Audit Reason *
              </label>
              <input
                type="text"
                value={adjReason}
                onChange={e => setAdjReason(e.target.value)}
                placeholder="e.g. Initial Non-Surat stock allocation / physical recount"
                className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjustItem(null)}
                className="px-4 py-2 rounded-xl border border-[#E9E4D9] bg-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!adjReason.trim()}
                onClick={() => setConfirmAdjustOpen(true)}
                className="px-5 py-2 rounded-xl bg-[#183D32] text-white font-semibold disabled:opacity-50 cursor-pointer"
              >
                Review &amp; Confirm
              </button>
            </div>
          </div>
        </AdminModal>

        <ConfirmDialog
          open={confirmAdjustOpen}
          title="Confirm Non-Surat Stock Adjustment"
          message={`Update Non-Surat inventory for ${adjustItem?.productName || 'product'} (${movementType.replace('_', ' ')} ${adjQuantity} ${adjustItem?.unit || ''})? Surat inventory will remain completely untouched.`}
          confirmLabel={saving ? 'Applying...' : 'Confirm Adjustment'}
          onConfirm={handleExecuteAdjustment}
          onCancel={() => setConfirmAdjustOpen(false)}
        />

        {/* Stock History Modal */}
        <AdminModal
          open={Boolean(historyItem)}
          onClose={() => setHistoryItem(null)}
          title={`Non-Surat Ledger: ${historyItem?.productName || ''}`}
          subtitle="Isolated NON_SURAT stock audit transactions"
          maxWidth="max-w-3xl"
        >
          {historyLoading ? (
            <LoadingSkeleton rows={4} />
          ) : historyTxs.length === 0 ? (
            <p className="text-xs text-[#888B83] py-6 text-center">No Non-Surat transactions recorded yet for this product.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E9E4D9] text-[#888B83] uppercase text-[10px]">
                    <th className="py-2 pr-2">Timestamp</th>
                    <th className="py-2 pr-2">Type</th>
                    <th className="py-2 pr-2">Avail Before → After</th>
                    <th className="py-2 pr-2">Reserved Before → After</th>
                    <th className="py-2 pr-2">By</th>
                    <th className="py-2">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9E4D9]">
                  {historyTxs.map(tx => (
                    <tr key={tx.id}>
                      <td className="py-2 pr-2 text-[#5C6058]">
                        {new Date(tx.timestamp).toLocaleString('en-IN')}
                      </td>
                      <td className="py-2 pr-2 font-mono text-[10px] font-semibold text-[#183D32]">
                        {tx.transactionType || tx.movementType}
                      </td>
                      <td className="py-2 pr-2 tabular-nums">
                        {tx.previousAvailableQuantity ?? tx.previousStock} →{' '}
                        <strong>{tx.newAvailableQuantity ?? tx.updatedStock}</strong>
                      </td>
                      <td className="py-2 pr-2 tabular-nums">
                        {tx.previousReservedQuantity ?? 0} → {tx.newReservedQuantity ?? 0}
                      </td>
                      <td className="py-2 pr-2">{tx.performedBy || tx.adminName}</td>
                      <td className="py-2 text-[#5C6058]">{tx.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AdminModal>
      </div>
    </AdminLayout>
  );
}
