import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CheckCircle2,
  ClipboardCheck,
  PackageCheck,
  RefreshCw,
  Search,
  Send,
  Truck,
  XCircle,
} from 'lucide-react';
import AdminLayout from '../../components/AdminLayout';
import {
  AdminCard,
  AdminModal,
  EmptyState,
  LoadingSkeleton,
  StatusBadge,
  ToastBanner,
} from '../../components/admin/AdminUI';
import { apiRequest, ApiError } from '../../services/api';
import { formatINR } from '../../utils/priceCalculator';

const STATUS_TABS = [
  { id: 'ALL', label: 'All Requests' },
  { id: 'PENDING_ADMIN_REVIEW', label: 'Pending Review' },
  { id: 'UNDER_REVIEW', label: 'Under Review' },
  { id: 'PROCUREMENT_REQUIRED', label: 'Procurement Required' },
  { id: 'STOCK_ALLOCATED', label: 'Stock Allocated' },
  { id: 'AWAITING_CUSTOMER_CONFIRMATION', label: 'Awaiting Confirmation' },
  { id: 'CONFIRMED', label: 'Confirmed' },
  { id: 'PROCESSING', label: 'Processing' },
  { id: 'DISPATCHED', label: 'Dispatched' },
  { id: 'COMPLETED', label: 'Completed' },
  { id: 'REJECTED', label: 'Rejected' },
  { id: 'CANCELLED', label: 'Cancelled' },
];

export default function AdminNonSuratRequests() {
  const navigate = useNavigate();
  const [requests, setRequests] = useState<any[]>([]);
  const [selected, setSelected] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting, setActing] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [statusFilter, setStatusFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const [cityFilter, setCityFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  // Reject / Cancel Modal
  const [rejectModalOpen, setRejectModalOpen] = useState(false);
  const [rejectMode, setRejectMode] = useState<'reject' | 'cancel'>('reject');
  const [reasonDraft, setReasonDraft] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== 'ALL') qs.set('status', statusFilter);
      if (search.trim()) qs.set('q', search.trim());
      if (cityFilter.trim()) qs.set('city', cityFilter.trim());
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);
      const res = await apiRequest<{ requests: any[] }>(`/api/admin/non-surat-requests?${qs.toString()}`);
      const list = res.requests || [];
      setRequests(list);
      if (selected) {
        const refreshed = list.find(r => r.id === selected.id);
        setSelected(refreshed || list[0] || null);
      } else if (list.length > 0) {
        setSelected(list[0]);
      }
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load Non-Surat requests.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [statusFilter, cityFilter, dateFrom, dateTo]);

  const runAction = async (endpoint: string, body: Record<string, unknown> = {}) => {
    setActing(true);
    try {
      const res = await apiRequest<{ message: string; request?: any }>(endpoint, {
        method: 'POST',
        body,
      });
      setToast({ type: 'ok', text: res.message || 'Action completed.' });
      await load();
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Action failed.',
      });
    } finally {
      setActing(false);
    }
  };

  const handleRejectOrCancelSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    if (rejectMode === 'reject' && reasonDraft.trim().length < 3) {
      setToast({ type: 'err', text: 'Rejection explanation is mandatory (min 3 characters).' });
      return;
    }
    const endpoint = `/api/admin/non-surat-requests/${encodeURIComponent(selected.requestNumber)}/${rejectMode}`;
    setRejectModalOpen(false);
    await runAction(endpoint, { reason: reasonDraft.trim() || 'Cancelled by administrator' });
    setReasonDraft('');
  };

  return (
    <AdminLayout
      title="Non-Surat Order Requests"
      subtitle="Review, procure, allocate Non-Surat stock, and confirm customer orders without touching Surat inventory."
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
      <div className="space-y-5">
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

        {/* Status Tabs */}
        <div className="flex flex-wrap gap-1.5">
          {STATUS_TABS.map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer transition-colors ${
                statusFilter === tab.id
                  ? 'bg-[#183D32] text-white border-[#183D32]'
                  : 'bg-white text-[#5C6058] border-[#E9E4D9] hover:border-[#183D32]/40'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Search & Attribute Filters */}
        <AdminCard padding="p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <div className="relative lg:col-span-2 flex gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-[#888B83] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === 'Enter') void load();
                  }}
                  placeholder="Request ID, customer, product, SKU..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
                />
              </div>
              <button
                type="button"
                onClick={load}
                className="px-3 py-2 rounded-xl bg-[#183D32] text-white font-medium cursor-pointer"
              >
                Go
              </button>
            </div>
            <input
              type="text"
              value={cityFilter}
              onChange={e => setCityFilter(e.target.value)}
              placeholder="Filter by City..."
              className="px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
            />
            <input
              type="date"
              value={dateFrom}
              onChange={e => setDateFrom(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
            />
            <input
              type="date"
              value={dateTo}
              onChange={e => setDateTo(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
            />
          </div>
        </AdminCard>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Request Table */}
          <AdminCard className="lg:col-span-7">
            {loading && requests.length === 0 ? (
              <LoadingSkeleton rows={6} />
            ) : requests.length === 0 ? (
              <EmptyState
                icon={ClipboardCheck}
                title="No Non-Surat Requests Found"
                description="Requests submitted outside Surat for On-Demand items appear here."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E9E4D9] text-[#888B83] uppercase text-[11px]">
                      <th className="py-2.5 pr-3">Request ID</th>
                      <th className="py-2.5 pr-3">Customer</th>
                      <th className="py-2.5 pr-3">Product</th>
                      <th className="py-2.5 pr-3">Qty</th>
                      <th className="py-2.5 pr-3">Est. Total</th>
                      <th className="py-2.5">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E9E4D9]">
                    {requests.map(r => (
                      <tr
                        key={r.id}
                        onClick={() => setSelected(r)}
                        className={`cursor-pointer ${
                          selected?.id === r.id ? 'bg-[#FAF3E3]' : 'hover:bg-[#F8F6F0]'
                        }`}
                      >
                        <td className="py-3 pr-3 font-bold text-[#183D32]">
                          <div>#{r.requestNumber}</div>
                          <div className="text-[10px] text-[#888B83]">
                            {new Date(r.createdAt).toLocaleDateString('en-IN')}
                          </div>
                        </td>
                        <td className="py-3 pr-3">
                          <div className="font-medium text-[#252923]">{r.customerName}</div>
                          <div className="text-[11px] text-[#888B83]">
                            {r.city}, {r.state}
                          </div>
                        </td>
                        <td className="py-3 pr-3">
                          <div className="font-medium text-[#183D32] truncate max-w-[160px]">
                            {r.productName}
                          </div>
                          <div className="text-[10px] font-mono text-[#888B83]">{r.productSku}</div>
                        </td>
                        <td className="py-3 pr-3 tabular-nums">
                          {r.requestedQuantity} {r.unit}
                        </td>
                        <td className="py-3 pr-3 font-bold tabular-nums text-[#183D32]">
                          {formatINR(r.estimatedOrderTotal)}
                        </td>
                        <td className="py-3">
                          <StatusBadge status={r.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </AdminCard>

          {/* Detail Inspector & Workflow Actions */}
          <div className="lg:col-span-5">
            {selected ? (
              <AdminCard className="space-y-4 sticky top-20 text-xs">
                <div className="flex items-start justify-between gap-2 pb-3 border-b border-[#E9E4D9]">
                  <div>
                    <div className="text-[10px] uppercase tracking-wider text-[#8F6C2B] font-semibold">
                      Fulfillment Source: NON-SURAT
                    </div>
                    <h3 className="font-admin-serif text-xl font-semibold text-[#183D32]">
                      #{selected.requestNumber}
                    </h3>
                    <div className="text-[11px] text-[#888B83]">
                      Customer ID: {selected.customerId} • {new Date(selected.createdAt).toLocaleString('en-IN')}
                    </div>
                  </div>
                  <StatusBadge status={selected.status} />
                </div>

                {/* Customer & Shipping Info */}
                <div className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] space-y-1">
                  <div className="font-semibold text-[#183D32]">{selected.customerName}</div>
                  <div>
                    {selected.customerPhone} • {selected.customerEmail}
                  </div>
                  <div className="text-[#5C6058]">
                    {selected.addressText || `${selected.city}, ${selected.state} - ${selected.postalCode}`}
                  </div>
                </div>

                {/* Product & Financial Breakdown */}
                <div className="space-y-2 border-b border-[#E9E4D9] pb-3">
                  {(selected.items || []).map((it: any, i: number) => (
                    <div key={`${it.productId}_${i}`} className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={it.productImage || selected.productImage}
                          alt={it.productName}
                          className="w-9 h-9 rounded-lg object-cover border border-[#E9E4D9]"
                        />
                        <div className="min-w-0">
                          <div className="font-medium text-[#183D32] truncate">{it.productName}</div>
                          <div className="text-[11px] text-[#888B83]">
                            {it.packQuantity} × {it.weightLabel || it.unit} ({it.requestedQuantity} {it.unit}) @{' '}
                            {formatINR(it.sellingPrice)}
                          </div>
                        </div>
                      </div>
                      <span className="font-bold text-[#183D32] tabular-nums">{formatINR(it.subtotal)}</span>
                    </div>
                  ))}
                  <div className="pt-2 space-y-1 text-[11px] border-t border-[#E9E4D9]">
                    <div className="flex justify-between">
                      <span>Shipping Charges</span>
                      <span>{formatINR(selected.shippingCharges || 0)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span>GST ({selected.taxRate ?? 0}%)</span>
                      <span>{formatINR(selected.taxAmount || 0)}</span>
                    </div>
                    <div className="flex justify-between font-bold text-sm text-[#183D32] pt-1">
                      <span>Estimated Total</span>
                      <span>{formatINR(selected.estimatedOrderTotal)}</span>
                    </div>
                  </div>
                </div>

                {/* Non-Surat Stock Snapshot */}
                <div className="p-3 rounded-xl bg-[#FAF3E3] border border-[#E8D5A7] flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-[#8F6C2B]">Non-Surat Available Stock</div>
                    <div className="text-[11px] text-[#5C6058]">
                      Available: {selected.nonSuratStockSnapshot?.availableQuantity ?? 0} {selected.unit} • Reserved:{' '}
                      {selected.nonSuratStockSnapshot?.reservedQuantity ?? 0}
                    </div>
                  </div>
                  {selected.procurementRequired && (
                    <span className="px-2 py-0.5 rounded-full bg-[#FCECEB] text-[#C65B50] font-semibold text-[10px]">
                      Procurement Needed
                    </span>
                  )}
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap gap-2">
                  {selected.status === 'PENDING_ADMIN_REVIEW' && (
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => runAction(`/api/admin/non-surat-requests/${selected.requestNumber}/review`)}
                      className="px-3 py-1.5 rounded-xl bg-[#EAF2FA] text-[#1E568A] font-semibold cursor-pointer"
                    >
                      1. Review Request
                    </button>
                  )}

                  {['PENDING_ADMIN_REVIEW', 'UNDER_REVIEW', 'PROCUREMENT_REQUIRED'].includes(selected.status) && (
                    <>
                      <button
                        type="button"
                        disabled={acting}
                        onClick={() => runAction(`/api/admin/non-surat-requests/${selected.requestNumber}/approve`)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#183D32] text-white font-semibold cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#C8A96B]" />
                        <span>Approve &amp; Check Stock</span>
                      </button>

                      <button
                        type="button"
                        disabled={acting}
                        onClick={() =>
                          runAction(`/api/admin/non-surat-requests/${selected.requestNumber}/mark-procurement`)
                        }
                        className="px-3 py-1.5 rounded-xl bg-[#FAF3E3] text-[#8F6C2B] border border-[#E8D5A7] font-semibold cursor-pointer"
                      >
                        Mark Procurement Required
                      </button>
                    </>
                  )}

                  {selected.status === 'PROCUREMENT_REQUIRED' && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          navigate(
                            `/admin/inventory/procurement?requestId=${encodeURIComponent(selected.id)}&productId=${encodeURIComponent(selected.productId)}&qty=${selected.requestedQuantity}`
                          )
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#245746] text-white font-semibold cursor-pointer"
                      >
                        <Truck className="w-3.5 h-3.5 text-[#C8A96B]" />
                        <span>Create Procurement</span>
                      </button>
                      <button
                        type="button"
                        disabled={acting}
                        onClick={() =>
                          runAction(`/api/admin/non-surat-requests/${selected.requestNumber}/allocate-stock`)
                        }
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#E7F3EE] text-[#183D32] border border-[#B7DEC9] font-semibold cursor-pointer"
                      >
                        <PackageCheck className="w-3.5 h-3.5" />
                        <span>Allocate Stock</span>
                      </button>
                    </>
                  )}

                  {selected.status === 'STOCK_ALLOCATED' && (
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() =>
                        runAction(`/api/admin/non-surat-requests/${selected.requestNumber}/request-confirmation`)
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#1E568A] text-white font-semibold cursor-pointer"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>Await Customer Confirmation</span>
                    </button>
                  )}

                  {['STOCK_ALLOCATED', 'AWAITING_CUSTOMER_CONFIRMATION'].includes(selected.status) && (
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() => runAction(`/api/admin/non-surat-requests/${selected.requestNumber}/confirm`)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-700 text-white font-semibold cursor-pointer"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Confirm Order</span>
                    </button>
                  )}

                  {selected.status === 'CONFIRMED' && (
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() =>
                        runAction(`/api/admin/non-surat-requests/${selected.requestNumber}/status`, {
                          status: 'PROCESSING',
                        })
                      }
                      className="px-3 py-1.5 rounded-xl bg-[#183D32] text-white font-semibold cursor-pointer"
                    >
                      Move to Processing
                    </button>
                  )}

                  {selected.status === 'PROCESSING' && (
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() =>
                        runAction(`/api/admin/non-surat-requests/${selected.requestNumber}/status`, {
                          status: 'DISPATCHED',
                        })
                      }
                      className="px-3 py-1.5 rounded-xl bg-[#1E568A] text-white font-semibold cursor-pointer"
                    >
                      Mark Dispatched
                    </button>
                  )}

                  {selected.status === 'DISPATCHED' && (
                    <button
                      type="button"
                      disabled={acting}
                      onClick={() =>
                        runAction(`/api/admin/non-surat-requests/${selected.requestNumber}/status`, {
                          status: 'COMPLETED',
                        })
                      }
                      className="px-3 py-1.5 rounded-xl bg-emerald-700 text-white font-semibold cursor-pointer"
                    >
                      Mark Completed
                    </button>
                  )}

                  {!['COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'DISPATCHED', 'CONFIRMED', 'PROCESSING'].includes(
                    selected.status
                  ) && (
                    <button
                      type="button"
                      onClick={() => {
                        setRejectMode('reject');
                        setReasonDraft('');
                        setRejectModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-[#FCECEB] text-[#C65B50] border border-[#F2C3BE] font-semibold cursor-pointer"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      <span>Reject</span>
                    </button>
                  )}

                  {!['COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'DISPATCHED'].includes(selected.status) && (
                    <button
                      type="button"
                      onClick={() => {
                        setRejectMode('cancel');
                        setReasonDraft('');
                        setRejectModalOpen(true);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-white border border-[#E9E4D9] text-[#5C6058] font-medium cursor-pointer"
                    >
                      Cancel Request
                    </button>
                  )}
                </div>

                {selected.convertedOrderNumber && (
                  <div className="p-3 rounded-xl bg-[#E7F3EE] border border-[#B7DEC9] text-[#183D32] font-semibold">
                    Converted to Confirmed Order #{selected.convertedOrderNumber}
                  </div>
                )}

                {/* Audit Trail */}
                <div className="pt-2 border-t border-[#E9E4D9] space-y-1.5 max-h-44 overflow-y-auto">
                  <div className="text-[11px] uppercase tracking-wider font-semibold text-[#888B83]">
                    Audit Trail
                  </div>
                  {(selected.auditTrail || []).map((a: any, idx: number) => (
                    <div key={idx} className="text-[11px] text-[#5C6058]">
                      <span className="font-semibold text-[#183D32]">{a.toStatus}</span> by {a.performedByName} —{' '}
                      {a.reason} ({new Date(a.timestamp).toLocaleString('en-IN')})
                    </div>
                  ))}
                </div>
              </AdminCard>
            ) : (
              <AdminCard>
                <p className="text-xs text-[#888B83] text-center py-10">Select a Non-Surat request to inspect &amp; process.</p>
              </AdminCard>
            )}
          </div>
        </div>

        <AdminModal
          open={rejectModalOpen}
          onClose={() => setRejectModalOpen(false)}
          title={rejectMode === 'reject' ? 'Reject Non-Surat Order Request' : 'Cancel Non-Surat Order Request'}
          subtitle={`Request #${selected?.requestNumber || ''}`}
        >
          <form onSubmit={handleRejectOrCancelSubmit} className="space-y-4 text-xs">
            <div>
              <label className="block font-semibold text-[#183D32] mb-1">
                {rejectMode === 'reject' ? 'Mandatory Rejection Reason *' : 'Cancellation Reason'}
              </label>
              <textarea
                rows={3}
                value={reasonDraft}
                onChange={e => setReasonDraft(e.target.value)}
                required={rejectMode === 'reject'}
                placeholder="Provide explanation for audit log & customer notice..."
                className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-[#E9E4D9] bg-white cursor-pointer"
              >
                Close
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-[#C65B50] text-white font-semibold cursor-pointer"
              >
                Confirm {rejectMode === 'reject' ? 'Rejection' : 'Cancellation'}
              </button>
            </div>
          </form>
        </AdminModal>
      </div>
    </AdminLayout>
  );
}
