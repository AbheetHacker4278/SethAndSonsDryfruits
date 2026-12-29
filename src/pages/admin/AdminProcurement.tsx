import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  ClipboardPlus,
  Edit3,
  Plus,
  RefreshCw,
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
import {
  PurchaseTrackingModal,
  PurchaseTrackingTableCell,
  type TrackingModalTarget,
} from '../../components/admin/PurchaseTrackingModal';
import { apiRequest, ApiError } from '../../services/api';
import { formatINR } from '../../utils/priceCalculator';

const STATUS_FILTER_OPTIONS = [
  { id: 'ALL', label: 'All Procurement' },
  { id: 'DRAFT', label: 'Draft' },
  { id: 'PENDING', label: 'Pending' },
  { id: 'ORDERED', label: 'Ordered' },
  { id: 'PARTIALLY_RECEIVED', label: 'Partially Received' },
  { id: 'RECEIVED', label: 'Received' },
  { id: 'CANCELLED', label: 'Cancelled' },
];

type ProcurementWeightUnit = 'kg' | 'gms' | 'ml' | 'piece';

function getDefaultWeightUnit(prod?: any): ProcurementWeightUnit {
  const u = String(prod?.unit || 'kg').toLowerCase();
  if (u === 'gram' || u === 'g' || u === 'gms') return 'gms';
  if (u === 'ml') return 'ml';
  if (u === 'piece') return 'piece';
  return 'kg';
}

function getSelectableUnits(prod?: any): ProcurementWeightUnit[] {
  const u = String(prod?.unit || 'kg').toLowerCase();
  if (u === 'ml') return ['ml', 'kg', 'gms'];
  if (u === 'piece') return ['piece', 'kg', 'gms'];
  return ['kg', 'gms'];
}

function toCanonicalQuantity(val: number, unit: ProcurementWeightUnit, prodUnitRaw?: string): number {
  const prodUnit = String(prodUnitRaw || 'kg').toLowerCase();
  if (unit === 'kg') {
    return prodUnit === 'gram' ? Number((val * 1000).toFixed(4)) : Number(val.toFixed(4));
  }
  if (unit === 'gms') {
    return prodUnit === 'kg' ? Number((val / 1000).toFixed(4)) : Number(val.toFixed(4));
  }
  return Number(val.toFixed(4));
}

function toDisplayUnitPrice(canonicalPrice: number, selectedUnit: ProcurementWeightUnit, prodUnitRaw?: string): number {
  const prodUnit = String(prodUnitRaw || 'kg').toLowerCase();
  if (selectedUnit === 'kg' && prodUnit === 'gram') {
    return Number((canonicalPrice * 1000).toFixed(2));
  }
  if (selectedUnit === 'gms' && prodUnit === 'kg') {
    return Number((canonicalPrice / 1000).toFixed(4));
  }
  return Number(canonicalPrice.toFixed(2));
}

function toCanonicalUnitPrice(displayPrice: number, selectedUnit: ProcurementWeightUnit, prodUnitRaw?: string): number {
  const prodUnit = String(prodUnitRaw || 'kg').toLowerCase();
  if (selectedUnit === 'kg' && prodUnit === 'gram') {
    return Number((displayPrice / 1000).toFixed(4));
  }
  if (selectedUnit === 'gms' && prodUnit === 'kg') {
    return Number((displayPrice * 1000).toFixed(2));
  }
  return Number(displayPrice.toFixed(2));
}

export default function AdminProcurement() {
  const [searchParams] = useSearchParams();
  const [procurements, setProcurements] = useState<any[]>([]);
  const [suppliers, setSuppliers] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [pendingRequests, setPendingRequests] = useState<any[]>([]);
  const [vendorProductPrices, setVendorProductPrices] = useState<
    Record<
      string,
      Record<
        string,
        {
          purchasePrice: number;
          canonicalUnit: string;
          source: 'vendor_rate' | 'vendor_history';
          lastPurchasedAt?: string;
          lastRef?: string;
        }
      >
    >
  >({});
  const [loading, setLoading] = useState(true);
  const [initializedPricing, setInitializedPricing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Create / Edit Modal
  const [createOpen, setCreateOpen] = useState(() => Boolean(searchParams.get('productId')));
  const [editingProcurement, setEditingProcurement] = useState<any | null>(null);
  const [relatedRequestId, setRelatedRequestId] = useState(() => searchParams.get('requestId') || '');
  const [productId, setProductId] = useState(() => searchParams.get('productId') || '');
  const [supplierId, setSupplierId] = useState('');
  const [purchaseQuantity, setPurchaseQuantity] = useState(() => searchParams.get('qty') || '10');
  const [weightUnit, setWeightUnit] = useState<ProcurementWeightUnit>('kg');
  const [purchaseCost, setPurchaseCost] = useState('500');
  const [shippingCharges, setShippingCharges] = useState('0');
  const [isCustomAmount, setIsCustomAmount] = useState(false);
  const [customTotalAmount, setCustomTotalAmount] = useState('');
  const [expectedArrivalDate, setExpectedArrivalDate] = useState('');
  const [actualArrivalDate, setActualArrivalDate] = useState('');
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [statusDraft, setStatusDraft] = useState<'DRAFT' | 'PENDING' | 'ORDERED'>('ORDERED');

  // Receive Goods Modal
  const [receiveTarget, setReceiveTarget] = useState<any | null>(null);
  const [receiveQty, setReceiveQty] = useState('');
  const [receiveInvoice, setReceiveInvoice] = useState('');
  const [receiveNotes, setReceiveNotes] = useState('');
  const [trackingTarget, setTrackingTarget] = useState<TrackingModalTarget | null>(null);

  const lookupBestUnitRate = (
    supId: string,
    pid: string,
    targetUnit: ProcurementWeightUnit,
    prodList = products,
    vendorRates = vendorProductPrices
  ) => {
    const prod = prodList.find(pr => pr.id === pid);
    const vEntry = supId && pid ? vendorRates?.[supId]?.[pid] : undefined;
    const canonicalPrice = vEntry ? Number(vEntry.purchasePrice) : Number(prod?.purchasePrice || 0);
    const displayRate = toDisplayUnitPrice(canonicalPrice, targetUnit, prod?.unit);
    return {
      prod,
      vEntry,
      canonicalPrice,
      displayRate,
    };
  };

  const applySelectionPricing = (
    nextSupId: string,
    nextProdId: string,
    nextUnit: ProcurementWeightUnit,
    prodList = products,
    vendorRates = vendorProductPrices
  ) => {
    const { displayRate } = lookupBestUnitRate(nextSupId, nextProdId, nextUnit, prodList, vendorRates);
    setPurchaseCost(String(displayRate));
    setIsCustomAmount(false);
    const qtyNum = Math.max(0, Number(purchaseQuantity) || 0);
    setCustomTotalAmount(String(Number((qtyNum * displayRate).toFixed(2))));
  };

  const load = async () => {
    setLoading(true);
    try {
      const qs = statusFilter !== 'ALL' ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const res = await apiRequest<any>(`/api/admin/procurement${qs}`);
      const loadedProcs = res.procurements || [];
      const loadedSups = res.suppliers || [];
      const loadedProds = res.products || [];
      const loadedRates = res.vendorProductPrices || {};

      setProcurements(loadedProcs);
      setSuppliers(loadedSups);
      setProducts(loadedProds);
      setPendingRequests(res.pendingRequests || []);
      setVendorProductPrices(loadedRates);

      const initialPid = productId || loadedProds[0]?.id || '';
      const initialSid = supplierId || loadedSups[0]?.id || '';
      const initialProd = loadedProds.find((p: any) => p.id === initialPid);
      const initialUnit = initialProd ? getDefaultWeightUnit(initialProd) : 'kg';

      if (!productId && initialPid) setProductId(initialPid);
      if (!supplierId && initialSid) setSupplierId(initialSid);
      if (!initializedPricing && initialProd) {
        setWeightUnit(initialUnit);
        const { displayRate } = lookupBestUnitRate(initialSid, initialPid, initialUnit, loadedProds, loadedRates);
        setPurchaseCost(String(displayRate));
        const q = Math.max(0, Number(purchaseQuantity) || 0);
        setCustomTotalAmount(String(Number((q * displayRate).toFixed(2))));
        setInitializedPricing(true);
      }
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Unable to load procurement records.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [statusFilter]);

  const selectedProduct = products.find(pr => pr.id === productId);
  const selectedRateMeta = lookupBestUnitRate(supplierId, productId, weightUnit);
  const rawWeightNum = Math.max(0.0001, Number(purchaseQuantity) || 0);
  const canonicalQtyPreview = toCanonicalQuantity(rawWeightNum, weightUnit, selectedProduct?.unit);
  const computedAutoTotal = Number((rawWeightNum * Math.max(0, Number(purchaseCost) || 0)).toFixed(2));
  const displayedItemSubtotal = isCustomAmount
    ? Math.max(0, Number(customTotalAmount) || 0)
    : computedAutoTotal;
  const parsedShippingCharges = Number(Math.max(0, Number(shippingCharges) || 0).toFixed(2));
  const grandTotalAmount = Number((displayedItemSubtotal + parsedShippingCharges).toFixed(2));
  const effectiveCanonicalUnitCost = Number(
    (displayedItemSubtotal / Math.max(0.0001, canonicalQtyPreview)).toFixed(2)
  );

  const openCreateModal = () => {
    const defaultProd = products[0];
    const defaultSup = suppliers[0]?.id || '';
    const unit = getDefaultWeightUnit(defaultProd);
    setEditingProcurement(null);
    setRelatedRequestId('');
    setProductId(defaultProd?.id || '');
    setSupplierId(defaultSup);
    setPurchaseQuantity('10');
    setWeightUnit(unit);
    applySelectionPricing(defaultSup, defaultProd?.id || '', unit);
    setShippingCharges('0');
    setIsCustomAmount(false);
    setExpectedArrivalDate('');
    setActualArrivalDate('');
    setSupplierInvoiceNumber('');
    setNotes('');
    setStatusDraft('ORDERED');
    setCreateOpen(true);
  };

  const openEditProcurementModal = (proc: any) => {
    const matchedProd = products.find(pr => pr.id === proc.productId);
    const resolvedUnit: ProcurementWeightUnit = proc.customWeightUnit || getDefaultWeightUnit(matchedProd);
    const resolvedQty =
      proc.customWeightValue && Number(proc.customWeightValue) > 0
        ? Number(proc.customWeightValue)
        : Number(proc.purchaseQuantity || 0);
    const displayRate = toDisplayUnitPrice(
      Number(proc.purchaseCost || 0),
      resolvedUnit,
      matchedProd?.unit
    );
    setEditingProcurement(proc);
    setRelatedRequestId(proc.relatedRequestId || '');
    setProductId(proc.productId || '');
    setSupplierId(proc.supplierId || '');
    setWeightUnit(resolvedUnit);
    setPurchaseQuantity(String(resolvedQty));
    setPurchaseCost(String(displayRate));
    setShippingCharges(String(proc.shippingCharges ?? 0));
    setIsCustomAmount(Boolean(proc.isCustomAmount));
    setCustomTotalAmount(
      proc.customTotalAmount != null
        ? String(proc.customTotalAmount)
        : String(proc.itemSubtotal ?? Number((resolvedQty * displayRate).toFixed(2)))
    );
    setExpectedArrivalDate(proc.expectedArrivalDate || '');
    setActualArrivalDate(proc.actualArrivalDate || '');
    setSupplierInvoiceNumber(proc.supplierInvoiceNumber || '');
    setNotes(proc.notes || '');
    if (['DRAFT', 'PENDING', 'ORDERED'].includes(proc.status)) {
      setStatusDraft(proc.status);
    } else {
      setStatusDraft('ORDERED');
    }
    setCreateOpen(true);
  };

  const handleSaveProcurement = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const canonicalCostPerUnit = toCanonicalUnitPrice(
        Math.max(0, Number(purchaseCost) || 0),
        weightUnit,
        selectedProduct?.unit
      );
      const commonBody = {
        relatedRequestId: relatedRequestId || null,
        productId,
        supplierId: supplierId || null,
        purchaseQuantity: canonicalQtyPreview,
        weightValue: rawWeightNum,
        weightUnit,
        purchaseCost: canonicalCostPerUnit,
        shippingCharges: parsedShippingCharges,
        isCustomAmount,
        customTotalAmount: isCustomAmount ? Math.max(0, Number(customTotalAmount) || 0) : null,
        expectedArrivalDate: expectedArrivalDate || null,
        ...(editingProcurement && ['RECEIVED', 'PARTIALLY_RECEIVED'].includes(editingProcurement.status)
          ? { actualArrivalDate: actualArrivalDate || null }
          : {}),
        supplierInvoiceNumber: supplierInvoiceNumber.trim(),
        notes: notes.trim(),
        ...(!editingProcurement || ['DRAFT', 'PENDING', 'ORDERED'].includes(editingProcurement.status)
          ? { status: statusDraft }
          : {}),
      };

      const res = editingProcurement
        ? await apiRequest<{ message: string }>(
            `/api/admin/procurement/${encodeURIComponent(editingProcurement.id)}`,
            { method: 'PUT', body: commonBody }
          )
        : await apiRequest<{ message: string }>('/api/admin/procurement', {
            method: 'POST',
            body: commonBody,
          });
      setToast({ type: 'ok', text: res.message });
      setCreateOpen(false);
      setEditingProcurement(null);
      setNotes('');
      setSupplierInvoiceNumber('');
      setShippingCharges('0');
      setIsCustomAmount(false);
      await load();
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError
          ? err.message
          : editingProcurement
          ? 'Failed to update procurement record.'
          : 'Failed to create procurement record.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleReceiveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!receiveTarget) return;
    setSaving(true);
    const qtyNum = Number(receiveQty);
    const idemKey = `rcpt_${receiveTarget.id}_${receiveTarget.receivedQuantity || 0}_${qtyNum}`;
    try {
      const res = await apiRequest<{ message: string }>(
        `/api/admin/procurement/${encodeURIComponent(receiveTarget.id)}/receive`,
        {
          method: 'POST',
          body: {
            idempotencyKey: idemKey,
            receivedQuantity: qtyNum > 0 ? qtyNum : undefined,
            supplierInvoiceNumber: receiveInvoice.trim() || undefined,
            notes: receiveNotes.trim() || undefined,
          },
        }
      );
      setToast({ type: 'ok', text: res.message });
      setReceiveTarget(null);
      setReceiveNotes('');
      await load();
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to receive procurement stock.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleCancelProcurement = async (id: string) => {
    try {
      const res = await apiRequest<{ message: string }>(`/api/admin/procurement/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
        body: {},
      });
      setToast({ type: 'ok', text: res.message });
      await load();
    } catch (err) {
      setToast({
        type: 'err',
        text: err instanceof ApiError ? err.message : 'Failed to cancel procurement.',
      });
    }
  };

  return (
    <AdminLayout
      title="Non-Surat Procurement Management"
      subtitle="Source products from suppliers exclusively into Non-Surat inventory and fulfill waiting requests."
      actions={
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#183D32] text-white text-xs font-semibold hover:bg-[#245746] cursor-pointer"
          >
            <Plus className="w-4 h-4 text-[#C8A96B]" />
            <span>New Procurement</span>
          </button>
          <button
            type="button"
            onClick={load}
            className="p-2 rounded-xl bg-white border border-[#E9E4D9] text-[#183D32] cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      }
    >
      <div className="space-y-5">
        <ToastBanner toast={toast} onDismiss={() => setToast(null)} />

        <div className="flex flex-wrap gap-1.5">
          {STATUS_FILTER_OPTIONS.map(opt => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setStatusFilter(opt.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-medium border cursor-pointer ${statusFilter === opt.id
                ? 'bg-[#183D32] text-white border-[#183D32]'
                : 'bg-white text-[#5C6058] border-[#E9E4D9]'
                }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <AdminCard>
          {loading && procurements.length === 0 ? (
            <LoadingSkeleton rows={6} />
          ) : procurements.length === 0 ? (
            <EmptyState
              icon={Truck}
              title="No Non-Surat Procurement Records"
              description="Create procurement orders linked to Suppliers & Non-Surat Order Requests."
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E9E4D9] text-[#888B83] uppercase text-[11px]">
                    <th className="py-2.5 pr-3">Procurement #</th>
                    <th className="py-2.5 pr-3">Related Req #</th>
                    <th className="py-2.5 pr-3">Product / SKU</th>
                    <th className="py-2.5 pr-3">Supplier</th>
                    <th className="py-2.5 pr-3">Qty (Rec / Ord)</th>
                    <th className="py-2.5 pr-3">Total Cost</th>
                    <th className="py-2.5 pr-3">ETA / Arrival</th>
                    <th className="py-2.5 pr-3">Status</th>
                    <th className="py-2.5 pr-3">Courier &amp; Tracking</th>
                    <th className="py-2.5">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E9E4D9]">
                  {procurements.map(p => {
                    const isMerged = Boolean(p.mergedIntoPurchaseId);
                    const remaining = Math.max(0, Number(p.purchaseQuantity) - Number(p.receivedQuantity || 0));
                    const canReceive = !isMerged && !['RECEIVED', 'CANCELLED'].includes(p.status) && remaining > 0;
                    return (
                      <tr key={p.id} className={isMerged ? 'bg-[#FAF3E3]/40' : 'hover:bg-[#F8F6F0]/70'}>
                        <td className="py-3 pr-3 font-bold text-[#183D32]">
                          <div>{p.procurementNumber}</div>
                          {isMerged && (
                            <span className="inline-block mt-1 px-1.5 py-0.5 rounded bg-[#E7F3EE] text-[#183D32] border border-[#B7DEC9] text-[9px] font-bold">
                              Merged → #{p.mergedIntoPurchaseNumber || p.mergedIntoPurchaseId}
                            </span>
                          )}
                        </td>
                        <td className="py-3 pr-3 font-mono text-[11px] text-[#8F6C2B]">
                          {p.relatedRequestNumber || '—'}
                        </td>
                        <td className="py-3 pr-3">
                          <div className="font-medium text-[#183D32]">{p.productName}</div>
                          <div className="text-[10px] font-mono text-[#888B83]">{p.sku}</div>
                        </td>
                        <td className="py-3 pr-3">{p.supplierName || 'Unassigned'}</td>
                        <td className="py-3 pr-3 tabular-nums font-semibold">
                          <div>
                            {p.receivedQuantity || 0} / {p.purchaseQuantity}
                          </div>
                          {p.customWeightValue && p.customWeightUnit && (
                            <div className="text-[10px] font-normal text-[#888B83]">
                              {p.customWeightValue} {p.customWeightUnit} ordered
                            </div>
                          )}
                        </td>
                        <td className="py-3 pr-3 tabular-nums font-semibold text-[#183D32]">
                          <div>{formatINR(p.totalCost || 0)}</div>
                          <div className="flex flex-wrap gap-1 mt-0.5">
                            {Number(p.shippingCharges || 0) > 0 && (
                              <span className="text-[10px] font-normal text-[#5C6058]">
                                incl. {formatINR(p.shippingCharges)} ship
                              </span>
                            )}
                            {p.isCustomAmount && (
                              <span className="inline-block text-[10px] font-medium px-1.5 py-0.5 rounded bg-[#F5F1E8] text-[#8F6C2B] border border-[#E6DFCE]">
                                Custom Amount
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-3 pr-3 text-[#5C6058]">
                          {p.actualArrivalDate || p.expectedArrivalDate || '—'}
                        </td>
                        <td className="py-3 pr-3">
                          <StatusBadge status={p.status} />
                        </td>
                        <td className="py-3 pr-3">
                          <PurchaseTrackingTableCell
                            tracking={p.tracking}
                            refNumber={p.procurementNumber}
                            onOpenTrackingModal={() =>
                              setTrackingTarget({
                                id: p.id,
                                refNumber: p.procurementNumber,
                                subtitle: `${p.productName} • ${p.supplierName || 'Vendor'}`,
                                endpointBase: 'procurement',
                                defaultStatus: p.status === 'RECEIVED' ? 'delivered' : 'dispatched',
                                tracking: p.tracking ?? null,
                              })
                            }
                          />
                        </td>
                        <td className="py-3">
                          {isMerged ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F8F6F0] border border-[#D8D1C3] text-[#5C6058] text-[11px] font-medium">
                              Managed in PO #{p.mergedIntoPurchaseNumber || p.mergedIntoPurchaseId}
                            </span>
                          ) : (
                          <div className="flex items-center gap-1.5">
                            {p.status !== 'CANCELLED' && (
                              <button
                                type="button"
                                onClick={() => openEditProcurementModal(p)}
                                title={`Edit ${p.procurementNumber}`}
                                aria-label={`Edit procurement ${p.procurementNumber}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#F8F6F0] hover:bg-[#E9E4D9] text-[#183D32] border border-[#D8D1C3] text-[11px] font-medium cursor-pointer"
                              >
                                <Edit3 className="w-3 h-3" />
                                <span>Edit</span>
                              </button>
                            )}
                            {canReceive && (
                              <button
                                type="button"
                                onClick={() => {
                                  setReceiveTarget(p);
                                  setReceiveQty(String(remaining));
                                  setReceiveInvoice(p.supplierInvoiceNumber || '');
                                  setReceiveNotes('');
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#183D32] text-white text-[11px] font-medium cursor-pointer"
                              >
                                <CheckCircle2 className="w-3 h-3 text-[#C8A96B]" />
                                <span>Receive Goods</span>
                              </button>
                            )}
                            {!['RECEIVED', 'CANCELLED'].includes(p.status) && (
                              <button
                                type="button"
                                onClick={() => handleCancelProcurement(p.id)}
                                className="p-1.5 rounded-lg border border-[#F2C3BE] text-[#C65B50] hover:bg-[#FCECEB] cursor-pointer"
                                title="Cancel Procurement"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </AdminCard>

        {/* Create / Edit Procurement Modal */}
        <AdminModal
          open={createOpen}
          onClose={() => {
            setCreateOpen(false);
            setEditingProcurement(null);
          }}
          title={
            editingProcurement
              ? `Edit Procurement: #${editingProcurement.procurementNumber}`
              : 'Create Non-Surat Procurement Record'
          }
          subtitle={
            editingProcurement
              ? 'Update supplier, weight/quantity, cost, arrival dates, or notes without altering Catalog Product cost.'
              : 'Sourced stock enters Non-Surat inventory exclusively'
          }
        >
          <form onSubmit={handleSaveProcurement} className="space-y-4 text-xs">
            {editingProcurement && ['RECEIVED', 'PARTIALLY_RECEIVED'].includes(editingProcurement.status) && (
              <div className="p-3 rounded-xl bg-[#FAF3E3] border border-[#DEC48C] text-[#6B4E1B]">
                This procurement already has received goods in Non-Surat Inventory. Editing quantity on a received order adjusts Non-Surat stock by the exact difference while keeping Catalog Product cost untouched.
              </div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-[#183D32] mb-1">Vendor / Supplier</label>
                <select
                  value={supplierId}
                  onChange={e => {
                    const nextSid = e.target.value;
                    setSupplierId(nextSid);
                    applySelectionPricing(nextSid, productId, weightUnit);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9] bg-white"
                >
                  <option value="">Select Vendor / Supplier</option>
                  {suppliers.map(s => {
                    const vendorCount = Object.keys(vendorProductPrices?.[s.id] || {}).length;
                    return (
                      <option key={s.id} value={s.id}>
                        {s.supplierName}
                        {vendorCount > 0 ? ` (${vendorCount} vendor rate${vendorCount === 1 ? '' : 's'})` : ''}
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#183D32] mb-1">Product *</label>
                <select
                  value={productId}
                  disabled={Boolean(
                    editingProcurement && ['RECEIVED', 'PARTIALLY_RECEIVED'].includes(editingProcurement.status)
                  )}
                  onChange={e => {
                    const pid = e.target.value;
                    setProductId(pid);
                    const matched = products.find(pr => pr.id === pid);
                    const nextUnit = getDefaultWeightUnit(matched);
                    setWeightUnit(nextUnit);
                    applySelectionPricing(supplierId, pid, nextUnit);
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9] bg-white disabled:bg-[#F8F6F0] disabled:opacity-70"
                  required
                >
                  {products.map(pr => {
                    const vRate = supplierId ? vendorProductPrices?.[supplierId]?.[pr.id] : undefined;
                    return (
                      <option key={pr.id} value={pr.id}>
                        {vRate ? `★ ` : ''}
                        {pr.name} ({pr.sku || pr.unit}) — {vRate ? `Vendor ₹${vRate.purchasePrice}/${pr.unit}` : `₹${pr.purchasePrice || 0}/${pr.unit}`}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            {/* Auto-Detected Vendor & Product Purchase Price Strip */}
            {selectedProduct && (
              <div className="p-3 rounded-xl bg-[#F8F6F0] border border-[#E9E4D9] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-semibold text-[#183D32] flex items-center gap-1.5">
                    <span>
                      {selectedRateMeta.vEntry
                        ? 'Auto-Loaded Vendor Purchase Price'
                        : 'Catalog Base Purchase Price'}
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${selectedRateMeta.vEntry
                        ? 'bg-[#E7F3EE] text-[#183D32]'
                        : 'bg-[#F5EFE2] text-[#8F6C2B]'
                        }`}
                    >
                      {selectedRateMeta.vEntry
                        ? selectedRateMeta.vEntry.lastRef
                          ? `Vendor Ref #${selectedRateMeta.vEntry.lastRef}`
                          : 'Saved Vendor Rate'
                        : 'Catalog Default'}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#5C6058] mt-0.5">
                    {selectedRateMeta.vEntry ? 'Vendor purchase rate for ' : 'Standard cost for '}
                    <span className="font-semibold text-[#183D32]">{selectedProduct.name}</span>:{' '}
                    <span className="font-bold text-[#183D32]">
                      {formatINR(selectedRateMeta.canonicalPrice)} / {selectedProduct.unit}
                    </span>
                    {(weightUnit === 'kg' || weightUnit === 'gms') && (
                      <span className="ml-2 text-[#888B83]">
                        ({formatINR(selectedRateMeta.displayRate)} per {weightUnit})
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => applySelectionPricing(supplierId, productId, weightUnit)}
                  className="px-2.5 py-1 rounded-lg bg-white border border-[#E9E4D9] text-[11px] font-medium text-[#183D32] hover:bg-[#F5F1E8] cursor-pointer"
                >
                  Apply Detected Price
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-[#183D32] mb-1">Related Non-Surat Request</label>
                <select
                  value={relatedRequestId}
                  onChange={e => setRelatedRequestId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9] bg-white"
                >
                  <option value="">Stock Replenishment (No specific request)</option>
                  {pendingRequests.map(rq => (
                    <option key={rq.id} value={rq.id}>
                      #{rq.requestNumber} — {rq.productName} ({rq.requestedQuantity})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold text-[#183D32] mb-1">Initial Status</label>
                <select
                  value={statusDraft}
                  disabled={Boolean(
                    editingProcurement && ['RECEIVED', 'PARTIALLY_RECEIVED'].includes(editingProcurement.status)
                  )}
                  onChange={e => setStatusDraft(e.target.value as any)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9] bg-white disabled:bg-[#F8F6F0] disabled:opacity-70"
                >
                  <option value="DRAFT">DRAFT</option>
                  <option value="PENDING">PENDING</option>
                  <option value="ORDERED">ORDERED</option>
                </select>
              </div>

              {/* Custom Weight + Unit (kg / gms) */}
              <div>
                <label className="block font-semibold text-[#183D32] mb-1">Custom Weight / Quantity *</label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    min={0.001}
                    step="any"
                    value={purchaseQuantity}
                    onChange={e => {
                      const nextQty = e.target.value;
                      setPurchaseQuantity(nextQty);
                      if (!isCustomAmount) {
                        const q = Math.max(0, Number(nextQty) || 0);
                        setCustomTotalAmount(String(Number((q * (Number(purchaseCost) || 0)).toFixed(2))));
                      }
                    }}
                    required
                    className="flex-1 px-3 py-2 rounded-xl border border-[#E9E4D9]"
                  />
                  <select
                    aria-label="Weight Unit"
                    value={weightUnit}
                    onChange={e => {
                      const nextUnit = e.target.value as ProcurementWeightUnit;
                      const prevCanonicalPrice = toCanonicalUnitPrice(
                        Number(purchaseCost) || 0,
                        weightUnit,
                        selectedProduct?.unit
                      );
                      const convertedUnitPrice = toDisplayUnitPrice(
                        prevCanonicalPrice,
                        nextUnit,
                        selectedProduct?.unit
                      );
                      setWeightUnit(nextUnit);
                      setPurchaseCost(String(convertedUnitPrice));
                      if (!isCustomAmount) {
                        setCustomTotalAmount(
                          String(Number(((Number(purchaseQuantity) || 0) * convertedUnitPrice).toFixed(2)))
                        );
                      }
                    }}
                    className="w-24 px-2.5 py-2 rounded-xl border border-[#E9E4D9] bg-white font-semibold text-[#183D32]"
                  >
                    {getSelectableUnits(selectedProduct).map(u => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
                {selectedProduct && (
                  <p className="text-[10px] text-[#5C6058] mt-1">
                    Credits <span className="font-semibold text-[#183D32]">{canonicalQtyPreview} {selectedProduct.unit}</span> to Non-Surat Inventory
                  </p>
                )}
              </div>

              {/* Unit Price or Custom Total Amount */}
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="font-semibold text-[#183D32]">
                    {isCustomAmount ? 'Custom Total Amount (INR) *' : `Unit Purchase Price (INR / ${weightUnit}) *`}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const nextMode = !isCustomAmount;
                      setIsCustomAmount(nextMode);
                      if (nextMode) {
                        setCustomTotalAmount(String(computedAutoTotal));
                      } else {
                        setCustomTotalAmount(String(computedAutoTotal));
                      }
                    }}
                    className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border cursor-pointer ${isCustomAmount
                      ? 'bg-[#183D32] text-white border-[#183D32]'
                      : 'bg-[#F8F6F0] text-[#8F6C2B] border-[#E6DFCE]'
                      }`}
                  >
                    {isCustomAmount ? '✓ Custom Amount Active' : 'Switch to Custom Amount'}
                  </button>
                </div>

                {isCustomAmount ? (
                  <div>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={customTotalAmount}
                      onChange={e => setCustomTotalAmount(e.target.value)}
                      required
                      placeholder="Enter lump-sum amount in INR"
                      className="w-full px-3 py-2 rounded-xl border-2 border-[#C8A96B] bg-[#FFFDF8] font-semibold text-[#183D32]"
                    />
                    <p className="text-[10px] text-[#8F6C2B] mt-1">
                      Effective Rate: <span className="font-semibold">{formatINR(effectiveCanonicalUnitCost)}</span> / {selectedProduct?.unit || 'unit'}
                    </p>
                  </div>
                ) : (
                  <div>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={purchaseCost}
                      onChange={e => {
                        const val = e.target.value;
                        setPurchaseCost(val);
                        setCustomTotalAmount(
                          String(Number(((Number(purchaseQuantity) || 0) * (Number(val) || 0)).toFixed(2)))
                        );
                      }}
                      required
                      className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
                    />
                    <p className="text-[10px] text-[#5C6058] mt-1">
                      Items Subtotal: <span className="font-semibold text-[#183D32]">{formatINR(displayedItemSubtotal)}</span>
                    </p>
                  </div>
                )}
              </div>

              <div>
                <label className="block font-semibold text-[#183D32] mb-1">
                  Shipping / Freight Charges (INR)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={shippingCharges}
                  onChange={e => setShippingCharges(e.target.value)}
                  placeholder="0"
                  className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
                />
              </div>

              <div>
                <label className="block font-semibold text-[#183D32] mb-1">Supplier Invoice #</label>
                <input
                  type="text"
                  value={supplierInvoiceNumber}
                  onChange={e => setSupplierInvoiceNumber(e.target.value)}
                  placeholder="Optional vendor invoice ref"
                  className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
                />
              </div>

              <div className={editingProcurement && ['RECEIVED', 'PARTIALLY_RECEIVED'].includes(editingProcurement.status) ? '' : 'sm:col-span-2'}>
                <label className="block font-semibold text-[#183D32] mb-1">Expected Arrival Date</label>
                <input
                  type="date"
                  value={expectedArrivalDate}
                  onChange={e => setExpectedArrivalDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
                />
              </div>
              {editingProcurement && ['RECEIVED', 'PARTIALLY_RECEIVED'].includes(editingProcurement.status) && (
                <div>
                  <label className="block font-semibold text-[#183D32] mb-1">Actual Arrival Date</label>
                  <input
                    type="date"
                    value={actualArrivalDate}
                    onChange={e => setActualArrivalDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
                  />
                </div>
              )}
            </div>

            {/* Live Procurement Cost Breakdown Summary (Matches PO Grand Total Card) */}
            <div className="p-3 rounded-xl bg-white border border-[#DEC48C] flex flex-wrap items-center justify-between gap-3">
              <div className="text-[11px] text-[#5C6058] space-x-3">
                <span>
                  Items Amount:{' '}
                  <strong className="text-[#252923]">{formatINR(displayedItemSubtotal)}</strong>
                </span>
                <span>
                  Shipping / Freight:{' '}
                  <strong className="text-[#252923]">{formatINR(parsedShippingCharges)}</strong>
                </span>
              </div>
              <div className="text-sm font-bold text-[#183D32] tabular-nums">
                Grand Total: {formatINR(grandTotalAmount)}
              </div>
            </div>
            <div>
              <label className="block font-semibold text-[#183D32] mb-1">Internal Notes</label>
              <textarea
                rows={2}
                value={notes}
                onChange={e => setNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setCreateOpen(false);
                  setEditingProcurement(null);
                }}
                className="px-4 py-2 rounded-xl border border-[#E9E4D9] bg-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#183D32] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                <ClipboardPlus className="w-4 h-4 text-[#C8A96B]" />
                <span>
                  {saving
                    ? 'Saving...'
                    : editingProcurement
                    ? 'Save Procurement Changes'
                    : 'Create Procurement'}
                </span>
              </button>
            </div>
          </form>
        </AdminModal>

        {/* Receive Goods Modal */}
        <AdminModal
          open={Boolean(receiveTarget)}
          onClose={() => setReceiveTarget(null)}
          title={`Receive Goods: #${receiveTarget?.procurementNumber || ''}`}
          subtitle={`${receiveTarget?.productName || ''} • Ordered: ${receiveTarget?.purchaseQuantity ?? 0}, Already Received: ${receiveTarget?.receivedQuantity ?? 0}`}
        >
          <form onSubmit={handleReceiveSubmit} className="space-y-4 text-xs">
            <div className="p-3 rounded-xl bg-[#E7F3EE] border border-[#B7DEC9] text-[#183D32]">
              Stock received here will be credited <strong>only</strong> to <strong>NON_SURAT Inventory</strong> and cannot duplicate on retry.
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-[#183D32] mb-1">Quantity Received Now *</label>
                <input
                  type="number"
                  min={0.01}
                  step="any"
                  value={receiveQty}
                  onChange={e => setReceiveQty(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
                />
              </div>
              <div>
                <label className="block font-semibold text-[#183D32] mb-1">Supplier Invoice #</label>
                <input
                  type="text"
                  value={receiveInvoice}
                  onChange={e => setReceiveInvoice(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-[#183D32] mb-1">Receipt Notes</label>
              <input
                type="text"
                value={receiveNotes}
                onChange={e => setReceiveNotes(e.target.value)}
                placeholder="Quality check passed / batch grading note"
                className="w-full px-3 py-2 rounded-xl border border-[#E9E4D9]"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReceiveTarget(null)}
                className="px-4 py-2 rounded-xl border border-[#E9E4D9] bg-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-xl bg-[#183D32] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Receiving...' : 'Confirm Receipt Into Non-Surat Stock'}
              </button>
            </div>
          </form>
        </AdminModal>

        <PurchaseTrackingModal
          target={trackingTarget}
          onClose={() => setTrackingTarget(null)}
          onSaved={async msg => {
            setToast({ type: 'ok', text: msg });
            await load();
          }}
        />
      </div>
    </AdminLayout>
  );
}
