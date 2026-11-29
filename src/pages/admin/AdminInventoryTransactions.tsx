import { useEffect, useState } from 'react';
import { History, RefreshCw } from 'lucide-react';
import AdminLayout from '../../components/AdminLayout';
import {
  AdminCard,
  EmptyState,
  LoadingSkeleton,
  StatusBadge,
  ToastBanner,
} from '../../components/admin/AdminUI';
import { apiRequest, ApiError } from '../../services/api';
import { INVENTORY_TX_TYPES } from '../../../shared/dualInventory';

export default function AdminInventoryTransactions() {
  const [transactions, setTransactions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [inventoryType, setInventoryType] = useState<'ALL' | 'SURAT' | 'NON_SURAT'>('ALL');
  const [txType, setTxType] = useState('ALL');
  const [search, setSearch] = useState('');
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({
        inventoryType,
        ...(txType !== 'ALL' ? { transactionType: txType } : {}),
        limit: '250',
      });
      const res = await apiRequest<{ transactions: any[] }>(`/api/admin/inventory/transactions?${qs.toString()}`);
      setTransactions(res.transactions || []);
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load inventory transactions.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [inventoryType, txType]);

  const filtered = transactions.filter(t => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      String(t.productName || '').toLowerCase().includes(q) ||
      String(t.reason || '').toLowerCase().includes(q) ||
      String(t.relatedOrderId || '').toLowerCase().includes(q) ||
      String(t.relatedRequestId || '').toLowerCase().includes(q) ||
      String(t.relatedProcurementId || '').toLowerCase().includes(q) ||
      String(t.performedBy || t.adminName || '').toLowerCase().includes(q)
    );
  });

  return (
    <AdminLayout
      title="Dual Inventory Transactions"
      subtitle="Auditable stock ledger with strict separation between SURAT and NON_SURAT pools."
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

        <AdminCard padding="p-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <div className="flex gap-1.5">
              {(['ALL', 'SURAT', 'NON_SURAT'] as const).map(pool => (
                <button
                  key={pool}
                  type="button"
                  onClick={() => setInventoryType(pool)}
                  className={`flex-1 py-2 px-3 rounded-xl font-semibold border cursor-pointer ${
                    inventoryType === pool
                      ? 'bg-[#183D32] text-white border-[#183D32]'
                      : 'bg-[#F8F6F0] text-[#5C6058] border-[#E9E4D9]'
                  }`}
                >
                  {pool === 'ALL' ? 'All Pools' : pool === 'SURAT' ? 'SURAT' : 'NON-SURAT'}
                </button>
              ))}
            </div>
            <select
              value={txType}
              onChange={e => setTxType(e.target.value)}
              className="px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
            >
              <option value="ALL">All Transaction Types</option>
              {INVENTORY_TX_TYPES.map(t => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
            <input
              type="search"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search product, order #, request #, or reason..."
              className="px-3 py-2 rounded-xl border border-[#E9E4D9] bg-[#F8F6F0]"
            />
          </div>
        </AdminCard>

        <AdminCard>
          {loading && filtered.length === 0 ? (
            <LoadingSkeleton rows={8} />
          ) : filtered.length === 0 ? (
            <EmptyState
              icon={History}
              title="No Transactions Match Filter"
              description="Inventory movements appear automatically for orders, reservations, receipts, cancellations, and adjustments."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E9E4D9] text-[#888B83] uppercase text-[11px]">
                    <th className="py-2.5 pr-3">Timestamp</th>
                    <th className="py-2.5 pr-3">Pool</th>
                    <th className="py-2.5 pr-3">Product</th>
                    <th className="py-2.5 pr-3">Tx Type</th>
                    <th className="py-2.5 pr-3">Avail (Prev → New)</th>
                    <th className="py-2.5 pr-3">Res (Prev → New)</th>
                    <th className="py-2.5 pr-3">Reference</th>
                    <th className="py-2.5 pr-3">By</th>
                    <th className="py-2.5">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9E4D9]">
                  {filtered.map(t => (
                    <tr key={t.id} className="hover:bg-[#F8F6F0]/70">
                      <td className="py-2.5 pr-3 text-[#5C6058] whitespace-nowrap">
                        {new Date(t.timestamp).toLocaleString('en-IN')}
                      </td>
                      <td className="py-2.5 pr-3">
                        <StatusBadge
                          status={t.inventoryType || 'SURAT'}
                          tone={t.inventoryType === 'NON_SURAT' ? 'gold' : 'emerald'}
                        />
                      </td>
                      <td className="py-2.5 pr-3 font-medium text-[#183D32]">{t.productName}</td>
                      <td className="py-2.5 pr-3 font-mono text-[11px]">{t.transactionType || t.movementType}</td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {t.previousAvailableQuantity ?? t.previousStock} →{' '}
                        <strong>{t.newAvailableQuantity ?? t.updatedStock}</strong>
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {t.previousReservedQuantity ?? 0} → {t.newReservedQuantity ?? 0}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[10px] text-[#5C6058]">
                        {t.relatedOrderId || t.relatedRequestId || t.relatedProcurementId || '—'}
                      </td>
                      <td className="py-2.5 pr-3">{t.performedBy || t.adminName}</td>
                      <td className="py-2.5 text-[#5C6058]">{t.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </AdminCard>
      </div>
    </AdminLayout>
  );
}
